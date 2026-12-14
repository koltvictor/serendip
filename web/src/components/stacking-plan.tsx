import Link from "next/link";
import { Explain } from "@/components/explain";

import { int, usd, usdShort } from "@/lib/flags";

export type PlanUnit = {
  bbl: string;
  unit_label: string | null;
  floor: number | null;
  line: string | null;
  sqft: number | null;
  predicted_price: string | null;
  predicted_psf: string | null;
  method?: string | null;
  open_flags: number;
};

/** Floors by lines, the way agents read a building. Null when the unit numbers don't parse cleanly enough. */
export function planShape(units: PlanUnit[]) {
  const placed = units.filter((u) => u.floor != null && u.line);
  const lines = [...new Set(placed.map((u) => u.line as string))].sort((a, b) =>
    a.localeCompare(b, "en", { numeric: true }),
  );
  const floors = [...new Set(placed.map((u) => u.floor as number))].sort((a, b) => b - a);
  const ok = units.length > 0 && placed.length / units.length >= 0.8 && lines.length >= 2 && lines.length <= 24 && floors.length >= 3;
  return ok ? { placed, lines, floors, unplaced: units.filter((u) => !(u.floor != null && u.line)) } : null;
}

export function StackingPlan({ units }: { units: PlanUnit[] }) {
  const shape = planShape(units);
  if (!shape) return null;
  const { placed, lines, floors, unplaced } = shape;
  const at = new Map(placed.map((u) => [`${u.floor}|${u.line}`, u]));
  const psfs = placed.map((u) => Number(u.predicted_psf)).filter((v) => v > 0).sort((a, b) => a - b);
  const median = psfs.length ? psfs[Math.floor(psfs.length / 2)] : 0;
  // Five steps of shade around the building's typical $/sq ft; the number in each cell carries the meaning.
  const shade = (psf: number) => {
    const r = psf / median - 1;
    const step = r < -0.1 ? 0 : r < -0.03 ? 1 : r <= 0.03 ? 2 : r <= 0.1 ? 3 : 4;
    return [0.03, 0.08, 0.14, 0.22, 0.32][step];
  };

  return (
    <div>
      <div className="relative overflow-x-auto rounded-md border border-mortar bg-panel p-3 sm:p-4">
        <table className="border-separate border-spacing-1 text-[13px]">
          <caption className="sr-only">Estimated $ per square foot for each unit, by floor and line</caption>
          <thead>
            <tr>
              <th scope="col" className="sticky left-0 z-10 bg-panel px-2 text-left font-medium text-slate">
                Floor
              </th>
              {lines.map((l) => (
                <th key={l} scope="col" className="min-w-[78px] px-1 pb-1 text-center font-medium text-slate">
                  {l}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {floors.map((f) => (
              <tr key={f}>
                <th scope="row" className="sticky left-0 z-10 bg-panel px-2 text-left font-medium text-slate">
                  {f}
                </th>
                {lines.map((l) => {
                  const u = at.get(`${f}|${l}`);
                  if (!u) return <td key={l} aria-hidden className="h-[46px]" />;
                  const psf = Number(u.predicted_psf);
                  const flagged = u.open_flags > 0;
                  return (
                    <td key={l} className="p-0">
                      <Link
                        href={`/units/${u.bbl}`}
                        title={`${u.unit_label ?? "Unit"}: ${u.predicted_price ? `${usdShort(u.predicted_price)}, ` : "no estimate, "}${int(u.sqft)} sq ft${flagged ? ", flagged" : ""}`}
                        className={`block h-[46px] rounded-[4px] px-2 py-1 leading-tight hover:outline hover:outline-1 hover:outline-ink ${
                          flagged ? "border border-dashed border-ink" : ""
                        }`}
                        style={{ background: psf > 0 ? `rgba(46,106,92,${shade(psf)})` : "transparent" }}
                      >
                        <span className="block text-[11.5px] text-slate">{u.unit_label}</span>
                        <span className={`block font-[560] ${psf > 0 ? "" : "text-faint"}`}>
                          {psf > 0 ? `${u.method === "rough" ? "~" : ""}${usd(psf)}` : "—"}
                        </span>
                      </Link>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[12.5px] text-slate">
        <Explain term="grid">How to read this</Explain>: each cell is a unit&apos;s estimated $ per sq ft. Darker means pricier than the building&apos;s typical{" "}
        {median ? usd(median) : ""}. A ~ marks a rough estimate. A dashed outline means someone flagged it.
        {unplaced.length > 0 && ` ${unplaced.length} units with unusual numbers are in the list below.`}
      </p>
    </div>
  );
}
