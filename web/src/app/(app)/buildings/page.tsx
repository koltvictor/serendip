import Link from "next/link";

import { Empty, PageHeader, TablePanel } from "@/components/ui";
import { query } from "@/lib/db";
import { NEIGHBORHOODS, int, titleCase, usd } from "@/lib/flags";
import { formatDate } from "@/lib/format";

type Row = {
  id: string;
  address: string | null;
  neighborhood: string;
  year_built: number | null;
  residential_units: number;
  sales_3y: number;
  median_psf: number | null;
  last_sale: Date | null;
  valued: number;
};

const FIRST = 100;

export default async function BuildingsPage({
  searchParams,
}: {
  searchParams: Promise<{ n?: string; q?: string; all?: string }>;
}) {
  const { n, q, all } = await searchParams;
  const nb = n && NEIGHBORHOODS.includes(n) ? n : null;
  const search = (q ?? "").trim().slice(0, 80);
  const { rows } = await query<Row>(
    `select b.id::text, b.address, b.neighborhood, b.year_built, b.residential_units,
            count(s.id) filter (where not s.excluded and s.sale_date > current_date - interval '3 years')::int as sales_3y,
            percentile_cont(0.5) within group (order by s.price / u.sqft)
              filter (where not s.excluded and u.sqft > 0 and s.sale_date > current_date - interval '2 years'
                      and not ('developer' = any(s.flags) or 'no_deed' = any(s.flags))) as median_psf,
            max(s.sale_date) filter (where not s.excluded) as last_sale,
            (select count(*)::int from predictions p join units pu on pu.bbl = p.bbl
              where p.kind = 'live' and pu.building_id = b.id) as valued
     from buildings b
     join units u on u.building_id = b.id
     left join sales s on s.bbl = u.bbl
     where ($1::text is null or b.neighborhood = $1)
       and ($2::text = '' or regexp_replace(regexp_replace(regexp_replace(regexp_replace(upper(coalesce(b.address, '')),
             '(\\d+)(ST|ND|RD|TH)\\y', '\\1', 'g'), '\\ySTREET\\y', 'ST', 'g'), '\\yAVENUE\\y', 'AVE', 'g'), '[^A-Z0-9]', '', 'g')
           like '%' || $2 || '%')
     group by b.id
     order by sales_3y desc, b.address`,
    [nb, addressKey(search)],
  );
  const shown = all || search ? rows : rows.slice(0, FIRST);
  const link = (name: string | null, everything = false) => {
    const p = new URLSearchParams();
    if (name) p.set("n", name);
    if (search) p.set("q", search);
    if (everything) p.set("all", "1");
    const s = p.toString();
    return s ? `/buildings?${s}` : "/buildings";
  };

  return (
    <div>
      <PageHeader
        title="Buildings"
        lead="Every condo building in the five neighborhoods, with what its apartments have sold for. Open one to see each unit's estimate."
      />

      <div className="mt-6 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-1.5 text-[13.5px]">
          <Pill href={link(null)} active={!nb} label="All" />
          {NEIGHBORHOODS.map((name) => (
            <Pill key={name} href={link(name)} active={nb === name} label={name} />
          ))}
        </div>
        <form action="/buildings" className="flex gap-2">
          {nb && <input type="hidden" name="n" value={nb} />}
          <label className="sr-only" htmlFor="q">
            Find a building by address
          </label>
          <input
            id="q"
            name="q"
            defaultValue={search}
            placeholder="Address, e.g. 140 West"
            className="w-full rounded-md border border-mortar bg-panel px-3 py-2 text-[14px] lg:w-[240px]"
          />
          <button className="rounded-md border border-mortar bg-panel px-3.5 py-2 text-[14px] font-medium hover:border-ink">
            Find
          </button>
        </form>
      </div>

      <p className="mt-5 text-[13.5px] text-slate">
        {int(rows.length)} buildings{nb ? ` in ${nb}` : ""}
        {search ? ` matching “${search}”` : ""}, with {int(rows.reduce((a, r) => a + r.valued, 0))} units that have an
        estimate today. Busiest first.
      </p>

      {rows.length === 0 ? (
        <div className="mt-3">
          <Empty title="No buildings match">
            Try part of the street name only, like &ldquo;Greenwich&rdquo;, or clear the neighborhood filter.
          </Empty>
        </div>
      ) : (
        <div className="mt-3">
          <TablePanel minWidth={680} phoneMinWidth={340}>
            <table className="data">
              <thead>
                <tr>
                  <th>Building</th>
                  <th className="wide">Neighborhood</th>
                  <th className="r wide">Built</th>
                  <th className="r wide">Units</th>
                  <th className="r">Sales, last 3 years</th>
                  <th className="r">Typical $/sq ft</th>
                  <th className="r wide">Last sale</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id} className="hover:bg-ground/60">
                    <td>
                      <Link href={`/buildings/${r.id}`} className="row-link font-medium">
                        {titleCase(r.address)}
                      </Link>
                    </td>
                    <td className="wide text-slate">{r.neighborhood}</td>
                    <td className="r wide text-slate">{r.year_built ?? "—"}</td>
                    <td className="r wide">{int(r.residential_units)}</td>
                    <td className="r">{r.sales_3y}</td>
                    <td className="r">{r.median_psf ? usd(r.median_psf) : "—"}</td>
                    <td className="r wide whitespace-nowrap text-slate">{formatDate(r.last_sale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TablePanel>
          {shown.length < rows.length && (
            <p className="mt-3">
              <Link href={link(nb, true)} className="text-[14px] font-medium text-patina hover:underline hover:underline-offset-2">
                Show all {int(rows.length)} buildings
              </Link>
            </p>
          )}
          <p className="mt-2 text-[12.5px] text-slate">
            Typical $/sq ft is the middle resale price per square foot over the last two years. Developer sales are left
            out of it.
          </p>
        </div>
      )}
    </div>
  );
}

/** "140 West Street", "140 west st" and "140West" all become "140WESTST", matching the DOF address the same way. */
function addressKey(s: string): string {
  return s
    .toUpperCase()
    .replace(/\b(\d+)(ST|ND|RD|TH)\b/g, "$1")
    .replace(/\bSTREET\b/g, "ST")
    .replace(/\bAVENUE\b/g, "AVE")
    .replace(/[^A-Z0-9]/g, "");
}

function Pill({ href, active, label }: { href: string; active: boolean; label: string }) {
  return (
    <Link
      href={href}
      aria-current={active ? "true" : undefined}
      className={`rounded-md border px-2.5 py-1.5 ${
        active ? "border-ink bg-ink text-ground" : "border-mortar bg-panel text-slate hover:text-ink"
      }`}
    >
      {label}
    </Link>
  );
}
