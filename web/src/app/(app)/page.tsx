import { one, query } from "@/lib/db";
import { formatAgo, formatBytes, formatUsd } from "@/lib/format";

type Run = { job: string; status: string; finished_at: Date | null; started_at: Date; detail: Record<string, unknown> };

async function lastRun(job: string) {
  return one<Run>(
    "select job, status, started_at, finished_at, detail from job_runs where job = $1 order by started_at desc limit 1",
    [job],
  );
}

export default async function BriefPage() {
  const [docs, intake, backup, bar, accuracy] = await Promise.all([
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
    one<{ median_error: number | null; n: number | null; gate: number | null }>(
      `select (summary->'resale'->>'median_error')::float as median_error,
              (summary->'resale'->>'n')::int as n, (summary->>'gate')::float as gate
       from accuracy_runs order by id desc limit 1`,
    ),
  ]);
  const setting = (key: string) => Number(bar.rows.find((r) => r.key === key)?.value ?? 0);

  return (
    <div>
      <h1 className="text-[22px] font-medium tracking-[-0.02em]">Brief</h1>
      <p className="mt-1 text-quiet">
        Deals that clear {formatUsd(setting("bar_min_profit_usd"))} and {Math.round(setting("bar_min_profit_pct") * 100)}% net.
      </p>

      <div className="mt-8 rounded-xl border border-line bg-panel px-6 py-10 text-center">
        <p className="text-[15px]">Nothing has cleared the bar.</p>
        <p className="mt-1 text-quiet">
          Listings start arriving in Phase 2. Until then, the engine values units from city records.
        </p>
      </div>

      <h2 className="mt-12 mb-3 text-[13px] text-quiet">System</h2>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
        <Stat label="Documents archived" value={String(docs?.total ?? 0)} note={`${docs?.week ?? 0} in the last 7 days`} />
        <Stat
          label="Last intake"
          value={intake ? formatAgo(intake.finished_at ?? intake.started_at) : "never"}
          note={intake ? statusNote(intake) : "The worker hasn't run yet"}
          bad={intake?.status === "error"}
        />
        <Stat
          label="Last backup"
          value={backup ? formatAgo(backup.finished_at ?? backup.started_at) : "never"}
          note={
            backup
              ? backup.status === "ok"
                ? formatBytes(Number(backup.detail.bytes))
                : statusNote(backup)
              : "Runs nightly at 3:30 ET"
          }
          bad={backup?.status === "error"}
        />
        <a href="/accuracy" className="block transition hover:opacity-80">
          <Stat
            label="Valuation error"
            value={accuracy?.median_error != null ? `${(accuracy.median_error * 100).toFixed(1)}%` : "—"}
            note={
              accuracy?.median_error != null
                ? `${accuracy.n} resales · target ${Math.round((accuracy.gate ?? 0.07) * 100)}%`
                : "Runs after the city records load"
            }
          />
        </a>
      </div>
    </div>
  );
}

function statusNote(run: Run): string {
  if (run.status === "error") return String(run.detail.error ?? "Failed");
  if (run.status === "running") return "Running";
  if (run.job === "intake") return `${run.detail.new ?? 0} new, ${run.detail.duplicates ?? 0} duplicates`;
  return "OK";
}

function Stat({ label, value, note, bad }: { label: string; value: string; note: string; bad?: boolean }) {
  return (
    <div className="rounded-xl border border-line bg-panel px-5 py-4">
      <p className="text-[12px] text-quiet">{label}</p>
      <p className="num mt-1 text-[20px]">{value}</p>
      <p className={`mt-1 truncate text-[12px] ${bad ? "text-red-700" : "text-faint"}`}>{note}</p>
    </div>
  );
}
