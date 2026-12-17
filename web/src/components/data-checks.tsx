import Link from "next/link";

import { Section } from "@/components/ui";
import { query } from "@/lib/db";
import { titleCase, unitName, usdShort } from "@/lib/flags";
import { formatDate } from "@/lib/format";
import { CHECK_GAP } from "@/lib/listings";

type Issue = {
  kind: string;
  subject_kind: string;
  subject_id: string;
  building_id: string | null;
  detail: Record<string, string | number | null>;
  address: string | null;
  unit_label: string | null;
};

const KINDS: Record<string, { title: string; why: string }> = {
  deed_without_sale: {
    title: "Sold on a deed, missing from the city's sales",
    why: "A deed with a price in ACRIS and no matching sale in the city's sales file. Mostly developer sales the city filed under the building's billing lot. Tested as comparable sales they made estimates worse, so they're left out; a deed from the last few weeks, before the city's file catches up, is used.",
  },
  price_disagrees: {
    title: "City price and deed price disagree",
    why: "The city's sale price is more than 5% away from the price on the deed. One of them is wrong.",
  },
  quick_resale: {
    title: "Resold within 18 months at a very different price",
    why: "25% or more apart. Usually renovated in between, sometimes a bad record. Marking the sale's condition helps the estimates later.",
  },
  size_missing: {
    title: "No usable size on record",
    why: "Units with sales or a listing and no square footage, or under 300 sq ft, which is usually a storage room or maid's room record rather than the apartment.",
  },
  building_spread: {
    title: "Sales in one building far apart",
    why: "Counted sales in five years more than twice apart per sq ft: penthouses, outdoor space, very different condition, or a bad record. Estimates here deserve a closer look.",
  },
  listing_far_off: {
    title: `Asking more than ${Math.round(CHECK_GAP * 100)}% from the estimate`,
    why: "The asking price and the estimate can't both be right. These get \"Check the data\" instead of a verdict and never reach the Brief.",
  },
  listing_size: {
    title: "Listing size differs from the city's",
    why: "More than 15% apart. Estimates use the city's figure; if the listing is right, the estimate is off by about the same share.",
  },
  unread_alert: {
    title: "Alerts the reader couldn't read",
    why: "They look like listing alerts but no listing came out of them. Each one needs a fix to the reader, then it is read again automatically.",
  },
};
const ORDER = Object.keys(KINDS);
const SHOW = 25;

const money = (n: unknown) => usdShort(Number(n));
const monthYear = (d: unknown) => (d ? formatDate(String(d)) : "");

function describe(i: Issue): string {
  const d = i.detail;
  switch (i.kind) {
    case "deed_without_sale":
      return `Deed for ${money(d.amount)} on ${monthYear(d.date)}`;
    case "price_disagrees":
      return `${monthYear(d.date)}: city says ${money(d.city_price)}, deed says ${money(d.deed_amount)}`;
    case "quick_resale":
      return `${money(d.first_price)} on ${monthYear(d.first_date)}, then ${money(d.second_price)} on ${monthYear(d.second_date)} (${Number(d.change) > 0 ? "+" : ""}${Math.round(Number(d.change) * 100)}%)`;
    case "size_missing":
      return d.sqft ? `${Number(d.sqft).toLocaleString("en-US")} sq ft on record` : "No size on record";
    case "building_spread":
      return `$${Number(d.low_psf).toLocaleString("en-US")} to $${Number(d.high_psf).toLocaleString("en-US")} per sq ft over ${d.n} sales`;
    case "listing_far_off":
      return `Asking ${money(d.ask)}, estimate ${money(d.estimate)}`;
    case "listing_size":
      return `Listing says ${Number(d.listing_sqft).toLocaleString("en-US")} sq ft, city says ${Number(d.city_sqft).toLocaleString("en-US")}`;
    case "unread_alert":
      return `${d.subject ?? "No subject"}, ${monthYear(d.date)}`;
    default:
      return "";
  }
}

function href(i: Issue): string {
  if (i.kind === "unread_alert") return `/inbox/${i.subject_id}`;
  return i.subject_kind === "building" ? `/buildings/${i.subject_id}` : `/units/${i.subject_id}`;
}

function name(i: Issue): string {
  if (i.kind === "unread_alert") return String(i.detail.sender ?? "Email");
  const building = titleCase(i.address);
  return i.subject_kind === "building" ? building : `${building}, ${unitName(i.unit_label)}`;
}

/**
 * Every place one source disagrees with another: record-level ones from the weekly cross-check, plus
 * the listing ones worked out now, since listings change every few minutes.
 */
export async function DataChecks() {
  const [records, listings, unread] = await Promise.all([
    query<Issue>(
      `select i.kind, i.subject_kind, i.subject_id, i.building_id::text, i.detail, b.address, u.unit_label
       from data_issues i
       left join buildings b on b.id = i.building_id
       left join units u on i.subject_kind = 'unit' and u.bbl = i.subject_id
       order by i.kind, (i.detail->>'date') desc nulls last, b.address`,
    ),
    query<Issue>(
      `select k.kind, 'unit' as subject_kind, l.bbl as subject_id, l.building_id::text, k.detail, b.address, u.unit_label
       from listings l
       join units u on u.bbl = l.bbl join buildings b on b.id = u.building_id
       left join predictions p on p.kind = 'live' and p.subject_kind = 'unit' and p.subject_id = l.bbl
       cross join lateral (values
         ('listing_far_off', jsonb_build_object('ask', l.ask_price, 'estimate', p.predicted_price),
          p.predicted_price > 0 and l.ask_price > 0 and abs(l.ask_price / p.predicted_price - 1) > $1),
         ('listing_size', jsonb_build_object('listing_sqft', l.sqft, 'city_sqft', u.sqft),
          l.sqft > 0 and u.sqft > 0 and abs(l.sqft / u.sqft - 1) > 0.15)
       ) as k(kind, detail, hit)
       where l.status in ('active', 'in_contract') and k.hit
       order by l.first_seen desc`,
      [CHECK_GAP],
    ),
    query<Issue>(
      `select 'unread_alert' as kind, 'document' as subject_kind, d.id::text as subject_id, null as building_id,
              jsonb_build_object('subject', d.subject, 'sender', d.sender, 'date', d.received_at) as detail,
              null as address, null as unit_label
       from documents d
       where d.parse_status = 'failed' and d.meta #>> '{reader,why}' = 'unreadable' and d.received_at > now() - interval '60 days'
       order by d.received_at desc`,
    ),
  ]);
  const all = [...records.rows, ...listings.rows, ...unread.rows];
  const byKind = new Map<string, Issue[]>();
  for (const i of all) byKind.set(i.kind, [...(byKind.get(i.kind) ?? []), i]);

  return (
    <Section
      id="data-checks"
      title="Data checks"
      note="Where one source disagrees with another: the city's sales against its deeds, sizes against listings, prices against estimates. Rebuilt after every weekly refresh; the listing checks are live. A fix stays only if the accuracy test holds or improves."
    >
      <ul className="divide-y divide-wash rounded-md border border-mortar bg-panel">
        {ORDER.map((kind) => {
          const items = byKind.get(kind) ?? [];
          return (
            <li key={kind} className="px-5 py-4">
              <details>
                <summary className="flex cursor-pointer flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <span className="font-medium">{KINDS[kind].title}</span>
                  <span className={items.length ? "font-[620] tabular-nums" : "tabular-nums text-slate"}>{items.length.toLocaleString("en-US")}</span>
                </summary>
                <p className="mt-1.5 max-w-[72ch] text-[13.5px] text-slate">{KINDS[kind].why}</p>
                {items.length > 0 && (
                  <ul className="mt-3 space-y-1.5 text-[14px]">
                    {items.slice(0, SHOW).map((i, n) => (
                      <li key={`${i.subject_id}-${n}`}>
                        <Link href={href(i)} className="font-medium hover:underline hover:underline-offset-2">
                          {name(i)}
                        </Link>
                        <span className="text-slate">: {describe(i)}</span>
                      </li>
                    ))}
                    {items.length > SHOW && <li className="text-slate">And {items.length - SHOW} more.</li>}
                  </ul>
                )}
              </details>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
