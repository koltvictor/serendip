import Link from "next/link";

import { query } from "@/lib/db";
import { int, NEIGHBORHOODS, titleCase, usd } from "@/lib/flags";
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

export default async function BuildingsPage({ searchParams }: { searchParams: Promise<{ n?: string }> }) {
  const { n } = await searchParams;
  const nb = n && NEIGHBORHOODS.includes(n) ? n : null;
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
     group by b.id
     order by sales_3y desc, b.address`,
    [nb],
  );

  return (
    <div>
      <h1 className="text-[22px] font-medium tracking-[-0.02em]">Buildings</h1>
      <p className="mt-1 text-quiet">
        Condo buildings in scope, built from city sales and deed records. {rows.length} buildings.
      </p>
      <div className="mt-6 flex flex-wrap gap-2 text-[13px]">
        <Pill href="/buildings" active={!nb} label="All" />
        {NEIGHBORHOODS.map((name) => (
          <Pill key={name} href={`/buildings?n=${encodeURIComponent(name)}`} active={nb === name} label={name} />
        ))}
      </div>
      <div className="mt-6 overflow-hidden rounded-xl border border-line bg-panel">
        <table className="w-full table-fixed text-left">
          <thead className="border-b border-line text-[12px] text-quiet">
            <tr>
              <th className="px-5 py-3 font-normal">Building</th>
              <th className="w-[200px] px-5 py-3 font-normal">Neighborhood</th>
              <th className="w-[80px] px-5 py-3 text-right font-normal">Built</th>
              <th className="w-[80px] px-5 py-3 text-right font-normal">Units</th>
              <th className="w-[110px] px-5 py-3 text-right font-normal">Sales, 3 yrs</th>
              <th className="w-[130px] px-5 py-3 text-right font-normal">Resale $/sf, 2 yrs</th>
              <th className="w-[140px] px-5 py-3 text-right font-normal">Last sale</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-line last:border-0 hover:bg-paper">
                <td className="truncate px-5 py-3">
                  <Link href={`/buildings/${r.id}`} className="hover:underline hover:underline-offset-4">
                    {titleCase(r.address)}
                  </Link>
                </td>
                <td className="truncate px-5 py-3 text-quiet">{r.neighborhood}</td>
                <td className="num px-5 py-3 text-right text-quiet">{r.year_built ?? "—"}</td>
                <td className="num px-5 py-3 text-right">{r.residential_units}</td>
                <td className="num px-5 py-3 text-right">{r.sales_3y}</td>
                <td className="num px-5 py-3 text-right">{r.median_psf ? usd(r.median_psf) : "—"}</td>
                <td className="num whitespace-nowrap px-5 py-3 text-right text-quiet">
                  {formatDate(r.last_sale)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-[12px] text-faint">
        {int(rows.reduce((a, r) => a + r.valued, 0))} units have a value estimate today.
      </p>
    </div>
  );
}

function Pill({ href, active, label }: { href: string; active: boolean; label: string }) {
  return (
    <Link
      href={href}
      className={`rounded-md border px-2.5 py-1 transition ${active ? "border-ink text-ink" : "border-line text-quiet hover:text-ink"}`}
    >
      {label}
    </Link>
  );
}

