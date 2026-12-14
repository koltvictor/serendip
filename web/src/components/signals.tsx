import { SIGNALS, monthYear, pct } from "@/lib/flags";

export type Signal = { kind: string; since: Date | null; detail: Record<string, unknown> };
export type SignalGrade = { n: number; median_gap: number; sold_10_below: number };

const OWNER: Record<string, string> = { individual: "an individual", trust: "a trust", company: "a company" };

/** What the city's records say about a unit's situation, each with how it has played out on past sales. */
export function SignalList({
  signals,
  grades,
  ownerKind,
  yearBuilt,
}: {
  signals: Signal[];
  grades: Record<string, SignalGrade> | null;
  ownerKind: string | null;
  yearBuilt: number | null;
}) {
  const base = grades?.all_resales;
  return (
    <ul className="divide-y divide-wash rounded-md border border-mortar bg-panel">
      {signals.map((s) => {
        const g = grades?.[s.kind];
        return (
          <li key={s.kind} className="px-5 py-4">
            <p className="font-medium">{SIGNALS[s.kind]?.label ?? s.kind}</p>
            <p className="mt-1 max-w-[70ch] text-[14px] text-slate">{describe(s, ownerKind, yearBuilt)}</p>
            {g && base && (
              <p className="mt-1.5 text-[13px] text-slate">
                On past sales: units like this sold 10% or more below their estimate {pct(g.sold_10_below, 0)} of the
                time, against {pct(base.sold_10_below, 0)} for all units ({g.n.toLocaleString("en-US")} sales).
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function describe(s: Signal, ownerKind: string | null, yearBuilt: number | null): string {
  const d = s.detail as Record<string, string | number | boolean | null>;
  if (s.kind === "common_charge_lien") {
    const n = Number(d.building_open_liens ?? 1);
    const building =
      n >= 3
        ? ` ${n} units in this building have one, which can mean the building's own finances are weak. Ask about a special assessment before going further.`
        : n === 2
          ? " One other unit in the building has one too."
          : " It's the only one in the building, so it's this owner's problem, not the building's.";
    return `The board filed a lien for unpaid common charges in ${monthYear(s.since)} and no release has been recorded since. The owner may be under pressure to sell.${building}`;
  }
  if (s.kind === "long_held") {
    const held = d.before_records ? "Owned since before 2003, when the deed records start" : `Bought in ${monthYear(s.since)}`;
    const mortgage = d.last_mortgage
      ? `no mortgage recorded since ${monthYear(String(d.last_mortgage))}`
      : "no mortgage recorded in the last twelve years";
    const owner = ownerKind && OWNER[ownerKind] ? `, owned by ${OWNER[ownerKind]}` : "";
    return `${held}, ${mortgage}${owner}. Units like this often come to market in original condition, through an estate or a move.`;
  }
  if (s.kind === "developer_unsold") {
    return `No sale of this unit has been recorded since the building went up${yearBuilt ? ` in ${yearBuilt}` : ""}, and a company owns it. Developers with units left in older buildings tend to negotiate on concessions (transfer taxes, closing costs, common charges) rather than price.`;
  }
  return "";
}
