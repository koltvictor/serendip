import Link from "next/link";
import { Explain } from "@/components/explain";
import { notFound } from "next/navigation";

import { closeFlag, flagUnit } from "@/app/(app)/flags/actions";
import { SignalList, type Signal, type SignalGrade } from "@/components/signals";
import { SiteLinks, VerdictLabel } from "@/components/listing";
import { Empty, Facts, Notice, PageHeader, Section, TablePanel } from "@/components/ui";
import { LISTING_SELECT, type ListingRow, daysListed, gapWords, loadBars, verdict } from "@/lib/listings";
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
  searchParams: Promise<{ flagged?: string; error?: string }>;
}) {
  const { bbl } = await params;
  const { flagged, error } = await searchParams;
  if (!/^\d{10}$/.test(bbl)) notFound();
  const u = await one<Unit>(
    `select u.bbl, u.unit_label, u.floor, u.line, u.sqft::float as sqft, b.id::text as building_id, b.address, b.neighborhood,
            u.owner_kind, b.year_built
     from units u join buildings b on b.id = u.building_id where u.bbl = $1`,
    [bbl],
  );
  if (!u) notFound();
  const [estimate, own, flags, coverage, signals, listing, bars] = await Promise.all([
    one<Estimate>(
      `select method, predicted_price, predicted_psf, low_price, high_price, confidence, n_comps, median_comp_age_days, comps, as_of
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
  const typicalMiss = estimate?.method === "rough" ? coverage?.rough_miss : coverage?.comps_miss;
  const rough = estimate?.method === "rough";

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
          <EstimateBlock e={estimate} inside={inside} typicalMiss={typicalMiss ?? null} />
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
                        <td className="r wide">—</td>
                        <td className="r">—</td>
                        <td className="r wide">—</td>
                        <td className="r font-medium text-ink">{usd(c.adjusted_psf)}</td>
                        <td className="r">{totalWeight ? `${Math.round((c.weight / totalWeight) * 100)}%` : "—"}</td>
                      </tr>
                    );
                  }
                  const s = compById.get(c.sale_id);
                  if (!s) return null;
                  return (
                    <tr key={c.sale_id}>
                      <td className="whitespace-nowrap">{formatDate(s.sale_date)}</td>
                      <td>
                        <Link href={`/units/${s.bbl}`} className="row-link">
                          {s.unit_label ?? "—"}
                        </Link>
                        {s.bbl === u.bbl && <span className="ml-2 text-[12px] text-slate">This unit</span>}
                      </td>
                      <td className="r wide">{int(s.sqft)}</td>
                      <td className="r">{usdShort(s.price)}</td>
                      <td className="r wide">{s.sqft ? usd(Number(s.price) / s.sqft) : "—"}</td>
                      <td className="r font-medium">{usd(c.adjusted_psf)}</td>
                      <td className="r">{totalWeight ? `${Math.round((c.weight / totalWeight) * 100)}%` : "—"}</td>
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
                    <td className="r">{usd(s.price)}</td>
                    <td className="r wide">{u.sqft ? usd(Number(s.price) / u.sqft) : "—"}</td>
                    <td className="text-[13px]">{notes.join("; ")}</td>
                    <td className="r">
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

function EstimateBlock({ e, inside, typicalMiss }: { e: Estimate; inside: number; typicalMiss: number | null }) {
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
            {conf?.explain} Based on {e.n_comps} {e.n_comps === 1 ? "sale" : "sales"} in the building over the last{" "}
            {rough ? "ten" : "five"} years.
            {typicalMiss != null && ` Estimates made this way typically miss by ${(typicalMiss * 100).toFixed(1)}%.`}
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
