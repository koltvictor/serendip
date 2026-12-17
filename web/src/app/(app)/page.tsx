import Link from "next/link";

import { DealLabel } from "@/components/deal";
import { Explain } from "@/components/explain";
import { SiteLinks } from "@/components/listing";
import { ButtonLink, Facts, PageHeader, Section, TablePanel } from "@/components/ui";
import { one, query } from "@/lib/db";
import { dealFor, loadAssumptions, loadUnitDealData } from "@/lib/deal-data";
import type { Deal } from "@/lib/deals";
import { int, pct, usdShort } from "@/lib/flags";
import { formatAgo, formatBytes, formatDate, formatUsd } from "@/lib/format";
import {
  LISTING_SELECT,
  type ListingRow,
  type Verdict,
  gapWords,
  inPriceRange,
  listingName,
  kindFor,
  loadBars,
  sortListings,
} from "@/lib/listings";

type Run = { job: string; status: string; finished_at: Date | null; started_at: Date; detail: Record<string, unknown> };

async function lastRun(job: string) {
  return one<Run>(
    "select job, status, started_at, finished_at, detail from job_runs where job = $1 order by started_at desc limit 1",
    [job],
  );
}

export default async function BriefPage() {
  const [docs, intake, backup, bar, accuracy, scope, openFlags, bars, listings] = await Promise.all([
    one<{ total: number; week: number }>(
      `select count(*)::int as total,
              count(*) filter (where received_at > now() - interval '7 days')::int as week
       from documents where parse_status <> 'duplicate'`,
    ),
    lastRun("intake"),
    lastRun("backup"),
    query<{ key: string; value: number }>(
      "select key, value from settings where key in ('bar_min_profit_usd', 'bar_min_profit_pct')",
    ),
    one<{ median_error: number | null; gate: number | null }>(
      `select (summary->'resale'->>'median_error')::float as median_error, (summary->>'gate')::float as gate
       from accuracy_runs order by id desc limit 1`,
    ),
    one<{ units: number; buildings: number }>(
      `select count(*)::int as units, count(distinct u.building_id)::int as buildings
       from predictions p join units u on u.bbl = p.subject_id where p.kind = 'live' and p.subject_kind = 'unit'`,
    ),
    one<{ n: number }>("select count(*)::int as n from flags where closed_at is null"),
    loadBars(),
    query<ListingRow>(`${LISTING_SELECT} where l.status = 'active'`),
  ]);
  const inRange = sortListings(listings.rows, bars).filter(({ l }) => inPriceRange(l, bars));
  const priced = inRange.filter(({ l }) => l.bbl && l.ask_price != null && l.predicted_price != null);
  const [dealData, assumptions] = await Promise.all([loadUnitDealData(priced.map(({ l }) => l.bbl!)), loadAssumptions()]);
  const deals = new Map<string, Deal | null>(
    priced.map(({ l }) => [
      l.id,
      dealFor(dealData.get(l.bbl!), l.ask_price, l.predicted_price, bars.kinds[kindFor(l)]?.downside ?? null, assumptions, l.sqft),
    ]),
  );
  const sorted = inRange.map((r) => ({ ...r, d: deals.get(r.l.id) ?? null }));
  // A listing whose price and estimate are far apart is a data question first, never a deal.
  const clears = sorted.filter(({ v, d }) => v.kind !== "check" && d?.verdict === "clears").sort((a, b) => b.d!.profit - a.d!.profit);
  const cheapAll = sorted.filter(({ v }) => v.kind === "cheap");
  const cheap = cheapAll.filter(({ d }) => d?.verdict !== "clears");
  const close = sorted.filter(
    ({ v, d }) => v.kind !== "check" && (v.kind === "close" || d?.verdict === "close") && d?.verdict !== "clears" && v.kind !== "cheap",
  );
  const setting = (key: string) => Number(bar.rows.find((r) => r.key === key)?.value ?? 0);

  return (
    <div>
      <PageHeader
        title="Brief"
        lead={`Deals that clear the bar: at least ${formatUsd(setting("bar_min_profit_usd"))} profit and ${Math.round(
          setting("bar_min_profit_pct") * 100,
        )}% on everything put in, after every cost.`}
      />

      {clears.length > 0 && (
        <Section
          title={`Clear the bar after the work: ${clears.length}`}
          note="Bought at the asking price, with the work it needs and every tax, fee and month of carrying costs paid, the profit at resale still clears the bar. Open one to see every line."
        >
          <DealTable rows={clears} />
        </Section>
      )}

      {cheap.length > 0 && (
        <Section
          title={`Priced below value: ${cheap.length}`}
          note={`Listed far enough below today's estimate that our own error rarely explains it (fewer than 1 in 20 past estimates for units like it were that far too high), before any work.${cheapAll.length > cheap.length ? " Listings in the list above aren't repeated." : ""}`}
        >
          <DealTable rows={cheap} />
        </Section>
      )}

      {clears.length === 0 && cheapAll.length === 0 && (
        <section className="mt-7 rounded-md border border-mortar bg-panel px-5 py-7 sm:px-7">
          <p className="text-[18px] font-[600] tracking-[-0.01em]">Nothing clears the bar yet</p>
          <p className="mt-1 max-w-[62ch] text-slate">
            {listings.rows.length > 0
              ? `${int(listings.rows.length)} ${listings.rows.length === 1 ? "listing" : "listings"} read so far. None in your ${usdShort(bars.min)} to ${usdShort(bars.max)} range is far enough below its estimate, or leaves enough profit after the work.`
              : `Listings from your saved searches are read within five minutes of arriving. Each one is checked against today's estimates for ${int(scope?.units ?? 0)} units in ${int(scope?.buildings ?? 0)} buildings.`}
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <ButtonLink href="/listings">See every listing</ButtonLink>
            <ButtonLink href="/accuracy">How accurate the estimates are</ButtonLink>
          </div>
        </section>
      )}

      {close.length > 0 && (
        <Section title={`Close: ${close.length}`} note="Just short of either bar: price against value, or profit after the work. Worth watching for a price cut.">
          <DealTable rows={close} />
        </Section>
      )}

      {(openFlags?.n ?? 0) > 0 && (
        <p className="mt-4 text-[14.5px]">
          <Link href="/accuracy#flags" className="font-medium text-patina hover:underline hover:underline-offset-2">
            {openFlags?.n} open {openFlags?.n === 1 ? "flag" : "flags"}
          </Link>{" "}
          <span className="text-slate">on estimates or sales.</span>
        </p>
      )}

      <Section title="Behind the scenes">
        <Facts
          items={[
            {
              label: "Emails received",
              help: "emails",
              value: int(docs?.total ?? 0),
              note: `${docs?.week ?? 0} in the last 7 days`,
            },
            {
              label: "Mail last checked",
              help: "mail_checked",
              value: intake ? formatAgo(intake.finished_at ?? intake.started_at) : "Never",
              note: intake ? statusNote(intake) : "The worker hasn't run yet",
            },
            {
              label: "Last backup",
              help: "backup",
              value: backup ? formatAgo(backup.finished_at ?? backup.started_at) : "Never",
              note: backup
                ? backup.status === "ok"
                  ? formatBytes(Number(backup.detail.bytes))
                  : statusNote(backup)
                : "Runs nightly at 3:30 a.m. New York time",
            },
            {
              label: "Typical miss",
              help: "typical_miss",
              value: accuracy?.median_error != null ? pct(accuracy.median_error) : "—",
              note: accuracy?.median_error != null ? `Target ${pct(accuracy.gate ?? 0.07, 0)}` : "Runs after the city records load",
            },
          ]}
        />
      </Section>
    </div>
  );
}

function DealTable({ rows }: { rows: { l: ListingRow; v: Verdict; d: Deal | null }[] }) {
  return (
    <TablePanel minWidth={760} phoneMinWidth={520}>
      <table className="data">
        <thead>
          <tr>
            <th>Listing</th>
            <th className="r">Asking</th>
            <th className="r wide">Estimate</th>
            <th className="r"><Explain term="against_estimate">Against estimate</Explain></th>
            <th className="r"><Explain term="deal_profit">After the work</Explain></th>
            <th className="wide">Listed</th>
            <th className="wide">Sites</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ l, v, d }) => (
            <tr key={l.id}>
              <td>
                {l.bbl ? (
                  <Link href={`/units/${l.bbl}`} className="row-link font-medium">
                    {listingName(l)}
                  </Link>
                ) : (
                  listingName(l)
                )}
                {l.neighborhood && <span className="block text-[12.5px] text-slate">{l.neighborhood}</span>}
              </td>
              <td data-label="Asking" className="r whitespace-nowrap">{usdShort(l.ask_price)}</td>
              <td data-label="Estimate" className="r wide whitespace-nowrap">
                {l.method === "rough" ? "~" : ""}
                {usdShort(l.predicted_price)}
              </td>
              <td data-label="Against estimate" className="r whitespace-nowrap font-medium">{gapWords(v.gap)}</td>
              <td data-label="After the work" className="r">
                {d && l.bbl ? (
                  <Link href={`/units/${l.bbl}#deal`} className="hover:underline hover:underline-offset-2">
                    <DealLabel d={d} />
                  </Link>
                ) : (
                  <DealLabel d={null} />
                )}
              </td>
              <td data-label="Listed" className="wide whitespace-nowrap text-slate">{formatDate(l.first_seen)}</td>
              <td data-label="Sites" className="wide">
                <SiteLinks sources={l.sources} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TablePanel>
  );
}

function statusNote(run: Run): string {
  if (run.status === "error") return `Failed: ${String(run.detail.error ?? "unknown error")}`;
  if (run.status === "running") return "Running now";
  if (run.job === "intake") return `${run.detail.new ?? 0} new last time`;
  return "OK";
}
