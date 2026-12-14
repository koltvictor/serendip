import { one } from "@/lib/db";
import { formatWhen } from "@/lib/format";
import { pct } from "@/lib/flags";

type Metric = { n: number; median_error?: number; within_5?: number; within_10?: number; bias?: number };
type Summary = {
  resale: Metric;
  developer: Metric;
  coverage: { resale: number | null; developer: number | null };
  by_neighborhood: Record<string, Metric>;
  by_era: Record<string, Metric>;
  by_confidence: Record<string, Metric>;
  by_comp_age: Record<string, Metric>;
  gate: number;
  lag_days: number;
  from: string;
};

const ERA: Record<string, string> = { prewar: "Prewar (before 1940)", postwar: "Postwar (1940–1999)", new: "2000 and later", unknown: "Unknown" };
const ORDER: Record<string, string[]> = {
  confidence: ["high", "medium", "low"],
  comp_age: ["under 1 year", "1 to 2 years", "over 2 years"],
};

export default async function AccuracyPage() {
  const run = await one<{ run_at: Date; model_version: string; summary: Summary; gate_pass: boolean | null }>(
    "select run_at, model_version, summary, gate_pass from accuracy_runs order by id desc limit 1",
  );
  if (!run || !run.summary.resale) {
    return (
      <div>
        <h1 className="text-[22px] font-medium tracking-[-0.02em]">Accuracy</h1>
        <p className="mt-6 rounded-xl border border-line bg-panel px-6 py-10 text-center text-quiet">
          No backtest yet. It runs after the weekly city-records refresh.
        </p>
      </div>
    );
  }
  const s = run.summary;
  return (
    <div>
      <h1 className="text-[22px] font-medium tracking-[-0.02em]">Accuracy</h1>
      <p className="mt-1 text-quiet">
        Every resale since {s.from.slice(0, 4)} was predicted using only what was public {s.lag_days} days before it
        closed, then checked against the recorded price.
      </p>

      <div className="mt-8 rounded-xl border border-line bg-panel px-6 py-5">
        <p className="text-[15px]">
          {run.gate_pass ? "Gate met" : "Gate not met"}: median error {pct(s.resale.median_error)} against a target of{" "}
          {pct(s.gate, 0)}.
        </p>
        {!run.gate_pass && (
          <p className="mt-1 text-quiet">
            City records have no information on condition, outdoor space or exposure. Listing data adds those in Phase 2.
          </p>
        )}
      </div>

      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Median error" value={pct(s.resale.median_error)} note={`${s.resale.n} resales`} />
        <Stat label="Within 10%" value={pct(s.resale.within_10, 0)} note={`within 5%: ${pct(s.resale.within_5, 0)}`} />
        <Stat label="Bias" value={pct(s.resale.bias)} note="negative = estimates run low" />
        <Stat label="Coverage" value={pct(s.coverage.resale, 0)} note="resales with enough comparables" />
      </div>

      <Table title="By neighborhood" rows={s.by_neighborhood} />
      <Table title="By building age" rows={s.by_era} label={(k) => ERA[k] ?? k} />
      <Table title="By confidence" rows={s.by_confidence} order={ORDER.confidence} label={(k) => k[0].toUpperCase() + k.slice(1)} />
      <Table title="By age of the comparables" rows={s.by_comp_age} order={ORDER.comp_age} label={(k) => k[0].toUpperCase() + k.slice(1)} />

      <p className="mt-8 text-[12px] text-faint">
        Developer sales, measured separately: median error {pct(s.developer.median_error)} over {s.developer.n} sales.
        Model {run.model_version}, run {formatWhen(run.run_at)}.
      </p>
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-xl border border-line bg-panel px-5 py-4">
      <p className="text-[12px] text-quiet">{label}</p>
      <p className="num mt-1 text-[20px]">{value}</p>
      <p className="mt-1 text-[12px] text-faint">{note}</p>
    </div>
  );
}

function Table({
  title,
  rows,
  order,
  label = (k) => k,
}: {
  title: string;
  rows: Record<string, Metric>;
  order?: string[];
  label?: (k: string) => string;
}) {
  const keys = order ? order.filter((k) => rows[k]) : Object.keys(rows);
  return (
    <>
      <h2 className="mt-10 mb-3 text-[13px] text-quiet">{title}</h2>
      <div className="overflow-hidden rounded-xl border border-line bg-panel">
        <table className="w-full text-left">
          <thead className="border-b border-line text-[12px] text-quiet">
            <tr>
              <th className="px-5 py-3 font-normal">Segment</th>
              <th className="px-5 py-3 text-right font-normal">Resales</th>
              <th className="px-5 py-3 text-right font-normal">Median error</th>
              <th className="px-5 py-3 text-right font-normal">Within 10%</th>
              <th className="px-5 py-3 text-right font-normal">Bias</th>
            </tr>
          </thead>
          <tbody>
            {keys.map((k) => (
              <tr key={k} className="border-b border-line last:border-0">
                <td className="px-5 py-2.5">{label(k)}</td>
                <td className="num px-5 py-2.5 text-right">{rows[k].n}</td>
                <td className="num px-5 py-2.5 text-right">{pct(rows[k].median_error)}</td>
                <td className="num px-5 py-2.5 text-right">{pct(rows[k].within_10, 0)}</td>
                <td className="num px-5 py-2.5 text-right">{pct(rows[k].bias)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
