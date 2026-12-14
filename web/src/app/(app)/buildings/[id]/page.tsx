import Link from "next/link";
import { notFound } from "next/navigation";

import { one, query } from "@/lib/db";
import { FLAG_LABELS, int, titleCase, usd } from "@/lib/flags";
import { formatDate } from "@/lib/format";

type Building = {
  id: string;
  address: string | null;
  neighborhood: string;
  year_built: number | null;
  stories: number | null;
  residential_units: number;
  legal_use_note: string | null;
};
type Sale = {
  id: string;
  sale_date: Date;
  unit_label: string | null;
  floor: number | null;
  sqft: number | null;
  price: string;
  flags: string[];
  excluded: boolean;
};
type Estimate = {
  unit_label: string | null;
  sqft: number | null;
  predicted_price: string;
  predicted_psf: string;
  low_price: string;
  high_price: string;
  confidence: string;
  n_comps: number;
};

export default async function BuildingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) notFound();
  const b = await one<Building>(
    "select id::text, address, neighborhood, year_built, stories, residential_units, legal_use_note from buildings where id = $1",
    [id],
  );
  if (!b) notFound();
  const [sales, estimates, stats] = await Promise.all([
    query<Sale>(
      `select s.id::text, s.sale_date, u.unit_label, u.floor, u.sqft::float as sqft, s.price, s.flags, s.excluded
       from sales s join units u on u.bbl = s.bbl
       where u.building_id = $1 and s.sale_date > current_date - interval '10 years'
       order by s.sale_date desc`,
      [id],
    ),
    query<Estimate>(
      `select u.unit_label, u.sqft::float as sqft, p.predicted_price, p.predicted_psf, p.low_price, p.high_price,
              p.confidence, p.n_comps
       from predictions p join units u on u.bbl = p.bbl
       where p.kind = 'live' and u.building_id = $1
       order by u.floor nulls last, u.unit_label`,
      [id],
    ),
    one<{ median_psf: number | null; sales_3y: number }>(
      `select percentile_cont(0.5) within group (order by s.price / u.sqft)
                filter (where not s.excluded and u.sqft > 0 and s.sale_date > current_date - interval '2 years'
                        and not ('developer' = any(s.flags) or 'no_deed' = any(s.flags))) as median_psf,
              count(*) filter (where not s.excluded and s.sale_date > current_date - interval '3 years')::int as sales_3y
       from sales s join units u on u.bbl = s.bbl where u.building_id = $1`,
      [id],
    ),
  ]);

  return (
    <div>
      <Link href="/buildings" className="text-quiet transition hover:text-ink">
        ← Buildings
      </Link>
      <h1 className="mt-4 text-[22px] font-medium tracking-[-0.02em]">{titleCase(b.address)}</h1>
      <p className="mt-1 text-quiet">
        {b.neighborhood} · {b.year_built ? `built ${b.year_built}` : "year unknown"}
        {b.stories ? ` · ${Math.round(Number(b.stories))} floors` : ""} · {b.residential_units} residential units
      </p>
      {b.legal_use_note && <p className="mt-2 text-[13px] text-red-700">{b.legal_use_note}</p>}

      <div className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Stat label="Resale $/sf, last 2 years" value={stats?.median_psf ? usd(stats.median_psf) : "—"} />
        <Stat label="Usable sales, last 3 years" value={String(stats?.sales_3y ?? 0)} />
        <Stat label="Units valued today" value={`${estimates.rows.length} of ${b.residential_units}`} />
      </div>

      <h2 className="mt-12 mb-3 text-[13px] text-quiet">Sales, last 10 years</h2>
      <div className="overflow-hidden rounded-xl border border-line bg-panel">
        <table className="w-full table-fixed text-left">
          <thead className="border-b border-line text-[12px] text-quiet">
            <tr>
              <th className="w-[130px] px-5 py-3 font-normal">Closed</th>
              <th className="w-[90px] px-5 py-3 font-normal">Unit</th>
              <th className="w-[90px] px-5 py-3 text-right font-normal">Sq ft</th>
              <th className="w-[140px] px-5 py-3 text-right font-normal">Price</th>
              <th className="w-[100px] px-5 py-3 text-right font-normal">$/sf</th>
              <th className="px-5 py-3 font-normal">Notes</th>
            </tr>
          </thead>
          <tbody>
            {sales.rows.map((s) => (
              <tr key={s.id} className={`border-b border-line last:border-0 ${s.excluded ? "text-faint" : ""}`}>
                <td className="num whitespace-nowrap px-5 py-2.5">{formatDate(s.sale_date)}</td>
                <td className="truncate px-5 py-2.5">{s.unit_label ?? "—"}</td>
                <td className="num px-5 py-2.5 text-right">{int(s.sqft)}</td>
                <td className="num px-5 py-2.5 text-right">{usd(s.price)}</td>
                <td className="num px-5 py-2.5 text-right">{s.sqft ? usd(Number(s.price) / s.sqft) : "—"}</td>
                <td className="truncate px-5 py-2.5 text-[12.5px]">
                  {s.excluded && <span>Excluded: </span>}
                  {s.flags.map((f) => FLAG_LABELS[f] ?? f).join(" · ")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2 className="mt-12 mb-1 text-[13px] text-quiet">Estimated values today</h2>
      <p className="mb-3 text-[12px] text-faint">
        From same-building sales only. Condition isn't in city records, so a renovated unit can be worth more than this.
      </p>
      {estimates.rows.length === 0 ? (
        <p className="rounded-xl border border-line bg-panel px-5 py-6 text-quiet">
          Not enough recent sales in this building to value its units.
        </p>
      ) : (
        <div className="overflow-hidden rounded-xl border border-line bg-panel">
          <table className="w-full table-fixed text-left">
            <thead className="border-b border-line text-[12px] text-quiet">
              <tr>
                <th className="w-[90px] px-5 py-3 font-normal">Unit</th>
                <th className="w-[90px] px-5 py-3 text-right font-normal">Sq ft</th>
                <th className="w-[140px] px-5 py-3 text-right font-normal">Estimate</th>
                <th className="w-[100px] px-5 py-3 text-right font-normal">$/sf</th>
                <th className="px-5 py-3 text-right font-normal">Range</th>
                <th className="w-[160px] px-5 py-3 font-normal">Confidence</th>
              </tr>
            </thead>
            <tbody>
              {estimates.rows.map((e, i) => (
                <tr key={i} className="border-b border-line last:border-0">
                  <td className="truncate px-5 py-2.5">{e.unit_label ?? "—"}</td>
                  <td className="num px-5 py-2.5 text-right">{int(e.sqft)}</td>
                  <td className="num px-5 py-2.5 text-right">{usd(e.predicted_price)}</td>
                  <td className="num px-5 py-2.5 text-right">{usd(e.predicted_psf)}</td>
                  <td className="num px-5 py-2.5 text-right text-quiet">
                    {usd(e.low_price)} – {usd(e.high_price)}
                  </td>
                  <td className="px-5 py-2.5 text-[12.5px]">
                    {e.confidence} · {e.n_comps} sales
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-line bg-panel px-5 py-4">
      <p className="text-[12px] text-quiet">{label}</p>
      <p className="num mt-1 text-[20px]">{value}</p>
    </div>
  );
}
