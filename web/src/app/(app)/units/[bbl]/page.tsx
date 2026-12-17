import Link from "next/link";
import { Explain } from "@/components/explain";
import { notFound } from "next/navigation";

import { closeFlag, flagUnit } from "@/app/(app)/flags/actions";
import { saveDealInputs } from "@/app/(app)/units/deal-actions";
import { CheckList } from "@/components/checks";
import { DealPanel } from "@/components/deal";
import { SignalList, type Signal, type SignalGrade } from "@/components/signals";
import { SiteLinks, VerdictLabel } from "@/components/listing";
import { Empty, Facts, Notice, PageHeader, Section, TablePanel } from "@/components/ui";
import {
  type KindFigures,
  KIND_LABELS,
  LISTING_SELECT,
  type ListingRow,
  TRAIT_LABELS,
  daysListed,
  gapWords,
  kindFor,
  loadBars,
  verdict,
} from "@/lib/listings";
import { type Exemption, buildingChecks, unitChecks } from "@/lib/checks";
import { type UnitDealData, dealFor, loadAssumptions, loadUnitDealData } from "@/lib/deal-data";
import { CONDITION_NAMES, SCOPE_NAMES } from "@/lib/deals";
import { type Stated, nothingStated } from "@/lib/listing-text";
import { one, query } from "@/lib/db";
import { CONFIDENCE, FLAG_LABELS, SALE_REASONS, UNIT_REASONS, int, titleCase, unitName, usd, usdShort } from "@/lib/flags";
import { formatDate, formatWhen } from "@/lib/format";
import { firstName } from "@/lib/people";

type Unit = {
  bbl: string;
  unit_label: string | null;
  floor: number | null;
  line: string | null;
  sqft: number | null;
  building_id: string;
  address: string | null;
  neighborhood: string;
  owner_kind: string | null;
  year_built: number | null;
  taxable_value: number | null;
  market_value: number | null;
  exemptions: Exemption[];
  checks: Record<string, unknown> | null;
  building_sqft: number | null;
};
type Estimate = {
  method: string;
  predicted_price: string;
  predicted_psf: string;
  low_price: string;
  high_price: string;
  confidence: string;
  n_comps: number;
  median_comp_age_days: number;
  comps: { sale_id: number | null; weight: number; adjusted_psf: number }[];
  as_of: Date;
  kind_of_unit: string | null;
  traits: string[] | null;
};
type Comp = { id: string; bbl: string; sale_date: Date; price: string; unit_label: string | null; sqft: number | null; floor: number | null };
type OwnSale = {
  id: string;
  sale_date: Date;
  price: string;
  flags: string[];
  excluded: boolean;
  user_flags: { reason: string; by: string }[] | null;
};
type Flag = { id: string; kind: string; reason: string; value_usd: string | null; note: string | null; estimate_usd: string | null; created_by: string; created_at: Date; sale_date: Date | null };

export default async function UnitPage({
  params,
  searchParams,
}: {
  params: Promise<{ bbl: string }>;
  searchParams: Promise<{ flagged?: string; error?: string; saved?: string }>;
}) {
  const { bbl } = await params;
  const { flagged, error, saved } = await searchParams;
  if (!/^\d{10}$/.test(bbl)) notFound();
  const u = await one<Unit>(
    `select u.bbl, u.unit_label, u.floor, u.line, u.sqft::float as sqft, b.id::text as building_id, b.address, b.neighborhood,
            u.owner_kind, b.year_built, u.taxable_value::float as taxable_value, u.market_value::float as market_value,
            u.exemptions, b.checks,
            (select sum(x.sqft)::float from units x where x.building_id = b.id) as building_sqft
     from units u join buildings b on b.id = u.building_id where u.bbl = $1`,
    [bbl],
  );
  if (!u) notFound();
  const [estimate, own, flags, coverage, signals, listing, bars, dealData, assumptions] = await Promise.all([
    one<Estimate>(
      `select method, predicted_price, predicted_psf, low_price, high_price, confidence, n_comps, median_comp_age_days, comps, as_of,
              segment->>'kind_of_unit' as kind_of_unit, segment->'traits' as traits
       from predictions where kind = 'live' and subject_kind = 'unit' and subject_id = $1`,
      [bbl],
    ),
    query<OwnSale>(
      `select s.id::text, s.sale_date, s.price, s.flags, s.excluded,
              (select json_agg(json_build_object('reason', f.reason, 'by', f.created_by))
                 from flags f where f.subject_kind = 'sale' and f.subject_id = s.id::text and f.closed_at is null) as user_flags
       from sales s where s.bbl = $1 order by s.sale_date desc`,
      [bbl],
    ),
    query<Flag>(
      `select f.id::text, f.subject_kind as kind, f.reason, f.value_usd, f.note, f.estimate_usd, f.created_by, f.created_at,
              s.sale_date
       from flags f left join sales s on f.subject_kind = 'sale' and s.id::text = f.subject_id
       where f.asset_kind = 'unit' and f.asset_id = $1 and f.closed_at is null order by f.created_at desc`,
      [bbl],
    ),
    one<{ coverage: number | null; comps_miss: number | null; rough_miss: number | null; grades: Record<string, SignalGrade> | null }>(
      `select (summary->'range'->>'coverage')::float as coverage,
              (summary->'resale'->>'median_error')::float as comps_miss,
              (summary->'rough'->>'median_error')::float as rough_miss,
              summary->'signals' as grades
       from accuracy_runs order by id desc limit 1`,
    ),
    query<Signal>(
      "select kind, since, detail from signals where subject_kind = 'unit' and subject_id = $1 order by kind",
      [bbl],
    ),
    one<ListingRow>(`${LISTING_SELECT} where l.bbl = $1 order by l.last_seen desc limit 1`, [bbl]),
    loadBars(),
    loadUnitDealData([bbl]),
    loadAssumptions(),
  ]);
  const compIds = (estimate?.comps ?? []).map((c) => c.sale_id).filter((id): id is number => id != null);
  const comps = compIds.length
    ? await query<Comp>(
        `select s.id::text, s.bbl, s.sale_date, s.price, cu.unit_label, cu.sqft::float as sqft, cu.floor
         from sales s join units cu on cu.bbl = s.bbl where s.id = any($1::bigint[])`,
        [compIds],
      )
    : { rows: [] as Comp[] };
  const compById = new Map(comps.rows.map((c) => [Number(c.id), c]));
  const totalWeight = (estimate?.comps ?? []).reduce((a, c) => a + c.weight, 0);
  const building = titleCase(u.address);
  const inside = Math.round((coverage?.coverage ?? 0.8) * 10);
  const figures: KindFigures | undefined = estimate ? bars.kinds[kindFor(estimate)] : undefined;
  const rough = estimate?.method === "rough";
  const ownIds = new Set(own.rows.map((o) => Number(o.id)));
  const ownOnly =
    Boolean(estimate?.comps.length) &&
    estimate!.comps.every((c) => c.sale_id != null && ownIds.has(c.sale_id)) &&
    own.rows.some((o) => o.flags.includes("unusual"));
  const details = dealData.get(bbl);
  const onMarket = listing && (listing.status === "active" || listing.status === "in_contract");
  const deal = onMarket && verdict(listing, bars).kind !== "check"
    ? dealFor(details, listing.ask_price, listing.predicted_price, figures?.downside ?? null, assumptions, listing.sqft)
    : null;
  const checkRows = [
    ...unitChecks({
      sqft: u.sqft,
      taxableValue: u.taxable_value,
      marketValue: u.market_value,
      exemptions: u.exemptions ?? [],
      buildingSqft: u.building_sqft,
      ll97: (u.checks?.ll97 as Record<string, unknown> | undefined) ?? null,
      taxRate: assumptions.class2TaxRate,
      thisYear: new Date().getFullYear(),
    }),
    ...buildingChecks(u.checks),
  ];

  return (
    <div>
      <PageHeader
        title={unitName(u.unit_label)}
        crumbs={[
          { href: "/buildings", label: "Buildings" },
          { href: `/buildings/${u.building_id}`, label: building },
        ]}
      />

      <Facts
        className="mt-6"
        items={[
          { label: "Building", value: <Link href={`/buildings/${u.building_id}`} className="hover:underline">{building}</Link> },
          { label: "Neighborhood", value: u.neighborhood },
          { label: "Size", value: u.sqft ? `${int(u.sqft)} sq ft` : "Unknown", note: "City records" },
          { label: "Floor", value: u.floor ?? "—" },
        ]}
      />

      {flagged === "sale" && (
        <div className="mt-4">
          <Notice>Flag saved. If it takes the sale out, this estimate updates within about five minutes.</Notice>
        </div>
      )}

      <section className="mt-8 rounded-md border border-mortar bg-panel px-5 py-6 sm:px-7">
        {estimate ? (
          <EstimateBlock e={estimate} inside={inside} figures={figures} ownOnly={ownOnly} />
        ) : (
          <div>
            <p className="text-[16px] font-[560]">No estimate for this unit</p>
            <p className="mt-1 max-w-[64ch] text-slate">
              The building needs at least three sales in the last three years that count, and the unit needs a size on
              record. Neither is something a flag can fix, but if you know what it&apos;s worth, add a note below.
            </p>
          </div>
        )}
      </section>

      {listing && <ForSale l={listing} bars={bars} />}

      {deal && listing?.ask_price != null && (
        <Section
          id="deal"
          title="The deal"
          note="Buy at the asking price, do the work, sell at the renovated value. Every assumption is in Settings; the listing's own figures and anything entered below replace the guesses."
        >
          <DealPanel d={deal} ask={listing.ask_price} listingTaxes={details?.stated?.taxes?.value ?? null} />
        </Section>
      )}

      <DetailsForm bbl={u.bbl} details={details} saved={saved === "deal"} error={error === "dollars"} open={Boolean(onMarket)} />

      {checkRows.length > 0 && (
        <Section
          id="checks"
          title="Checks"
          note="From city records, refreshed weekly: this unit's taxes first, then the building. Watch means it could cost money or limit a deal."
        >
          <CheckList rows={checkRows} />
        </Section>
      )}

      {signals.rows.length > 0 && (
        <Section
          title="What the records show"
          note="From the city's deed, lien and mortgage records. No owner names are kept; look one up by hand only when a unit is worth it."
        >
          <SignalList
            signals={signals.rows}
            grades={coverage?.grades ?? null}
            ownerKind={u.owner_kind}
            yearBuilt={u.year_built}
          />
        </Section>
      )}

      {estimate && (
        <Section
          title="Based on these sales"
          note={
            rough
              ? "This building rarely sells, so each of its sales over the last ten years is adjusted for floor, size and how the neighborhood's prices have moved, then averaged with recent ones counting most. The last line is the neighborhood's typical level, adjusted to this unit; it carries a small share."
              : "Each sale is adjusted for floor, size and how the neighborhood's prices have moved since it closed. Recent sales of similar size count most, and sales of this same unit or line count extra."
          }
        >
          <TablePanel minWidth={720} phoneMinWidth={420}>
            <table className="data">
              <thead>
                <tr>
                  <th>Closed</th>
                  <th>Unit</th>
                  <th className="r wide">Sq ft</th>
                  <th className="r">Sold for</th>
                  <th className="r wide"><Explain term="psf_then">$/sq ft then</Explain></th>
                  <th className="r"><Explain term="adjusted_psf">$/sq ft adjusted to this unit</Explain></th>
                  <th className="r"><Explain term="counts_for">Counts for</Explain></th>
                </tr>
              </thead>
              <tbody>
                {estimate.comps.map((c) => {
                  if (c.sale_id == null) {
                    return (
                      <tr key="neighborhood" className="text-slate">
                        <td colSpan={2}>Neighborhood&apos;s typical level</td>
                        <td data-label="Sq ft" className="r wide">—</td>
                        <td data-label="Sold for" className="r">—</td>
                        <td data-label="$/sq ft then" className="r wide">—</td>
                        <td data-label="$/sq ft adjusted to this unit" className="r font-medium text-ink">{usd(c.adjusted_psf)}</td>
                        <td data-label="Counts for" className="r">{totalWeight ? `${Math.round((c.weight / totalWeight) * 100)}%` : "—"}</td>
                      </tr>
                    );
                  }
                  const s = compById.get(c.sale_id);
                  if (!s) return null;
                  return (
                    <tr key={c.sale_id}>
                      <td className="whitespace-nowrap">{formatDate(s.sale_date)}</td>
                      <td data-label="Unit">
                        <Link href={`/units/${s.bbl}`} className="row-link">
                          {s.unit_label ?? "—"}
                        </Link>
                        {s.bbl === u.bbl && <span className="ml-2 text-[12px] text-slate">This unit</span>}
                      </td>
                      <td data-label="Sq ft" className="r wide">{int(s.sqft)}</td>
                      <td data-label="Sold for" className="r">{usdShort(s.price)}</td>
                      <td data-label="$/sq ft then" className="r wide">{s.sqft ? usd(Number(s.price) / s.sqft) : "—"}</td>
                      <td data-label="$/sq ft adjusted to this unit" className="r font-medium">{usd(c.adjusted_psf)}</td>
                      <td data-label="Counts for" className="r">{totalWeight ? `${Math.round((c.weight / totalWeight) * 100)}%` : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TablePanel>
          {estimate.n_comps > estimate.comps.filter((c) => c.sale_id != null).length && (
            <p className="mt-2 text-[12.5px] text-slate">
              The {estimate.comps.filter((c) => c.sale_id != null).length} sales that count most are shown, out of{" "}
              {estimate.n_comps} used. Shares are of those shown.
            </p>
          )}
        </Section>
      )}

      <Section id="sales" title="This unit's own sales">
        {own.rows.length === 0 ? (
          <p className="text-slate">No recorded sales of this unit since 2016.</p>
        ) : (
          <TablePanel minWidth={560} phoneMinWidth={420}>
            <table className="data">
              <thead>
                <tr>
                  <th>Closed</th>
                  <th className="r">Price</th>
                  <th className="r wide">$/sq ft</th>
                  <th>Notes</th>
                  <th>
                    <span className="sr-only">Flag</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {own.rows.map((s) => {
                  const userOut = (s.user_flags ?? []).some((f) => f.reason === "not_market" || f.reason === "wrong_details");
                  const notes = [
                    s.excluded || userOut ? "Not used" : null,
                    ...s.flags.map((f) => FLAG_LABELS[f] ?? f),
                    ...(s.user_flags ?? []).map((f) => `${firstName(f.by)}: ${SALE_REASONS[f.reason]?.label ?? f.reason}`),
                  ].filter(Boolean);
                  return (
                  <tr key={s.id} className={s.excluded || userOut ? "text-faint" : ""}>
                    <td className="whitespace-nowrap">{formatDate(s.sale_date)}</td>
                    <td data-label="Price" className="r">{usd(s.price)}</td>
                    <td data-label="$/sq ft" className="r wide">{u.sqft ? usd(Number(s.price) / u.sqft) : "—"}</td>
                    <td data-label="Notes" className="text-[13px]">{notes.join("; ")}</td>
                    <td data-label="Flag" className="r">
                      <Link
                        href={`/sales/${s.id}/flag?return=/units/${u.bbl}`}
                        className="text-[13px] text-patina hover:underline hover:underline-offset-2"
                      >
                        Flag
                      </Link>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </TablePanel>
        )}
      </Section>

      <Section id="flag" title="Something off?" note="Flag the estimate if it doesn't match what you know about this unit. It goes on the list on the Accuracy page.">
        {flagged === "1" && (
          <div className="mb-4">
            <Notice>Flag saved. It&apos;s on the Accuracy page with what the estimate said today.</Notice>
          </div>
        )}
        {error && (
          <div className="mb-4">
            <Notice tone="warn">
              {error === "value"
                ? "That value didn't read as a dollar amount. Try 2.4M, 2,400,000 or 950K."
                : "Pick what's wrong first."}
            </Notice>
          </div>
        )}

        {flags.rows.length > 0 && (
          <ul className="mb-5 divide-y divide-wash rounded-md border border-mortar bg-panel">
            {flags.rows.map((f) => (
              <li key={f.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="font-medium">
                    {f.kind === "unit"
                      ? UNIT_REASONS[f.reason]
                      : `Sale of ${formatDate(f.sale_date)}: ${SALE_REASONS[f.reason]?.label}`}
                  </p>
                  <p className="text-[13px] text-slate">
                    {firstName(f.created_by)}, {formatWhen(f.created_at)}
                    {f.value_usd && `. Thinks it's worth ${usdShort(f.value_usd)}`}
                    {f.estimate_usd && ` (estimate then ${usdShort(f.estimate_usd)})`}
                  </p>
                  {f.note && <p className="mt-1 text-[14px]">{f.note}</p>}
                </div>
                <form action={closeFlag}>
                  <input type="hidden" name="id" value={f.id} />
                  <input type="hidden" name="return" value={`/units/${u.bbl}#flag`} />
                  <button className="rounded-md border border-mortar px-3 py-1.5 text-[13px] hover:border-ink">
                    {f.kind === "unit" ? "Mark done" : "Remove flag"}
                  </button>
                </form>
              </li>
            ))}
          </ul>
        )}

        <form action={flagUnit} className="rounded-md border border-mortar bg-panel px-5 py-5">
          <input type="hidden" name="bbl" value={u.bbl} />
          <fieldset>
            <legend className="text-[14px] font-medium">What&apos;s wrong?</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {Object.entries(UNIT_REASONS).map(([key, label]) => (
                <label key={key} className="flex cursor-pointer items-center gap-2.5 rounded-md border border-wash px-3 py-2 has-[:checked]:border-ink">
                  <input type="radio" name="reason" value={key} required className="accent-patina" />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="mt-4 grid gap-4 sm:grid-cols-[280px_1fr]">
            <label className="block">
              <span className="text-[14px] font-medium">What you think it&apos;s worth</span>
              <span className="ml-1 text-[13px] text-slate">(optional)</span>
              <input
                name="value"
                inputMode="decimal"
                placeholder="e.g. 2.4M"
                className="mt-1 w-full rounded-md border border-mortar bg-ground/40 px-3 py-2"
              />
            </label>
            <label className="block">
              <span className="text-[14px] font-medium">Note</span>
              <span className="ml-1 text-[13px] text-slate">(optional)</span>
              <input
                name="note"
                maxLength={1000}
                placeholder="e.g. Gut renovated in 2022, faces the air shaft"
                className="mt-1 w-full rounded-md border border-mortar bg-ground/40 px-3 py-2"
              />
            </label>
          </div>
          <button className="mt-5 rounded-md bg-ink px-4 py-2 text-[14px] font-medium text-ground hover:bg-patina">
            Flag this estimate
          </button>
        </form>
      </Section>
    </div>
  );
}

function EstimateBlock({ e, inside, figures, ownOnly }: { e: Estimate; inside: number; figures: KindFigures | undefined; ownOnly: boolean }) {
  const kind = kindFor(e);
  const traits = (e.traits ?? []).map((t) => TRAIT_LABELS[t] ?? t);
  const conf = CONFIDENCE[e.confidence];
  const rough = e.method === "rough";
  return (
    <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] md:gap-10">
      <div>
        <p className="text-[13.5px] text-slate">
          <Explain term={rough ? "rough" : "estimate"}>{rough ? "Rough estimate today" : "Estimated value today"}</Explain>
        </p>
        <p className="mt-1 text-[44px] font-[640] leading-none tracking-[-0.03em]">{usdShort(e.predicted_price)}</p>
        <p className="mt-2 text-slate">{usd(e.predicted_psf)} per sq ft</p>
      </div>
      <div>
        <RangeBar low={Number(e.low_price)} mid={Number(e.predicted_price)} high={Number(e.high_price)} />
        <p className="mt-3 text-[14px]">
          <Explain term="likely_range">Likely range</Explain> {usdShort(e.low_price)} to {usdShort(e.high_price)}.{" "}
          <span className="text-slate">{inside} in 10 past sales landed inside a range like this.</span>
        </p>
        <p className="mt-2 text-[14px]">
          <Explain term={rough ? "rough" : "confidence"}>{conf?.label ?? e.confidence}</Explain>.{" "}
          <span className="text-slate">
            {ownOnly
              ? "This unit sold far above the rest of the building (its deed confirms the price), so the other units aren't a fair comparison: the estimate is its own sale, moved with the neighborhood's prices since."
              : `${conf?.explain} Based on ${e.n_comps} ${e.n_comps === 1 ? "sale" : "sales"} in the building over the last ${rough ? "ten" : "five"} years.`}
            {figures &&
              ` ${KIND_LABELS[kind] ?? "Estimates like this"}${traits.length ? ` (${traits.join(", ")})` : ""}: past estimates for units like this typically missed by ${(figures.typical * 100).toFixed(1)}%.`}
          </span>
        </p>
      </div>
    </div>
  );
}

/** The range as a line with the estimate marked. Phase 2 adds the asking price to the same line. */
function RangeBar({ low, mid, high }: { low: number; mid: number; high: number }) {
  const pos = high > low ? ((mid - low) / (high - low)) * 100 : 50;
  return (
    <div aria-hidden className="pt-2">
      <div className="relative h-2 rounded-full bg-patina-soft">
        <div className="absolute top-1/2 h-5 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-sm bg-ink" style={{ left: `${pos}%` }} />
      </div>
      <div className="mt-2 flex justify-between text-[12.5px] text-slate">
        <span>{usdShort(low)}</span>
        <span>{usdShort(high)}</span>
      </div>
    </div>
  );
}

const STATUS_WORDS: Record<string, string> = {
  active: "For sale now",
  in_contract: "In contract",
  sold: "Sold",
  off_market: "Withdrawn from the market",
};

const ENDED_BY: Record<string, string> = {
  deed: "a deed recorded with the city",
  city_sale: "the city's sale records",
  alert: "a listing alert",
  quiet: `no new alert and no recorded sale for months`,
};

/** What the saved-search alerts say about this unit being on the market. */
function ForSale({ l, bars }: { l: ListingRow; bars: Awaited<ReturnType<typeof loadBars>> }) {
  const v = verdict(l, bars);
  const cut = l.first_price != null && l.ask_price != null && l.ask_price < l.first_price;
  const ended = l.status === "sold" || l.status === "off_market";
  const soldVs = (base: number | null) => (l.sold_price != null && base ? gapWords(1 - l.sold_price / base) : "—");
  return (
    <Section
      id="listing"
      title={STATUS_WORDS[l.status] ?? "Listed"}
      note={
        ended
          ? `Ended ${formatDate(l.ended_on)}, going by ${ENDED_BY[l.ended_reason ?? "alert"]}. Listed from ${formatDate(l.first_seen)}.`
          : "From your saved-search alerts. Each site link opens the listing there."
      }
    >
      {l.status === "sold" ? (
        <Facts
          items={[
            { label: "Last asking", help: "asking", value: usdShort(l.ask_at_sale ?? l.ask_price) },
            {
              label: "Sold for",
              help: "sold",
              value: l.sold_price != null ? usdShort(l.sold_price) : "Not published yet",
              note: l.sold_price != null ? `${soldVs(l.ask_at_sale)} asking` : "The city publishes the price within weeks",
            },
            {
              label: "Against estimate",
              help: "sold_vs_estimate",
              value: soldVs(l.estimate_at_listing),
              note: l.estimate_at_listing != null ? `Estimate while listed: ${usdShort(l.estimate_at_listing)}` : "No estimate while listed",
            },
            { label: "Days on the market", help: "days_on_market", value: int(daysListed(l)) },
          ]}
        />
      ) : (
      <Facts
        items={[
          {
            label: "Asking",
            help: "asking",
            value: usdShort(l.ask_price),
            note: cut ? `Was ${usdShort(l.first_price)}` : "No price change yet",
          },
          { label: "Against estimate", help: "against_estimate", value: gapWords(v.gap), note: v.detail },
          { label: "Verdict", help: "verdict", value: <VerdictLabel v={v} /> },
          ended
            ? { label: "Days listed", help: "days_on_market", value: int(daysListed(l)), note: `Last alert ${formatDate(l.last_seen)}` }
            : { label: "Listed", help: "listed", value: formatDate(l.first_seen), note: daysSince(l.first_seen) },
        ]}
      />
      )}
      <p className="mt-3 text-[14.5px]">
        <span className="text-slate">On </span>
        <SiteLinks sources={l.sources} />
        {l.sqft && l.city_sqft && Math.abs(l.sqft - l.city_sqft) / l.city_sqft > 0.05 && (
          <span className="block text-[13.5px] text-slate">
            The listing says {int(l.sqft)} sq ft; city records say {int(l.city_sqft)}. The estimate uses the city&apos;s
            figure.
          </span>
        )}
      </p>
      {l.history.length > 1 && (
        <ol className="mt-3 text-[14px] text-slate">
          {l.history.map((h) => (
            <li key={h.at}>
              {formatDate(h.at)}: {usdShort(h.price)}
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}

function daysSince(d: Date | string): string {
  const days = Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000);
  return days === 0 ? "Today" : days === 1 ? "1 day on the market" : `${days} days on the market`;
}

/** Paste a listing's text and enter our own figures; both feed the deal math. */
function DetailsForm({ bbl, details, saved, error, open }: { bbl: string; details: UnitDealData | undefined; saved: boolean; error: boolean; open: boolean }) {
  const ours = details?.ours;
  const stated = details?.stated ?? null;
  const field = "mt-1 w-full rounded-md border border-mortar bg-ground/40 px-3 py-2";
  const dollars = (n: number | null | undefined) => (n != null ? String(n) : "");
  const last = [ours, details?.listingText]
    .filter((x): x is { by: string; at: Date } => Boolean(x))
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())[0];
  return (
    <Section
      id="details"
      title="Listing details"
      note={
        <>
          <Explain term="listing_details">Paste the listing&apos;s description and facts</Explain>. Only what it states is read, with the
          words shown. Figures entered here beat the listing&apos;s, and the listing&apos;s beat the guesses in Settings.
        </>
      }
    >
      {saved && (
        <div className="mb-4">
          <Notice>Saved. The deal above uses it now.</Notice>
        </div>
      )}
      {error && (
        <div className="mb-4">
          <Notice tone="warn">A dollar amount didn&apos;t read. Try 2150, $2,150 or 2.1k.</Notice>
        </div>
      )}
      {stated && <StatedList s={stated} />}
      <details open={open || saved || error} className="mt-4 rounded-md border border-mortar bg-panel">
        <summary className="cursor-pointer px-5 py-3.5 text-[14.5px] font-medium">
          {details?.listingText || ours ? "Edit what's entered" : "Add listing text or our figures"}
        </summary>
        <form action={saveDealInputs} className="border-t border-wash px-5 pb-5 pt-4">
          <input type="hidden" name="bbl" value={bbl} />
          <label className="block">
            <span className="text-[14px] font-medium">Listing text</span>
            <textarea
              name="listing_text"
              rows={7}
              maxLength={20000}
              defaultValue={details?.listingText?.text ?? ""}
              placeholder="Paste from the listing page: price, size, rooms, common charges, taxes, the description."
              className={`${field} font-[inherit] text-[14px]`}
            />
          </label>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="text-[14px] font-medium">Condition now</span>
              <select name="condition" defaultValue={ours?.condition ?? ""} className={field}>
                <option value="">Not set</option>
                {Object.entries(CONDITION_NAMES).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-[14px] font-medium">Work to plan for</span>
              <select name="scope" defaultValue={ours?.scope ?? ""} className={field}>
                <option value="">Go by the condition</option>
                {Object.entries(SCOPE_NAMES).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-[14px] font-medium">Renovation budget</span>
              <span className="ml-1 text-[13px] text-slate">(optional, cushion added)</span>
              <input name="budget" inputMode="decimal" defaultValue={dollars(ours?.budget)} placeholder="e.g. 450k" className={field} />
            </label>
            <div className="grid grid-cols-2 gap-4">
              <label className="block">
                <span className="text-[14px] font-medium">Common charges</span>
                <input name="common_charges" inputMode="decimal" defaultValue={dollars(ours?.commonCharges)} placeholder="per month" className={field} />
              </label>
              <label className="block">
                <span className="text-[14px] font-medium">Taxes</span>
                <input name="taxes" inputMode="decimal" defaultValue={dollars(ours?.taxes)} placeholder="per month" className={field} />
              </label>
            </div>
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-4">
            <button className="rounded-md bg-ink px-4 py-2 text-[14px] font-medium text-ground hover:bg-patina">Save details</button>
            {last && (
              <span className="text-[13px] text-slate">
                Last saved by {firstName(last.by)}, {formatWhen(last.at)}
              </span>
            )}
          </div>
        </form>
      </details>
    </Section>
  );
}

/** What the pasted listing states, each with the words it came from. */
function StatedList({ s }: { s: Stated }) {
  if (nothingStated(s)) {
    return <p className="text-[14px] text-slate">The pasted text doesn&apos;t state any of the figures the deal uses.</p>;
  }
  const rows: { label: string; value: string; quote: string }[] = [];
  const money = (n: number) => `${usd(n)} a month`;
  if (s.commonCharges) rows.push({ label: "Common charges", value: money(s.commonCharges.value), quote: s.commonCharges.quote });
  if (s.taxes) rows.push({ label: "Taxes", value: money(s.taxes.value), quote: s.taxes.quote });
  if (s.sqft) rows.push({ label: "Size", value: `${int(s.sqft.value)} sq ft`, quote: s.sqft.quote });
  if (s.beds) rows.push({ label: "Bedrooms", value: s.beds.value === 0 ? "Studio" : String(s.beds.value), quote: s.beds.quote });
  if (s.baths) rows.push({ label: "Baths", value: String(s.baths.value), quote: s.baths.quote });
  if (s.condition) rows.push({ label: "Condition", value: s.condition.value === "renovated" ? "Renovated" : "Needs work", quote: s.condition.quote });
  if (s.outdoor)
    rows.push({
      label: "Outdoor space",
      value: `${s.outdoor.value.kind[0].toUpperCase()}${s.outdoor.value.kind.slice(1)}${s.outdoor.value.private === true ? ", private" : s.outdoor.value.private === false ? ", shared" : ""}`,
      quote: s.outdoor.quote,
    });
  if (s.exposures) rows.push({ label: "Exposure", value: s.exposures.value.map((d) => d[0].toUpperCase() + d.slice(1)).join(", "), quote: s.exposures.quote });
  if (s.ceilingFt) rows.push({ label: "Ceilings", value: `${s.ceilingFt.value} ft`, quote: s.ceilingFt.quote });
  for (const f of s.features) rows.push({ label: "Feature", value: f.value, quote: f.quote });
  return (
    <TablePanel minWidth={560} phoneMinWidth={360}>
      <table className="data">
        <thead>
          <tr>
            <th>The listing states</th>
            <th>Read as</th>
            <th className="wide">Its words</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={`${r.label}-${i}`}>
              <td className="whitespace-nowrap">{r.label}</td>
              <td data-label="Read as" className="font-medium">{r.value}</td>
              <td data-label="Its words" className="wide text-[13px] text-slate">&ldquo;{r.quote}&rdquo;</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TablePanel>
  );
}
