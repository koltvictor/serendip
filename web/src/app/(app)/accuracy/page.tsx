import Link from "next/link";
import { Explain } from "@/components/explain";

import { closeFlag } from "@/app/(app)/flags/actions";
import { DataChecks } from "@/components/data-checks";
import { Empty, Facts, PageHeader, Section, TablePanel } from "@/components/ui";
import { one, query } from "@/lib/db";
import { SALE_REASONS, SIGNALS, UNIT_REASONS, leans, pct, titleCase, usdShort } from "@/lib/flags";
import { formatDate, formatWhen } from "@/lib/format";
import { type KindFigures, KIND_LABELS, TRAIT_LABELS } from "@/lib/listings";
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
  kinds?: Record<string, KindFigures>;
  alarm_rate?: number;
  tuning?: Metric;
  exam?: Metric;
  exam_rough?: Metric;
  exam_from?: string;
  calibration_check?: { overall: { n: number; inside?: number; false_cheap?: number } };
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
  const [run, refresh, flags] = await Promise.all([
    one<{ run_at: Date; model_version: string; summary: Summary; gate_pass: boolean | null }>(
      "select run_at, model_version, summary, gate_pass from accuracy_runs order by id desc limit 1",
    ),
    one<{ status: string; started_at: Date; finished_at: Date | null }>(
      "select status, started_at, finished_at from job_runs where job = 'city' order by id desc limit 1",
    ),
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
        <DataChecks />
      </div>
    );
  }
  const s = run.summary;
  const miss = s.resale.median_error ?? 0;
  const kinds = s.kinds ?? {};
  const ordinary = kinds.standard;
  const bar = ordinary?.bar ?? null;
  const alarm = Math.round(1 / (s.alarm_rate ?? 0.05));
  const inside = Math.round((s.range?.coverage ?? 0.8) * 10);
  const check = s.calibration_check?.overall;
  const examFrom = s.exam_from ? formatDate(new Date(`${s.exam_from}T12:00:00Z`)) : null;

  return (
    <div>
      <PageHeader
        title="Accuracy"
        lead={`How close the estimates come to real sale prices. We tested them on ${s.resale.n.toLocaleString("en-US")} resales since ${s.from.slice(0, 4)}, each estimated using only what was public ${Math.round(s.lag_days / 30)} months before it closed. The figures below are for estimates from a building's own recent sales; rough estimates are graded separately further down.`}
      />

      <section className="mt-7 rounded-md border border-mortar bg-panel px-5 py-6 sm:px-7">
        <div className="grid gap-6 md:grid-cols-[auto_1fr] md:items-end md:gap-10">
          <div>
            <p className="text-[13.5px] text-slate"><Explain term="typical_miss">Typical miss</Explain></p>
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
                City records can&apos;t see condition, views or outdoor space, which cause most of the remaining misses.
                Listings tell us those as they sell, so the gap narrows over months, not weeks.
              </p>
            )}
          </div>
        </div>
      </section>

      <Facts
        className="mt-4"
        items={[
          { label: "Within 10%", help: "within_10", value: pct(s.resale.within_10, 0), note: `Within 5%: ${pct(s.resale.within_5, 0)}` },
          { label: "Leans", help: "leans", value: leans(s.resale.bias), note: "On a typical sale" },
          {
            label: "Has an estimate",
            help: "has_estimate",
            value: pct(s.coverage.resale, 0),
            note: s.coverage_with_rough?.resale
              ? `${pct(s.coverage_with_rough.resale, 0)} with rough estimates`
              : "Of resales tested",
          },
          {
            label: "Likely range holds",
            help: "range_holds",
            value: `${inside} in 10`,
            note: ordinary ? `About ±${Math.round((Math.exp(ordinary.range) - 1) * 100)}% for an ordinary unit` : "Of past sales",
          },
        ]}
      />

      {s.exam && s.exam.n > 0 && (
        <Section
          title="The final exam"
          note={`Resales since ${examFrom} are graded on their own and never used to choose how estimates are made. A change to the method stays only if it holds up here too.`}
        >
          <Facts
            items={[
              { label: "Typical miss, exam", help: "typical_miss", value: pct(s.exam.median_error), note: `${s.exam.n.toLocaleString("en-US")} resales; leans ${leans(s.exam.bias).toLowerCase()}` },
              { label: "Typical miss, earlier", help: "typical_miss", value: pct(s.tuning?.median_error), note: `${(s.tuning?.n ?? 0).toLocaleString("en-US")} resales before then` },
              { label: "Within 10%, exam", help: "within_10", value: pct(s.exam.within_10, 0), note: `Earlier: ${pct(s.tuning?.within_10, 0)}` },
              ...(s.exam_rough && s.exam_rough.n > 0
                ? [{ label: "Rough estimates, exam", help: "typical_miss" as const, value: pct(s.exam_rough.median_error), note: `${s.exam_rough.n} resales` }]
                : []),
            ]}
          />
        </Section>
      )}

      <WorkedExample
        miss={miss}
        within10={s.resale.within_10 ?? null}
        bias={s.resale.bias ?? null}
        inside={inside}
        halfWidth={ordinary ? Math.exp(ordinary.range) - 1 : null}
        bar={bar}
        alarm={alarm}
      />

      <Section title="What this means for deals">
        <p className="max-w-[68ch]">
          A listing counts as <Explain term="cheap_bar">cheap</Explain> only when, among past resales of units like it,
          our estimate was that far too high fewer than 1 time in {alarm}. Estimates miss by more for some units than
          others, so how far below the estimate that is depends on the kind of unit.
        </p>
        <TablePanel minWidth={640} phoneMinWidth={420}>
          <table className="data table-fixed">
            <colgroup>
              <col />
              <col className="w-[96px]" />
              <col className="w-[104px]" />
              <col className="w-[110px]" />
              <col className="w-[136px]" />
              <col className="w-[120px]" />
            </colgroup>
            <thead>
              <tr>
                <th>Kind of unit</th>
                <th className="r"><Explain term="sales_tested">Resales</Explain></th>
                <th className="r"><Explain term="typical_miss">Typical miss</Explain></th>
                <th className="r"><Explain term="likely_range">Likely range</Explain></th>
                <th className="r"><Explain term="cheap_bar">Cheap at</Explain></th>
                <th className="r"><Explain term="deal_downside">Downside</Explain></th>
              </tr>
            </thead>
            <tbody>
              {Object.keys(KIND_LABELS)
                .filter((k) => kinds[k])
                .map((k) => {
                  const f = kinds[k];
                  return (
                    <tr key={k}>
                      <td className="font-medium">{KIND_LABELS[k]}</td>
                      <td data-label="Resales" className="r">{f.n.toLocaleString("en-US")}</td>
                      <td data-label="Typical miss" className="r">{pct(f.typical)}</td>
                      <td data-label="Likely range" className="r">±{Math.round((Math.exp(f.range) - 1) * 100)}%</td>
                      <td data-label="Cheap at" className="r">{pct(f.bar)} below</td>
                      <td data-label="Downside" className="r">{pct(f.downside)} high</td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </TablePanel>
        <p className="mt-3 max-w-[68ch] text-[14px] text-slate">
          Hard traits: {Object.values(TRAIT_LABELS).join(", ")}. Each one made past estimates miss by more. Downside is
          how far too high our estimate was 1 time in 10 for that kind of unit; every deal shows what&apos;s left if
          it&apos;s that far off.
        </p>
        <p className="mt-3 max-w-[68ch]">
          A listing on the list is worth a look, not proof of a deal: 1 in {alarm} is rare, not never.
          {check?.false_cheap != null && check.inside != null && (
            <>
              {" "}Set from sales before {examFrom} alone, the bar would have let through {pct(check.false_cheap)} of the
              final exam&apos;s resales as false bargains (the aim is {pct(s.alarm_rate ?? 0.05, 0)}), and{" "}
              {pct(check.inside, 0)} landed inside their likely range (the aim is {pct(s.range?.coverage ?? 0.8, 0)}).
              Recent sales have been a little harder to estimate than earlier ones.
            </>
          )}
        </p>
      </Section>

      {flagSection}
      <DataChecks />

      {s.rough && s.rough.n > 0 && (
        <Section
          title="Rough estimates, for buildings that rarely sell"
          note="When a building has had fewer than three sales in three years, its estimate comes from its own sales over ten years, pulled slightly toward the neighborhood's typical level. A building with no sales in ten years gets no estimate: we tested using similar buildings instead, and it was no better than guessing."
        >
          <Facts
            items={[
              { label: "Typical miss", help: "typical_miss", value: pct(s.rough.median_error), note: `${s.rough.n.toLocaleString("en-US")} resales tested` },
              { label: "Within 10%", help: "within_10", value: pct(s.rough.within_10, 0), note: `Within 5%: ${pct(s.rough.within_5, 0)}` },
              { label: "Leans", help: "leans", value: leans(s.rough.bias), note: "On a typical sale" },
              {
                label: "Likely range holds",
                value: `${inside} in 10`,
                note: kinds.rough ? `About ±${Math.round((Math.exp(kinds.rough.range) - 1) * 100)}%` : "Of past sales",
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
          <TablePanel minWidth={560} phoneMinWidth={340}>
            <table className="data table-fixed">
              <colgroup>
                <col />
                <col className="w-[120px] max-sm:w-[64px]" />
                <col className="w-[150px] max-sm:w-[84px]" />
                <col className="w-[150px] max-sm:w-[84px]" />
              </colgroup>
              <thead>
                <tr>
                  <th className="blank">&nbsp;</th>
                  <th className="r"><Explain term="sales_tested">Sales</Explain></th>
                  <th className="r"><Explain term="sold_below_by">Sold below estimate by</Explain></th>
                  <th className="r"><Explain term="sold_10_below">Sold 10%+ below</Explain></th>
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
                        <td data-label="Sales" className="r">{g.n.toLocaleString("en-US")}</td>
                        <td data-label="Sold below estimate by" className="r">{g.median_gap >= 0 ? pct(g.median_gap) : `${pct(-g.median_gap)} above`}</td>
                        <td data-label="Sold 10%+ below" className="r">{pct(g.sold_10_below, 0)}</td>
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
        {refresh && (
          <>
            {" "}City records last refreshed {formatWhen(refresh.finished_at ?? refresh.started_at)}
            {refresh.status === "ok" ? "." : refresh.status === "running" ? ", running now." : ": that refresh failed, so the figures are from the one before."}
          </>
        )}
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
      <TablePanel minWidth={560} phoneMinWidth={340}>
        <table className="data table-fixed">
          <colgroup>
            <col />
            <col className="w-[120px] max-sm:w-[68px]" />
            <col className="w-[120px] max-sm:w-[72px]" />
            {/* On a phone the "Within 10%" cells are hidden, so Leans moves into this fourth column. */}
            <col className="w-[120px] max-sm:w-[72px]" />
            <col className="w-[120px] max-sm:w-0" />
          </colgroup>
          <thead>
            <tr>
              <th className="blank">&nbsp;</th>
              <th className="r"><Explain term="sales_tested">Sales tested</Explain></th>
              <th className="r"><Explain term="typical_miss">Typical miss</Explain></th>
              <th className="r wide"><Explain term="within_10">Within 10%</Explain></th>
              <th className="r"><Explain term="leans">Leans</Explain></th>
            </tr>
          </thead>
          <tbody>
            {keys.map((k) => (
              <tr key={k}>
                <td className="font-medium">{label(k)}</td>
                <td data-label="Sales tested" className="r">{rows[k].n.toLocaleString("en-US")}</td>
                <td data-label="Typical miss" className="r">{pct(rows[k].median_error)}</td>
                <td data-label="Within 10%" className="r wide">{pct(rows[k].within_10, 0)}</td>
                <td data-label="Leans" className="r text-slate">{leans(rows[k].bias)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TablePanel>
    </Section>
  );
}

const EXAMPLE = 2_000_000;

/** The headline figures, read off one $2M apartment, so they mean something in dollars. */
function WorkedExample({
  miss,
  within10,
  bias,
  inside,
  halfWidth,
  bar,
  alarm,
}: {
  miss: number;
  within10: number | null;
  bias: number | null;
  inside: number;
  halfWidth: number | null;
  bar: number | null;
  alarm: number;
}) {
  const off = EXAMPLE * miss;
  const tilt = bias == null || Math.abs(bias) < 0.005 ? null : bias;
  return (
    <Section
      title="Reading these numbers"
      note="Say the system estimates an apartment at $2M. Here is what each figure above means for it."
    >
      <dl className="grid max-w-[72ch] gap-x-6 gap-y-3 text-[15px] sm:grid-cols-[11rem_1fr]">
        <dt className="font-[620]">Typical miss</dt>
        <dd>
          Half the time, the real sale price lands within {usdShort(off)} of $2M: somewhere between{" "}
          {usdShort(EXAMPLE - off)} and {usdShort(EXAMPLE + off)}. The other half, it lands further out.
        </dd>
        <dt className="font-[620]">Within 10%</dt>
        <dd>
          {pct(within10, 0)} of the time, the real price lands between $1.8M and $2.2M.
        </dd>
        <dt className="font-[620]">Leans</dt>
        <dd>
          {tilt == null
            ? "Estimates are as likely to come out too high as too low, so there's no tilt to correct for."
            : `Estimates tend to come out ${pct(Math.abs(tilt))} too ${tilt > 0 ? "high" : "low"}, so a $2M estimate typically means a ${usdShort(EXAMPLE / (1 + tilt))} apartment.`}
        </dd>
        <dt className="font-[620]">Likely range</dt>
        <dd>
          {halfWidth != null ? (
            <>
              For an ordinary unit, the estimate comes with a range of about {usdShort(EXAMPLE * (1 - halfWidth))} to{" "}
              {usdShort(EXAMPLE * (1 + halfWidth))}. {inside} in 10 real prices land inside it.
            </>
          ) : (
            <>{inside} in 10 real prices land inside the range shown with each estimate.</>
          )}
        </dd>
        {bar != null && (
          <>
            <dt className="font-[620]">Cheap enough</dt>
            <dd>
              If it&apos;s an ordinary unit, it has to be listed at {usdShort(EXAMPLE * (1 - bar))} or less: past estimates
              were that far too high only 1 time in {alarm}. A penthouse or a very large unit needs a bigger discount.
            </dd>
          </>
        )}
      </dl>
    </Section>
  );
}
