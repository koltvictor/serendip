import { cookies } from "next/headers";

import { setExplanations } from "@/app/(app)/explain-actions";
import { PageHeader, Section, TablePanel } from "@/components/ui";
import { query } from "@/lib/db";

type Setting = { key: string; value: unknown; note: string | null };

const GROUPS: { title: string; note: string; keys: string[] }[] = [
  {
    title: "Deal rules",
    note: "What a deal has to clear before it reaches the Brief.",
    keys: [
      "bar_min_profit_usd",
      "bar_min_profit_pct",
      "price_min_usd",
      "price_max_usd",
      "neighborhoods",
      "renovation_cushion",
      "near_miss_band",
      "list_a_error_multiple",
      "listing_quiet_days",
    ],
  },
  {
    title: "Deal assumptions",
    note: "Starting guesses for the deal math, to be replaced as listings and sales teach us better. The taxes set by law (mansion tax, transfer taxes, mortgage recording tax, the pied-à-terre surcharge) are built in.",
    keys: [
      "offer_below_ask",
      "buyer_closing_other_pct",
      "default_renovation_scope",
      "renovation_psf",
      "renovation_months",
      "renovated_premium",
      "months_to_sell",
      "common_charges_psf",
      "class2_tax_rate",
      "broker_commission",
      "selling_other_pct",
      "loan_share",
      "mortgage_rate",
    ],
  },
  {
    title: "How estimates are made",
    note: "Rules the valuation follows. Changing these changes every estimate, so they stay put unless the accuracy test says otherwise.",
    keys: ["min_comparables", "comp_half_life_years", "comp_max_age_years", "index_max_years", "gate_median_error", "backtest_lag_days"],
  },
];

export default async function SettingsPage() {
  const { rows } = await query<Setting>("select key, value, note from settings");
  const explainOn = (await cookies()).get("serendip_explain")?.value !== "off";
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const listed = new Set(GROUPS.flatMap((g) => g.keys));
  const others = rows.filter((r) => !listed.has(r.key));
  const groups = others.length ? [...GROUPS, { title: "Other", note: "", keys: others.map((r) => r.key) }] : GROUPS;

  return (
    <div>
      <PageHeader title="Settings" lead="The rules every deal is judged by. Editing them here comes with the next update." />
      {groups.map((g) => (
        <Section key={g.title} title={g.title} note={g.note || undefined}>
          <TablePanel minWidth={480}>
            <table className="data">
              <tbody>
                {g.keys
                  .map((k) => byKey.get(k))
                  .filter((s): s is Setting => Boolean(s))
                  .map((s) => (
                    <tr key={s.key}>
                      <td className="max-w-[60ch]">{s.note ?? s.key}</td>
                      <td className="r whitespace-nowrap font-medium">{display(s.key, s.value)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </TablePanel>
        </Section>
      ))}
      <Section
        title="Explanations"
        note="Underlined labels and the small question marks explain what a number means: hover on a computer, tap on a phone. This switch applies to this browser only."
      >
        <form action={setExplanations} className="flex flex-wrap items-center gap-4">
          <input type="hidden" name="on" value={explainOn ? "0" : "1"} />
          <p className="text-[15px]">
            Explanations are <strong className="font-[620]">{explainOn ? "on" : "off"}</strong>.
          </p>
          <button
            type="submit"
            className="rounded-md border border-mortar bg-panel px-3.5 py-1.5 text-[14px] font-medium hover:border-ink"
          >
            {explainOn ? "Turn off" : "Turn on"}
          </button>
        </form>
      </Section>
    </div>
  );
}

const SCOPE_WORDS: Record<string, string> = { none: "No work", cosmetic: "Refresh", kitchen_baths: "Kitchen and baths", gut: "Full gut" };

function display(key: string, value: unknown): string {
  if (Array.isArray(value)) return value.join(", ");
  if (key === "default_renovation_scope" && typeof value === "string") return SCOPE_WORDS[value] ?? value;
  if (value && typeof value === "object") {
    const order = ["cosmetic", "kitchen_baths", "gut"];
    const entries = Object.entries(value as Record<string, number>).sort(([a], [b]) => order.indexOf(a) - order.indexOf(b));
    const fmt = (v: number) =>
      key === "renovation_psf" ? `$${v}/sq ft` : key === "renovation_months" ? `${v} mo` : `${Math.round(v * 100)}%`;
    return entries.map(([k, v]) => `${SCOPE_WORDS[k] ?? k} ${fmt(v)}`).join(", ");
  }
  if (typeof value === "number") {
    if (key === "class2_tax_rate") return `${(value * 100).toFixed(3)}%`;
    if (key === "common_charges_psf") return `$${value.toFixed(2)}/sq ft a month`;
    if (key === "months_to_sell") return `${value} months`;
    if (["offer_below_ask", "buyer_closing_other_pct", "loan_share", "mortgage_rate", "broker_commission", "selling_other_pct"].includes(key))
      return `${Number((value * 100).toFixed(2))}%`;
  }
  if (typeof value === "number") {
    if (key.endsWith("_usd")) return `$${value.toLocaleString("en-US")}`;
    if (key.includes("multiple")) return `${value} times`;
    if (key.endsWith("_pct") || key.includes("cushion") || key.includes("band") || key.includes("error"))
      return `${Math.round(value * 100)}%`;
    if (key.endsWith("_days")) return `${value} days`;
    if (key.endsWith("_years")) return `${value} ${value === 1 ? "year" : "years"}`;
  }
  return String(value);
}
