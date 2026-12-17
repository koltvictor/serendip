import Link from "next/link";
import { Explain } from "@/components/explain";
import { notFound } from "next/navigation";

import { CheckList } from "@/components/checks";
import { StackingPlan, planShape, type PlanUnit } from "@/components/stacking-plan";
import { Empty, Facts, Notice, PageHeader, Section, TablePanel } from "@/components/ui";
import { type CheckRow, buildingChecks } from "@/lib/checks";
import { one, query } from "@/lib/db";
import { CONFIDENCE, FLAG_LABELS, SALE_REASONS, SIGNALS, int, titleCase, usd, usdShort } from "@/lib/flags";
import { formatDate } from "@/lib/format";
import { firstName } from "@/lib/people";

type Building = {
  id: string;
  address: string | null;
  addresses: string[];
  neighborhood: string;
  year_built: number | null;
  stories: number | null;
  residential_units: number;
  legal_use_note: string | null;
  checks: Record<string, unknown> | null;
};
type Sale = {
  id: string;
  bbl: string;
  sale_date: Date;
  unit_label: string | null;
  sqft: number | null;
  price: string;
  flags: string[];
  excluded: boolean;
  user_flags: { reason: string; by: string }[] | null;
};
type Unit = PlanUnit & {
  low_price: string | null;
  high_price: string | null;
  confidence: string | null;
  signals: string[] | null;
};

export default async function BuildingPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ flagged?: string }>;
}) {
  const { id } = await params;
  const { flagged } = await searchParams;
  if (!/^\d+$/.test(id)) notFound();
  const b = await one<Building>(
    "select id::text, address, addresses, neighborhood, year_built, stories, residential_units, legal_use_note, checks from buildings where id = $1",
    [id],
  );
  if (!b) notFound();
  const [sales, units, stats, forSale, breaks] = await Promise.all([
    query<Sale>(
      `select s.id::text, s.bbl, s.sale_date, u.unit_label, u.sqft::float as sqft, s.price, s.flags, s.excluded,
              (select json_agg(json_build_object('reason', f.reason, 'by', f.created_by))
                 from flags f where f.subject_kind = 'sale' and f.subject_id = s.id::text and f.closed_at is null) as user_flags
       from sales s join units u on u.bbl = s.bbl
       where u.building_id = $1 and s.sale_date > current_date - interval '10 years'
       order by s.sale_date desc`,
      [id],
    ),
    query<Unit>(
      `select u.bbl, u.unit_label, u.floor, u.line, u.sqft::float as sqft,
              p.predicted_price, p.predicted_psf, p.low_price, p.high_price, p.confidence, p.method,
              (select count(*)::int from flags f where f.subject_kind = 'unit' and f.subject_id = u.bbl and f.closed_at is null) as open_flags,
              (select array_agg(sg.kind order by sg.kind) from signals sg
                where sg.subject_kind = 'unit' and sg.subject_id = u.bbl) as signals
       from units u left join predictions p on p.subject_id = u.bbl and p.subject_kind = 'unit' and p.kind = 'live'
       where u.building_id = $1
       order by u.floor nulls last, u.line nulls last,
                nullif(substring(u.unit_label from '^[0-9]+'), '')::int nulls last, u.unit_label`,
      [id],
    ),
    one<{ median_psf: number | null; sales_3y: number }>(
      `select case when count(*) filter (where not s.excluded and u.sqft > 0 and s.sale_date > current_date - interval '2 years'
                        and not ('developer' = any(s.flags) or 'no_deed' = any(s.flags))) >= 3
                   then percentile_cont(0.5) within group (order by s.price / u.sqft) filter (where not s.excluded and u.sqft > 0 and s.sale_date > current_date - interval '2 years'
                        and not ('developer' = any(s.flags) or 'no_deed' = any(s.flags))) end as median_psf,
              count(*) filter (where not s.excluded and s.sale_date > current_date - interval '3 years')::int as sales_3y
       from sales s join units u on u.bbl = s.bbl where u.building_id = $1`,
      [id],
    ),
    query<{ bbl: string | null; unit_label: string | null; city_unit_label: string | null; ask_price: number | null }>(
      `select l.bbl, l.unit_label, u.unit_label as city_unit_label, l.ask_price::float
       from listings l left join units u on u.bbl = l.bbl
       where l.building_id = $1 and l.status = 'active' order by l.ask_price`,
      [id],
    ),
    query<{ program: string; n: number; first_end: number | null; last_end: number | null }>(
      `select e->>'program' as program, count(*)::int as n, min((e->>'ends')::int) as first_end, max((e->>'ends')::int) as last_end
       from units u, jsonb_array_elements(u.exemptions) e where u.building_id = $1 group by 1 order by 2 desc`,
      [id],
    ),
  ]);
  const valued = units.rows.filter((u) => u.predicted_price);
  const cutoff = new Date();
  cutoff.setFullYear(cutoff.getFullYear() - 3);
  const recent = sales.rows.filter((s) => new Date(s.sale_date) >= cutoff);
  const older = sales.rows.filter((s) => new Date(s.sale_date) < cutoff);
  const hasPlan = planShape(units.rows) != null;
  const roughCount = valued.filter((u) => u.method === "rough").length;
  const lienUnits = units.rows.filter((u) => u.signals?.includes("common_charge_lien")).length;
  const longHeld = units.rows.filter((u) => u.signals?.includes("long_held")).length;
  const developerHeld = units.rows.filter((u) => u.signals?.includes("developer_unsold")).length;

  const thisYear = new Date().getFullYear();
  const breakRows: CheckRow[] = b.checks && Object.keys(b.checks).length
    ? breaks.rows.length
      ? breaks.rows.map((r) => ({
          key: `break-${r.program}`,
          label: `${r.program} tax break`,
          level: r.first_end != null && r.first_end - thisYear <= 5 ? "watch" : "note",
          text: `On ${r.n} of ${b.residential_units} units${r.first_end ? `, ending ${r.first_end === r.last_end ? r.first_end : `${r.first_end} to ${r.last_end}`}` : ""}. It phases out before it ends, so taxes rise, and buyers price that in.`,
          term: "tax_break",
        }))
      : [{ key: "breaks", label: "Tax breaks", level: "clear", text: "No 421-a, J-51 or similar tax break on any unit.", term: "tax_break" }]
    : [];
  const checkRows = [...breakRows.filter((r) => r.level === "watch"), ...buildingChecks(b.checks), ...breakRows.filter((r) => r.level !== "watch")];

  return (
    <div>
      <PageHeader
        title={titleCase(b.address)}
        lead={
          b.addresses.filter((a) => a !== b.address).length > 0
            ? `Also ${b.addresses.filter((a) => a !== b.address).map(titleCase).join(", ")}`
            : undefined
        }
        crumbs={[{ href: "/buildings", label: "Buildings" }]}
      />

      <Facts
        className="mt-6"
        items={[
          { label: "Neighborhood", value: b.neighborhood },
          { label: "Built", value: b.year_built ?? "Unknown", help: "built" },
          { label: "Floors", value: b.stories ? Math.round(Number(b.stories)) : "—" },
          {
            label: "Units",
            help: "units",
            value: int(b.residential_units),
            note: roughCount
              ? `${int(valued.length)} with an estimate, ${int(roughCount)} rough`
              : `${int(valued.length)} with an estimate`,
          },
          {
            label: "Typical $/sq ft",
            help: "typical_psf",
            value: stats?.median_psf ? usd(stats.median_psf) : "—",
            note: stats?.median_psf ? "Resales, last 2 years" : "Needs 3 resales in 2 years",
          },
          { label: "Sales, last 3 years", value: int(stats?.sales_3y ?? 0), note: "Counted toward estimates", help: "sales_3y" },
        ]}
      />
      {b.legal_use_note && (
        <div className="mt-4">
          <Notice tone="warn">{b.legal_use_note}</Notice>
        </div>
      )}
      {forSale.rows.length > 0 && (
        <div className="mt-4">
          <Notice>
            For sale now:{" "}
            {forSale.rows.map((l, i) => (
              <span key={i}>
                {i > 0 && ", "}
                {l.bbl ? (
                  <Link href={`/units/${l.bbl}#listing`} className="font-medium underline underline-offset-2">
                    {l.city_unit_label ?? l.unit_label}
                  </Link>
                ) : (
                  <span className="font-medium">{l.unit_label ?? "a unit"}</span>
                )}{" "}
                at {usdShort(l.ask_price)}
              </span>
            ))}
            .{" "}
            <Link href="/listings" className="underline underline-offset-2">
              All listings
            </Link>
          </Notice>
        </div>
      )}
      {(lienUnits > 0 || longHeld > 0 || developerHeld > 0) && (
        <div className="mt-4">
          <Notice tone={lienUnits >= 3 ? "warn" : "plain"}>
            {[
              lienUnits > 0 &&
                `${lienUnits} ${lienUnits === 1 ? "unit has" : "units have"} an open common-charge lien${
                  lienUnits >= 3 ? ". Several at once can mean the building's finances are weak: ask about a special assessment" : ""
                }.`,
              longHeld > 0 && `${longHeld} ${longHeld === 1 ? "unit has" : "units have"} been held 15+ years with no recent mortgage.`,
              developerHeld > 0 &&
                `${developerHeld} ${developerHeld === 1 ? "unit looks" : "units look"} never sold by the developer.`,
            ]
              .filter(Boolean)
              .join(" ")}{" "}
            Open a unit for details.
          </Notice>
        </div>
      )}
      {flagged === "sale" && (
        <div className="mt-4">
          <Notice>
            Flag saved. If it takes the sale out, the estimates here update within about five minutes.
          </Notice>
        </div>
      )}

      <Section
        title="Estimated value today"
        note={
          roughCount === valued.length && valued.length > 0
            ? "What each unit would likely sell for now. This building rarely sells, so these are rough estimates from its sales over the last ten years. Open a unit to see the sales behind it, or to flag it."
            : "What each unit would likely sell for now, worked out from this building's own sales. Open a unit to see the sales behind its estimate, or to flag it."
        }
      >
        {valued.length === 0 ? (
          <Empty title="No estimates for this building">
            None of its units has sold in the last ten years, so there&apos;s nothing in this building to base an
            estimate on. Estimates appear after the weekly refresh once one sells.
          </Empty>
        ) : (
          <>
            {hasPlan && <StackingPlan units={units.rows} />}
            {hasPlan ? (
              <details className="mt-5">
                <summary className="cursor-pointer text-[14px] font-medium text-patina">
                  All {units.rows.length} units as a list
                </summary>
                <div className="mt-3">
                  <UnitList units={units.rows} />
                </div>
              </details>
            ) : (
              <UnitList units={units.rows} />
            )}
          </>
        )}
      </Section>

      {checkRows.length > 0 && (
        <Section
          id="checks"
          title="Checks"
          note="What a buyer's lawyer would look up, from city records, refreshed weekly. Watch means it could cost money or limit a deal."
        >
          <CheckList rows={checkRows} />
        </Section>
      )}

      <Section
        id="sales"
        title="Sales"
        note="From city deed records, last three years first. A sale marked Not used doesn't count toward estimates. If a sale looks wrong to you, flag it."
      >
        {sales.rows.length === 0 ? (
          <Empty title="No recorded sales in the last 10 years" />
        ) : (
          <>
            {recent.length > 0 ? (
              <SalesTable rows={recent} buildingId={b.id} />
            ) : (
              <p className="text-slate">No sales in the last three years.</p>
            )}
            {older.length > 0 && (
              <details className="mt-4">
                <summary className="cursor-pointer text-[14px] font-medium text-patina">
                  {older.length} older sales, back to {formatDate(older[older.length - 1].sale_date).slice(-4)}
                </summary>
                <div className="mt-3">
                  <SalesTable rows={older} buildingId={b.id} />
                </div>
              </details>
            )}
          </>
        )}
      </Section>
    </div>
  );
}

function UnitList({ units }: { units: Unit[] }) {
  return (
    <TablePanel minWidth={620} phoneMinWidth={360}>
      <table className="data">
        <thead>
          <tr>
            <th>Unit</th>
            <th className="r wide">Sq ft</th>
            <th className="r"><Explain term="estimate">Estimate</Explain></th>
            <th className="r wide"><Explain term="price_per_sqft">$/sq ft</Explain></th>
            <th className="r"><Explain term="likely_range">Likely range</Explain></th>
            <th className="wide"><Explain term="confidence">Confidence</Explain></th>
            <th><Explain term="signals">Signals</Explain></th>
          </tr>
        </thead>
        <tbody>
          {units.map((u) => (
            <tr key={u.bbl}>
              <td>
                <Link href={`/units/${u.bbl}`} className="row-link font-medium">
                  {u.unit_label ?? "No number"}
                </Link>
                {u.open_flags > 0 && <span className="ml-2 text-[12px] text-slate">Flagged</span>}
              </td>
              <td data-label="Sq ft" className="r wide">{int(u.sqft)}</td>
              <td data-label="Estimate" className="r font-medium">{u.predicted_price ? usdShort(u.predicted_price) : "—"}</td>
              <td data-label="$/sq ft" className="r wide">{u.predicted_psf ? usd(u.predicted_psf) : "—"}</td>
              <td data-label="Likely range" className="r whitespace-nowrap text-slate">
                {u.low_price ? `${usdShort(u.low_price)} – ${usdShort(u.high_price)}` : "—"}
              </td>
              <td data-label="Confidence" className="wide text-slate">
                {u.confidence ? CONFIDENCE[u.confidence]?.short ?? u.confidence : "No sales to go on"}
              </td>
              <td data-label="Signals" className="text-[13px]">{(u.signals ?? []).map((k) => SIGNALS[k]?.short ?? k).join(", ")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TablePanel>
  );
}

function SalesTable({ rows, buildingId }: { rows: Sale[]; buildingId: string }) {
  return (
    <TablePanel minWidth={720} phoneMinWidth={520}>
      <table className="data">
        <thead>
          <tr>
            <th>Closed</th>
            <th>Unit</th>
            <th className="r wide">Sq ft</th>
            <th className="r">Price</th>
            <th className="r"><Explain term="price_per_sqft">$/sq ft</Explain></th>
            <th><Explain term="counts">Counts?</Explain></th>
            <th><Explain term="why">Why</Explain></th>
            <th>
              <span className="sr-only">Flag</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => {
            const userOut = (s.user_flags ?? []).some((f) => f.reason === "not_market" || f.reason === "wrong_details");
            const out = s.excluded || userOut;
            const less = !out && (s.flags.includes("developer") || s.flags.includes("no_deed"));
            const why = [
              ...s.flags.map((f) => FLAG_LABELS[f] ?? f),
              ...(s.user_flags ?? []).map((f) => `${firstName(f.by)}: ${SALE_REASONS[f.reason]?.label ?? f.reason}`),
            ];
            return (
              <tr key={s.id} className={out ? "text-faint" : ""}>
                <td className="whitespace-nowrap">{formatDate(s.sale_date)}</td>
                <td data-label="Unit">
                  <Link href={`/units/${s.bbl}`} className="row-link">
                    {s.unit_label ?? "—"}
                  </Link>
                </td>
                <td data-label="Sq ft" className="r wide">{int(s.sqft)}</td>
                <td data-label="Price" className="r">{usd(s.price)}</td>
                <td data-label="$/sq ft" className="r">{s.sqft ? usd(Number(s.price) / s.sqft) : "—"}</td>
                <td data-label="Counts?" className="whitespace-nowrap">{out ? "Not used" : less ? "Yes, less" : "Yes"}</td>
                <td data-label="Why" className="text-[13px]">{why.join("; ")}</td>
                <td data-label="Flag" className="r">
                  <Link
                    href={`/sales/${s.id}/flag?return=/buildings/${buildingId}`}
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
  );
}
