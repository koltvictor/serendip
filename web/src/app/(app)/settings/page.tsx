import { query } from "@/lib/db";

type Setting = { key: string; value: unknown; note: string | null };

export default async function SettingsPage() {
  const { rows } = await query<Setting>("select key, value, note from settings order by key");
  return (
    <div>
      <h1 className="text-[22px] font-medium tracking-[-0.02em]">Settings</h1>
      <p className="mt-1 text-quiet">
        The rules every deal is ranked by. Changing one re-sorts the lists; nothing is recalculated.
      </p>
      <div className="mt-8 overflow-hidden rounded-xl border border-line bg-panel">
        <table className="w-full text-left">
          <tbody>
            {rows.map((s) => (
              <tr key={s.key} className="border-b border-line last:border-0">
                <td className="px-5 py-3">
                  <p>{s.note ?? s.key}</p>
                  <p className="font-mono text-[11.5px] text-faint">{s.key}</p>
                </td>
                <td className="num px-5 py-3 text-right">{display(s.key, s.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-[12px] text-faint">Editing comes with Phase 2.</p>
    </div>
  );
}

function display(key: string, value: unknown): string {
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "number") {
    if (key.endsWith("_usd")) return `$${value.toLocaleString("en-US")}`;
    if (key.endsWith("_pct") || key.includes("cushion") || key.includes("band") || key.includes("error"))
      return `${Math.round(value * 100)}%`;
    if (key.includes("multiple")) return `${value}×`;
    if (key.endsWith("_days")) return `${value} days`;
    if (key.endsWith("_years")) return `${value} years`;
  }
  return String(value);
}
