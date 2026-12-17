import Link from "next/link";

import { Explain } from "@/components/explain";
import { DealLabel } from "@/components/deal";
import { SiteLinks, VerdictLabel } from "@/components/listing";
import { Empty, Facts, PageHeader, TablePanel } from "@/components/ui";
import { one, query } from "@/lib/db";
import { dealFor, loadAssumptions, loadUnitDealData } from "@/lib/deal-data";
import type { Deal } from "@/lib/deals";
import { int, usdShort } from "@/lib/flags";
import { formatDate } from "@/lib/format";
import {
  type Bars,
  LISTING_SELECT,
  type ListingRow,
  daysListed,
  gapWords,
  inPriceRange,
  listingName,
  kindFor,
  loadBars,
  sortListings,
} from "@/lib/listings";

export const dynamic = "force-dynamic";

const TABS = {
  sale: { label: "For sale", where: "l.status in ('active', 'in_contract')", order: "l.first_seen desc" },
  sold: { label: "Sold", where: "l.status = 'sold'", order: "l.ended_on desc nulls last" },
  withdrawn: { label: "Withdrawn", where: "l.status = 'off_market'", order: "l.ended_on desc nulls last" },
} as const;
type Tab = keyof typeof TABS;

type Outcomes = {
  sold: number;
  priced: number;
  vs_ask: number | null;
  vs_estimate: number | null;
  days_to_sale: number | null;
  withdrawn: number;
  days_to_withdraw: number | null;
};

export default async function ListingsPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const { show } = await searchParams;
  const tab: Tab = show === "sold" || show === "withdrawn" ? show : "sale";
  const [bars, listings, counts, outcomes] = await Promise.all([
    loadBars(),
    query<ListingRow>(`${LISTING_SELECT} where ${TABS[tab].where} order by ${TABS[tab].order} limit 500`),
    query<{ status: string; n: number }>("select status, count(*)::int as n from listings group by status"),
    one<Outcomes>(
      `select count(*) filter (where status = 'sold')::int as sold,
              count(*) filter (where status = 'sold' and sold_price is not null and ask_at_sale is not null)::int as priced,
              percentile_cont(0.5) within group (order by sold_price / ask_at_sale - 1)
                filter (where status = 'sold' and sold_price is not null and ask_at_sale > 0) as vs_ask,
              percentile_cont(0.5) within group (order by sold_price / estimate_at_listing - 1)
                filter (where status = 'sold' and sold_price is not null and estimate_at_listing > 0) as vs_estimate,
              percentile_cont(0.5) within group (order by ended_on - first_seen::date)
                filter (where status = 'sold') as days_to_sale,
              count(*) filter (where status = 'off_market')::int as withdrawn,
              percentile_cont(0.5) within group (order by ended_on - first_seen::date)
                filter (where status = 'off_market') as days_to_withdraw
       from listings`,
    ),
  ]);
  const deals = tab === "sale" ? await listingDeals(listings.rows, bars) : new Map<string, Deal | null>();
  const n = (status: string) => counts.rows.find((r) => r.status === status)?.n ?? 0;
  const tabCount: Record<Tab, number> = { sale: n("active") + n("in_contract"), sold: n("sold"), withdrawn: n("off_market") };
  const total = tabCount.sale + tabCount.sold + tabCount.withdrawn;

  return (
    <div>
      <PageHeader
        title="Listings"
        lead="Apartments for sale from your saved searches, each checked against today's estimate for that unit, and what became of them once they left the market."
      />

      {total === 0 ? (
        <div className="mt-7">
          <Empty title="No listings yet">
            Listings show up here within five minutes of a saved-search alert reaching in@serendip.gallery.
          </Empty>
        </div>
      ) : (
        <>
          <div className="mt-7 flex flex-wrap gap-2 text-[14px]">
            {(Object.keys(TABS) as Tab[]).map((t) => (
              <Link
                key={t}
                href={t === "sale" ? "/listings" : `/listings?show=${t}`}
                aria-current={t === tab ? "true" : undefined}
                className={`rounded-md border px-2.5 py-1.5 ${
                  t === tab ? "border-ink bg-ink text-ground" : "border-mortar bg-panel text-slate hover:text-ink"
                }`}
              >
                {TABS[t].label} <span className="tabular-nums opacity-70">{int(tabCount[t])}</span>
              </Link>
            ))}
          </div>

          {tab === "sale" && <ForSale rows={listings.rows} bars={bars} deals={deals} />}
          {tab === "sold" && <Sold rows={listings.rows} o={outcomes} />}
          {tab === "withdrawn" && <Withdrawn rows={listings.rows} o={outcomes} bars={bars} />}
        </>
      )}
    </div>
  );
}

/** The deal math for every listing with an asking price and an estimate, keyed by listing id. */
async function listingDeals(rows: ListingRow[], bars: Bars): Promise<Map<string, Deal | null>> {
  const priced = rows.filter((l) => l.bbl && l.ask_price != null && l.predicted_price != null);
  const [data, a] = await Promise.all([loadUnitDealData(priced.map((l) => l.bbl!)), loadAssumptions()]);
  return new Map(
    priced.map((l) => [
      l.id,
      dealFor(data.get(l.bbl!), l.ask_price, l.predicted_price, bars.kinds[kindFor(l)]?.downside ?? null, a, l.sqft),
    ]),
  );
}

function ForSale({ rows: raw, bars, deals }: { rows: ListingRow[]; bars: Awaited<ReturnType<typeof loadBars>>; deals: Map<string, Deal | null> }) {
  const rows = sortListings(raw, bars);
  const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
  const inRange = rows.filter(({ l }) => inPriceRange(l, bars));
  if (!rows.length) return <p className="mt-6 text-slate">Nothing for sale from the alerts right now.</p>;
  return (
    <>
      <Facts
        className="mt-5"
        items={[
          { label: "For sale now", help: "for_sale_now", value: int(rows.length), note: "From every alert so far" },
          {
            label: "New this week",
            help: "new_this_week",
            value: int(rows.filter(({ l }) => new Date(l.first_seen).getTime() > weekAgo).length),
          },
          {
            label: "Cheap",
            help: "verdict",
            value: int(inRange.filter(({ v }) => v.kind === "cheap").length),
            note: `In your ${usdShort(bars.min)} to ${usdShort(bars.max)} range`,
          },
          {
            label: "Clear the bar after work",
            help: "deal_verdict",
            value: int(inRange.filter(({ l, v }) => v.kind !== "check" && deals.get(l.id)?.verdict === "clears").length),
            note: `${int(inRange.filter(({ l, v }) => v.kind !== "check" && deals.get(l.id)?.verdict === "close").length)} close`,
          },
          {
            label: "No estimate",
            help: "verdict",
            value: int(rows.filter(({ v }) => v.kind === "none").length),
            note: "Mostly new developments",
          },
        ]}
      />
      <div className="mt-6">
        <TablePanel minWidth={860} phoneMinWidth={560}>
          <table className="data">
            <thead>
              <tr>
                <th>Listing</th>
                <th className="r"><Explain term="asking">Asking</Explain></th>
                <th className="r wide"><Explain term="estimate">Estimate</Explain></th>
                <th className="r"><Explain term="against_estimate">Against estimate</Explain></th>
                <th><Explain term="verdict">Verdict</Explain></th>
                <th className="r"><Explain term="deal_profit">After the work</Explain></th>
                <th className="wide"><Explain term="listed">Listed</Explain></th>
                <th className="wide"><Explain term="sites">Sites</Explain></th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ l, v }) => {
                const cut = l.first_price != null && l.ask_price != null && l.ask_price < l.first_price;
                const range = inPriceRange(l, bars)
                  ? null
                  : l.ask_price != null && l.ask_price > bars.max
                    ? `Over the ${usdShort(bars.max)} limit`
                    : `Under the ${usdShort(bars.min)} limit`;
                return (
                  <tr key={l.id}>
                    <td className="max-w-[300px]">
                      <ListingCell l={l} extra={[l.status === "in_contract" ? "In contract" : null, range]} />
                      {v.kind === "none" && (
                        <span className="block text-[12.5px] text-faint">
                          <Explain term={l.match === "none" ? "no_estimate_building" : "no_estimate"}>{v.short}</Explain>
                        </span>
                      )}
                    </td>
                    <td data-label="Asking" className="r whitespace-nowrap">
                      {usdShort(l.ask_price)}
                      {cut && <span className="block text-[12.5px] text-slate">Was {usdShort(l.first_price)}</span>}
                    </td>
                    <td data-label="Estimate" className="r wide whitespace-nowrap">{estimate(l)}</td>
                    <td data-label="Against estimate" className="r whitespace-nowrap">{gapWords(v.gap)}</td>
                    <td data-label="Verdict" className="whitespace-nowrap">
                      <VerdictLabel v={v} />
                    </td>
                    <td data-label="After the work" className="r">
                      {v.kind === "check" ? (
                        <span className="text-faint">—</span>
                      ) : deals.get(l.id) && l.bbl ? (
                        <Link href={`/units/${l.bbl}#deal`} className="hover:underline hover:underline-offset-2">
                          <DealLabel d={deals.get(l.id)!} />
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
                );
              })}
            </tbody>
          </table>
        </TablePanel>
      </div>
      <p className="mt-3 max-w-[72ch] text-[13.5px] text-slate">
        Estimates marked ~ are rough: the building rarely sells, so the bar is higher. After the work is the profit
        and its share of what&apos;s put in, once renovation, taxes, common charges and selling costs are paid. Open a
        unit to see every line, or to paste the listing&apos;s own figures.
      </p>
    </>
  );
}

function Sold({ rows, o }: { rows: ListingRow[]; o: Outcomes | null }) {
  const few = (o?.priced ?? 0) < 5;
  return (
    <>
      <Facts
        className="mt-5"
        items={[
          { label: "Sold", help: "sold", value: int(o?.sold ?? 0), note: "Since the alerts began" },
          {
            label: "Sold against asking",
            help: "sold_vs_asking",
            value: o?.vs_ask != null ? gapWords(-o.vs_ask) : "—",
            note: few ? "Too few sales to read yet" : "The typical sale",
          },
          {
            label: "Sold against estimate",
            help: "sold_vs_estimate",
            value: o?.vs_estimate != null ? gapWords(-o.vs_estimate) : "—",
            note: "Our estimate while it was listed",
          },
          {
            label: "Days on the market",
            help: "days_on_market",
            value: o?.days_to_sale != null ? int(o.days_to_sale) : "—",
            note: "First alert to deed, typical",
          },
        ]}
      />
      {rows.length === 0 ? (
        <p className="mt-6 max-w-[68ch] text-slate">
          None yet. A listing counts as sold when a deed or a city sale for that unit is recorded after it was listed,
          usually within days of closing. Closings follow listings by two to four months, so the first ones show up in
          the spring.
        </p>
      ) : (
        <div className="mt-6">
          <TablePanel minWidth={740} phoneMinWidth={500}>
            <table className="data">
              <thead>
                <tr>
                  <th>Listing</th>
                  <th className="r"><Explain term="asking">Last asking</Explain></th>
                  <th className="r">Sold for</th>
                  <th className="r"><Explain term="sold_vs_asking">Against asking</Explain></th>
                  <th className="r wide"><Explain term="sold_vs_estimate">Against estimate</Explain></th>
                  <th className="r wide"><Explain term="days_on_market">Days</Explain></th>
                  <th className="wide">Sold</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((l) => (
                  <tr key={l.id}>
                    <td className="max-w-[300px]">
                      <ListingCell l={l} />
                    </td>
                    <td data-label="Last asking" className="r whitespace-nowrap">{usdShort(l.ask_at_sale ?? l.ask_price)}</td>
                    <td data-label="Sold for" className="r whitespace-nowrap">
                      {l.sold_price != null ? usdShort(l.sold_price) : <span className="text-faint">Not published yet</span>}
                    </td>
                    <td data-label="Against asking" className="r whitespace-nowrap">{ratioWords(l.sold_price, l.ask_at_sale)}</td>
                    <td data-label="Against estimate" className="r wide whitespace-nowrap">{ratioWords(l.sold_price, l.estimate_at_listing)}</td>
                    <td data-label="Days" className="r wide whitespace-nowrap">{int(daysListed(l))}</td>
                    <td data-label="Sold" className="wide whitespace-nowrap text-slate">{formatDate(l.ended_on)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TablePanel>
        </div>
      )}
    </>
  );
}

function Withdrawn({ rows, o, bars }: { rows: ListingRow[]; o: Outcomes | null; bars: Awaited<ReturnType<typeof loadBars>> }) {
  return (
    <>
      <p className="mt-5 max-w-[68ch] text-[14.5px] text-slate">
        Owners who tried to sell and stopped: no new alert and no recorded sale for {int(bars.quietDays)} days, or a
        site said it came off the market. Worth a second look, since the owner wanted to sell; they&apos;re the first
        candidates for a letter once letters are built.
      </p>
      <Facts
        className="mt-4"
        items={[
          { label: "Withdrawn", help: "withdrawn", value: int(o?.withdrawn ?? 0) },
          {
            label: "Days listed",
            help: "days_on_market",
            value: o?.days_to_withdraw != null ? int(o.days_to_withdraw) : "—",
            note: "First alert to last, typical",
          },
        ]}
      />
      {rows.length > 0 && (
        <div className="mt-6">
          <TablePanel minWidth={720} phoneMinWidth={480}>
            <table className="data">
              <thead>
                <tr>
                  <th>Listing</th>
                  <th className="r"><Explain term="asking">Last asking</Explain></th>
                  <th className="r wide"><Explain term="estimate">Estimate</Explain></th>
                  <th className="r"><Explain term="against_estimate">Against estimate</Explain></th>
                  <th className="r wide"><Explain term="days_on_market">Days listed</Explain></th>
                  <th className="wide">Last alert</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((l) => (
                  <tr key={l.id}>
                    <td className="max-w-[300px]">
                      <ListingCell l={l} />
                    </td>
                    <td data-label="Last asking" className="r whitespace-nowrap">{usdShort(l.ask_price)}</td>
                    <td data-label="Estimate" className="r wide whitespace-nowrap">{estimate(l)}</td>
                    <td data-label="Against estimate" className="r whitespace-nowrap">
                      {l.predicted_price && l.ask_price ? gapWords((l.predicted_price - l.ask_price) / l.predicted_price) : "—"}
                    </td>
                    <td data-label="Days listed" className="r wide whitespace-nowrap">{int(daysListed(l))}</td>
                    <td data-label="Last alert" className="wide whitespace-nowrap text-slate">{formatDate(l.last_seen)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TablePanel>
        </div>
      )}
    </>
  );
}

function ListingCell({ l, extra = [] }: { l: ListingRow; extra?: (string | null)[] }) {
  return (
    <>
      {l.bbl ? (
        <Link href={`/units/${l.bbl}#listing`} className="row-link font-medium">
          {listingName(l)}
        </Link>
      ) : (
        <span className="font-medium">{listingName(l)}</span>
      )}
      <span className="block text-[12.5px] text-slate">{[l.neighborhood, specs(l), ...extra].filter(Boolean).join(". ")}</span>
    </>
  );
}

function estimate(l: ListingRow) {
  return l.predicted_price != null ? `${l.method === "rough" ? "~" : ""}${usdShort(l.predicted_price)}` : "—";
}

/** sold 1.9M against 2.0M -> "5.0% below"; nothing to compare -> a dash. */
function ratioWords(value: number | null, base: number | null) {
  if (value == null || !base) return "—";
  return gapWords(1 - value / base);
}

function specs(l: ListingRow): string | null {
  const parts = [];
  if (l.beds != null) parts.push(l.beds === 0 ? "Studio" : `${l.beds} ${l.beds === 1 ? "bed" : "beds"}`);
  if (l.baths != null) parts.push(`${l.baths} ${l.baths === 1 ? "bath" : "baths"}`);
  if (l.sqft) parts.push(`${int(l.sqft)} sq ft`);
  return parts.length ? parts.join(", ") : null;
}

