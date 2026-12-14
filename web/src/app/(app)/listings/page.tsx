import Link from "next/link";

import { Explain } from "@/components/explain";
import { SiteLinks, VerdictLabel } from "@/components/listing";
import { Empty, Facts, PageHeader, TablePanel } from "@/components/ui";
import { query } from "@/lib/db";
import { int, usdShort } from "@/lib/flags";
import { formatDate } from "@/lib/format";
import {
  LISTING_SELECT,
  type ListingRow,
  gapWords,
  inPriceRange,
  listingName,
  loadBars,
  sortListings,
} from "@/lib/listings";

export const dynamic = "force-dynamic";

export default async function ListingsPage() {
  const [bars, listings] = await Promise.all([
    loadBars(),
    query<ListingRow>(`${LISTING_SELECT} where l.status = 'active' order by l.first_seen desc limit 500`),
  ]);
  const rows = sortListings(listings.rows, bars);
  const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
  const inRange = rows.filter(({ l }) => inPriceRange(l, bars));

  return (
    <div>
      <PageHeader
        title="Listings"
        lead="Apartments for sale from your saved searches, each checked against today's estimate for that unit. The furthest below its estimate comes first."
      />

      {rows.length === 0 ? (
        <div className="mt-7">
          <Empty title="No listings yet">
            Listings show up here within five minutes of a saved-search alert reaching in@serendip.gallery.
          </Empty>
        </div>
      ) : (
        <>
          <Facts
            className="mt-7"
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
                label: "No estimate",
                help: "verdict",
                value: int(rows.filter(({ v }) => v.kind === "none").length),
                note: "Mostly new developments",
              },
            ]}
          />

          <div className="mt-6">
            <TablePanel minWidth={860} phoneMinWidth={500}>
              <table className="data">
                <thead>
                  <tr>
                    <th>Listing</th>
                    <th className="r"><Explain term="asking">Asking</Explain></th>
                    <th className="r wide"><Explain term="estimate">Estimate</Explain></th>
                    <th className="r"><Explain term="against_estimate">Against estimate</Explain></th>
                    <th><Explain term="verdict">Verdict</Explain></th>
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
                          {l.bbl ? (
                            <Link href={`/units/${l.bbl}`} className="row-link font-medium">
                              {listingName(l)}
                            </Link>
                          ) : (
                            <span className="font-medium">{listingName(l)}</span>
                          )}
                          <span className="block text-[12.5px] text-slate">
                            {[l.neighborhood, specs(l), range].filter(Boolean).join(". ")}
                          </span>
                          {v.kind === "none" && (
                            <span className="block text-[12.5px] text-faint">
                              <Explain term={l.match === "none" ? "no_estimate_building" : "no_estimate"}>{v.short}</Explain>
                            </span>
                          )}
                        </td>
                        <td className="r whitespace-nowrap">
                          {usdShort(l.ask_price)}
                          {cut && <span className="block text-[12.5px] text-slate">Was {usdShort(l.first_price)}</span>}
                        </td>
                        <td className="r wide whitespace-nowrap">
                          {l.predicted_price != null ? `${l.method === "rough" ? "~" : ""}${usdShort(l.predicted_price)}` : "—"}
                        </td>
                        <td className="r whitespace-nowrap">{gapWords(v.gap)}</td>
                        <td className="whitespace-nowrap">
                          <VerdictLabel v={v} />
                        </td>
                        <td className="wide whitespace-nowrap text-slate">{formatDate(l.first_seen)}</td>
                        <td className="wide">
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
            Estimates marked ~ are rough: the building rarely sells, so the bar is higher. This compares price with
            value only; renovation, carrying and selling costs come into it with the deal math, next.
          </p>
        </>
      )}
    </div>
  );
}

function specs(l: ListingRow): string | null {
  const parts = [];
  if (l.beds != null) parts.push(l.beds === 0 ? "Studio" : `${l.beds} ${l.beds === 1 ? "bed" : "beds"}`);
  if (l.baths != null) parts.push(`${l.baths} ${l.baths === 1 ? "bath" : "baths"}`);
  if (l.sqft) parts.push(`${int(l.sqft)} sq ft`);
  return parts.length ? parts.join(", ") : null;
}
