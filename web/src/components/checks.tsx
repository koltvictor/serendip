import { Explain } from "@/components/explain";
import { type CheckRow, LEVEL_WORDS } from "@/lib/checks";
import type { Term } from "@/lib/glossary";

/**
 * One line per check: what was looked at, a one-word level, and a sentence. The level is a word in its
 * own column, never color alone; "Watch" is set in bold so it stands out when scanning.
 */
export function CheckList({ rows }: { rows: CheckRow[] }) {
  return (
    <ul className="divide-y divide-wash rounded-md border border-mortar bg-panel">
      {rows.map((r) => (
        <li key={r.key} className="grid gap-x-5 gap-y-1 px-5 py-3.5 sm:grid-cols-[180px_64px_minmax(0,1fr)]">
          <p className="font-medium">{r.term ? <Explain term={r.term as Term}>{r.label}</Explain> : r.label}</p>
          <p className={`text-[13.5px] ${r.level === "watch" ? "font-[640] text-oxide" : "text-slate"}`}>{LEVEL_WORDS[r.level]}</p>
          <p className="max-w-[72ch] text-[14px] text-slate">{r.text}</p>
        </li>
      ))}
    </ul>
  );
}
