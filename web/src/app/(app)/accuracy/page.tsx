import Link from "next/link";

import { closeFlag } from "@/app/(app)/flags/actions";
import { Empty, Facts, PageHeader, Section, TablePanel } from "@/components/ui";
import { one, query } from "@/lib/db";
import { SALE_REASONS, SIGNALS, UNIT_REASONS, leans, pct, titleCase, usdShort } from "@/lib/flags";
import { formatDate, formatWhen } from "@/lib/format";
import { firstName } from "@/lib/people";

type Metric = { n: number; median_error?: number; within_5?: number; within_10?: number; bias?: number };
type Summary = {
  resale: Metric;
  developer: Metric;
  coverage: { resale: number | null; developer: number | null };
  coverage_with_rough?: { resale: number | null; developer: number | null };
  rough?: Metric;
  signals?: Record<string, { n: number; median_gap: number; sold_10_below: number }>;
  rough_by_neighborhood?: Record<string, Metric>;
  by_neighborhood: Record<string, Metric>;
  by_era: Record<string, Metric>;
  by_confidence: Record<string, Metric>;
  by_comp_age: Record<string, Metric>;
  range?: { coverage: number; half_width: Record<string, number> };
  gate: number;
  lag_days: number;
  from: string;
};
type Flag = {
  id: string;
  kind: string;
  reason: string;
  bbl: string;
  value_usd: string | null;
  estimate_usd: string | null;
  note: string | null;
  created_by: string;
  created_at: Date;
  unit_label: string | null;
  address: string | null;
  sale_date: Date | null;
  sale_price: string | null;
  estimate_now: string | null;
};

const ERA: Record<string, string> = {
  prewar: "Prewar, before 1940",
  postwar: "Postwar, 1940 to 1999",
  new: "2000 and later",
  unknown: "Year unknown",
};
const CONF: Record<string, string> = { high: "High confidence", medium: "Medium confidence", low: "Low confidence" };

export default async function AccuracyPage() {
  const [run, multiple, flags] = await Promise.all([
    one<{ run_at: Date; model_version: string; summary: Summary; gate_pass: boolean | null }>(
      "select run_at, model_version, summary, gate_pass from accuracy_runs order by id desc limit 1",
    ),
    one<{ value: number }>("select value from settings where key = 'list_a_error_multiple'"),
    query<Flag>(
      `select f.id::text, f.subject_kind as kind, f.reason, f.asset_id as bbl, f.value_usd, f.estimate_usd, f.note,
              f.created_by, f.created_at,
              u.unit_label, b.address, s.sale_date, s.price as sale_price, p.predicted_price as estimate_now
       from flags f
       join units u on f.asset_kind = 'unit' and u.bbl = f.asset_id join buildings b on b.id = u.building_id
       left join sales s on f.subject_kind = 'sale' and s.id::text = f.subject_id
       left join predictions p on p.subject_kind = 'unit' and p.subject_id = f.asset_id and p.kind = 'live'
       where f.closed_at is null
       order by f.created_at desc`,
    ),
  ]);

  const flagSection = <FlagList flags={flags.rows} />;
  if (!run || !run.summary.resale) {
    return (
      <div>
        <PageHeader title="Accuracy" />
        <div className="mt-6">
          <Empty title="No accuracy test yet">It runs after the weekly city records refresh, on Sunday nights.</Empty>
        </div>
        {flagSection}
      </div>
    );
  }
  const s = run.summary;
  const miss = s.resale.median_error ?? 0;
  const times = Number(multiple?.value ?? 1.5);
  const bar = miss * times;
  const roughMiss = s.rough?.median_error ?? null;
  const inside = Math.round((s.range?.coverage ?? 0.8) * 10);
  const widths = s.range?.half_width;

  return (
    <div>
      <PageHeader
        title="Accuracy"
        lead={`How close the estimates come to real sale prices. We tested them on ${s.resale.n.toLocaleString("en-US")} resales since ${s.from.slice(0, 4)}, each estimated using only what was public ${Math.round(s.lag_days / 30)} months before it closed. The figures below are for estimates from a building's own recent sales; rough estimates are graded separately further down.`}
      />

      <section className="mt-7 rounded-md border border-mortar bg-panel px-5 py-6 sm:px-7">
        <div className="grid gap-6 md:grid-cols-[auto_1fr] md:items-end md:gap-10">
          <div>
            <p className="text-[13.5px] text-slate">Typical miss</p>
            <p className="mt-1 text-[48px] font-[640] leading-none tracking-[-0.03em]">{pct(miss)}</p>
          </div>
          <div className="max-w-[60ch]">
            <p className="text-[15.5px]">
              Half of the estimates landed within {pct(miss)} of the price the unit actually sold for.{" "}
              {run.gate_pass ? (
                <>That meets the target of {pct(s.gate, 0)}.</>
              ) : (
                <>The target is {pct(s.gate, 0)}, so we&apos;re not there yet.</>
              )}
            </p>
            {!run.gate_pass && (
              <p className="mt-1 text-[14px] text-slate">
                City records can&apos;t see condition, views or outdoor space. Reading those from listings is the next
                step and should close most of the gap.
              </p>
            )}
          </div>
        </div>
      </section>

      <Facts
        className="mt-4"
        items={[
          { label: "Within 10%", value: pct(s.resale.within_10, 0), note: `Within 5%: ${pct(s.resale.within_5, 0)}` },
          { label: "Leans", value: leans(s.resale.bias), note: "On a typical sale" },
          {
            label: "Has an estimate",
            value: pct(s.coverage.resale, 0),
            note: s.coverage_with_rough?.resale
              ? `${pct(s.coverage_with_rough.resale, 0)} with rough estimates`
              : "Of resales tested",
          },
          {
            label: "Likely range holds",
            value: `${inside} in 10`,
            note: widths ? `About ±${Math.round(widths.high * 100)}% at high confidence` : "Of past sales",
          },
        ]}
      />

      <Section title="What this means for deals">
        <p className="max-w-[68ch]">
          A listing has to be at least <strong className="font-[620]">{pct(bar)}</strong> below its estimate before it
          counts as cheap. That&apos;s {times} times the typical miss, so an estimating error alone can&apos;t put a
          unit on the list. Every point of accuracy gained lowers that bar and lets more real deals through.
        </p>
        {roughMiss != null && (
          <p className="mt-3 max-w-[68ch]">
            In buildings that rarely sell, the estimate is rough, so the bar is higher: at least{" "}
            <strong className="font-[620]">{pct(roughMiss * times)}</strong> below.
          </p>
        )}
      </Section>

      {flagSection}

      {s.rough && s.rough.n > 0 && (
        <Section
          title="Rough estimates, for buildings that rarely sell"
          note="When a building has had fewer than three sales in three years, its estimate comes from its own sales over ten years, pulled slightly toward the neighborhood's typical level. A building with no sales in ten years gets no estimate: we tested using similar buildings instead, and it was no better than guessing."
        >
          <Facts
            items={[
              { label: "Typical miss", value: pct(s.rough.median_error), note: `${s.rough.n.toLocaleString("en-US")} resales tested` },
              { label: "Within 10%", value: pct(s.rough.within_10, 0), note: `Within 5%: ${pct(s.rough.within_5, 0)}` },
              { label: "Leans", value: leans(s.rough.bias), note: "On a typical sale" },
              {
                label: "Likely range holds",
                value: `${inside} in 10`,
                note: widths?.rough ? `About ±${Math.round(widths.rough * 100)}%` : "Of past sales",
              },
            ]}
          />
        </Section>
      )}

      {s.signals && s.signals.all_resales && (
        <Section
          title="Signals, tested on past sales"
          note="Each signal as it stood four months before a resale closed, against how that resale compared with its estimate. A signal stays only if units carrying it sold below their estimates more often than units in general."
        >
          <TablePanel minWidth={560} phoneMinWidth={360}>
            <table className="data table-fixed">
              <colgroup>
                <col />
                <col className="w-[120px]" />
                <col className="w-[150px]" />
                <col className="w-[150px]" />
              </colgroup>
              <thead>
                <tr>
                  <th>&nbsp;</th>
                  <th className="r">Sales</th>
                  <th className="r">Sold below estimate by</th>
                  <th className="r">Sold 10%+ below</th>
                </tr>
              </thead>
              <tbody>
                {["all_resales", "common_charge_lien", "long_held"]
                  .filter((k) => s.signals?.[k])
                  .map((k) => {
                    const g = s.signals![k];
                    return (
                      <tr key={k}>
                        <td className="font-medium">{k === "all_resales" ? "All resales" : SIGNALS[k]?.label ?? k}</td>
                        <td className="r">{g.n.toLocaleString("en-US")}</td>
                        <td className="r">{g.median_gap >= 0 ? pct(g.median_gap) : `${pct(-g.median_gap)} above`}</td>
                        <td className="r">{pct(g.sold_10_below, 0)}</td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </TablePanel>
          <p className="mt-2 text-[12.5px] text-slate">
            Long-held is tested without the owner check (the city&apos;s records show today&apos;s owner, not the seller).
            Developer-held units can&apos;t be tested this way: their sales are developer sales by definition.
          </p>
        </Section>
      )}

      <Breakdown title="By neighborhood" rows={s.by_neighborhood} />
      {s.rough_by_neighborhood && Object.keys(s.rough_by_neighborhood).length > 0 && (
        <Breakdown title="Rough estimates by neighborhood" rows={s.rough_by_neighborhood} />
      )}
      <Breakdown title="By building age" rows={s.by_era} label={(k) => ERA[k] ?? k} />
      <Breakdown
        title="By confidence"
        rows={s.by_confidence}
        order={["high", "medium", "low"]}
        label={(k) => CONF[k] ?? k}
        note="High confidence means five or more similar recent sales in the building that agree closely."
      />
      <p className="mt-10 max-w-[72ch] text-[13px] text-slate">
        New units sold by the developer are tested separately, because developers price a whole building at once:
        typical miss {pct(s.developer.median_error)} over {s.developer.n.toLocaleString("en-US")} sales. Last tested{" "}
        {formatWhen(run.run_at)}, estimate method {run.model_version}.
      </p>
    </div>
  );
}

function FlagList({ flags }: { flags: Flag[] }) {
  return (
    <Section
      id="flags"
      title="Flags"
      note="Estimates and sales one of us thinks are off. Unit flags are notes to check. A sale flagged as not a market sale, or with wrong details, stops counting until the flag is removed."
    >
      {flags.length === 0 ? (
        <Empty title="No open flags">Flag an estimate from any unit page, or a sale from any building page.</Empty>
      ) : (
        <ul className="divide-y divide-wash rounded-md border border-mortar bg-panel">
          {flags.map((f) => (
            <li key={f.id} className="grid gap-3 px-4 py-4 sm:grid-cols-[1fr_auto] sm:items-start sm:px-5">
              <div className="min-w-0">
                <p>
                  <Link href={`/units/${f.bbl}`} className="font-medium hover:underline hover:underline-offset-2">
                    {titleCase(f.address)}, {f.unit_label ? `unit ${f.unit_label}` : "unit with no number"}
                  </Link>
                </p>
                <p className="mt-0.5">
                  {f.kind === "unit"
                    ? UNIT_REASONS[f.reason]
                    : `Sale of ${formatDate(f.sale_date)} for ${usdShort(f.sale_price)}: ${SALE_REASONS[f.reason]?.label.toLowerCase()}`}
                  {f.kind === "unit" && f.value_usd && (
                    <span className="text-slate">
                      . Thinks it&apos;s worth {usdShort(f.value_usd)}; estimate was {usdShort(f.estimate_usd)}
                      {f.estimate_now && f.estimate_now !== f.estimate_usd ? `, now ${usdShort(f.estimate_now)}` : ""}
                    </span>
                  )}
                </p>
                {f.note && <p className="mt-1 text-[14px] text-slate">&ldquo;{f.note}&rdquo;</p>}
                <p className="mt-1 text-[12.5px] text-faint">
                  {firstName(f.created_by)}, {formatWhen(f.created_at)}
                </p>
              </div>
              <form action={closeFlag}>
                <input type="hidden" name="id" value={f.id} />
                <input type="hidden" name="return" value="/accuracy#flags" />
                <button className="rounded-md border border-mortar px-3 py-1.5 text-[13px] hover:border-ink">
                  {f.kind === "unit" ? "Mark done" : "Remove flag"}
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function Breakdown({
  title,
  rows,
  order,
  note,
  label = (k) => k,
}: {
  title: string;
  rows: Record<string, Metric>;
  order?: string[];
  note?: string;
  label?: (k: string) => string;
}) {
  const keys = order ? order.filter((k) => rows[k]) : Object.keys(rows).sort((a, b) => rows[b].n - rows[a].n);
  return (
    <Section title={title} note={note}>
      <TablePanel minWidth={560} phoneMinWidth={360}>
        <table className="data table-fixed">
          <colgroup>
            <col />
            <col className="w-[120px]" />
            <col className="w-[120px]" />
            <col className="w-[120px] max-sm:w-0" />
            <col className="w-[120px]" />
          </colgroup>
          <thead>
            <tr>
              <th>&nbsp;</th>
              <th className="r">Sales tested</th>
              <th className="r">Typical miss</th>
              <th className="r wide">Within 10%</th>
              <th className="r">Leans</th>
            </tr>
          </thead>
          <tbody>
            {keys.map((k) => (
              <tr key={k}>
                <td className="font-medium">{label(k)}</td>
                <td className="r">{rows[k].n.toLocaleString("en-US")}</td>
                <td className="r">{pct(rows[k].median_error)}</td>
                <td className="r wide">{pct(rows[k].within_10, 0)}</td>
                <td className="r text-slate">{leans(rows[k].bias)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TablePanel>
    </Section>
  );
}
