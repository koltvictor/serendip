import { Explain } from "@/components/explain";
import { Facts, TablePanel } from "@/components/ui";
import { DEAL_VERDICT_NAMES, type Deal, type Line, SCOPE_NAMES, type Source } from "@/lib/deals";
import { usd, usdShort } from "@/lib/flags";

const FROM: Record<Source, string> = {
  law: "Law",
  city: "City records",
  listing: "Listing",
  us: "Entered by us",
  setting: "Settings",
  estimate: "Estimate",
};

const MINUS = "\u2212";
const pct = (n: number) => `${n < 0 ? MINUS : ""}${Math.abs(n * 100).toFixed(1)}%`;
const short = (n: number) => (n < 0 ? `${MINUS}${usdShort(-n)}` : usdShort(n));
const full = (n: number) => (n < 0 ? `${MINUS}${usd(-n)}` : usd(n));

/** "Clears the bar", "Close", ... with the profit in a few words, for tables. */
export function DealLabel({ d }: { d: Deal | null }) {
  if (!d) return <span className="text-faint">—</span>;
  if (d.verdict === "unknown") return <span className="text-slate">Can&apos;t tell yet</span>;
  return (
    <span className="whitespace-nowrap">
      <span className={d.verdict === "clears" ? "font-[640]" : d.verdict === "close" ? "font-[560]" : "text-slate"}>
        {short(d.profit)}
      </span>
      <span className="text-slate"> ({pct(d.margin)})</span>
    </span>
  );
}

function Rows({ title, lines }: { title: string; lines: Line[] }) {
  if (!lines.length) return null;
  return (
    <>
      <tr>
        <th colSpan={4} className="!pt-5 text-left text-[12.5px] font-[600] text-slate">
          {title}
        </th>
      </tr>
      {lines.map((l) => (
        <tr key={l.key}>
          <td>{l.label}</td>
          <td className="r whitespace-nowrap font-medium">{full(l.amount)}</td>
          <td className="text-[13px] text-slate">{l.how}</td>
          <td className="wide text-[13px] text-slate">{FROM[l.source]}</td>
        </tr>
      ))}
    </>
  );
}

/** The whole deal for a listed unit: the four numbers that matter, then every line behind them. */
export function DealPanel({ d, ask, listingTaxes }: { d: Deal; ask: number; listingTaxes?: number | null }) {
  const taxLine = d.hold.find((l) => l.key === "taxes");
  const cityMonthly = taxLine && taxLine.source === "city" ? taxLine.amount / d.months.total : null;
  const abatementGap = cityMonthly != null && listingTaxes != null && listingTaxes < cityMonthly * 0.95;
  const priceLine: Line = {
    key: "price",
    label: "Price",
    amount: d.price,
    how: d.price === ask ? "the asking price" : `${pct(1 - d.price / ask)} below asking`,
    source: d.price === ask ? "listing" : "setting",
  };
  const exitLine: Line = { key: "exit", label: "Sells for", amount: d.exit.value, how: d.exit.how, source: "estimate" };
  return (
    <div>
      <Facts
        items={[
          {
            label: "Profit after everything",
            help: "deal_profit",
            value: d.verdict === "unknown" ? "—" : short(d.profit),
            note: d.verdict === "unknown" ? `Missing: ${d.missing.join(", ")}` : `On ${usdShort(d.costIn)} put in`,
          },
          { label: "Share of what's put in", help: "deal_margin", value: d.verdict === "unknown" ? "—" : pct(d.margin) },
          { label: "Against the bar", help: "deal_verdict", value: DEAL_VERDICT_NAMES[d.verdict] },
          {
            label: "If the estimate is high",
            help: "deal_downside",
            value: d.downside && d.verdict !== "unknown" ? short(d.downside.profit) : "—",
            note: d.downside ? `Selling at ${usdShort(d.downside.value)}` : undefined,
          },
        ]}
      />
      <p className="mt-3 text-[14px] text-slate">
        <Explain term="scope">{SCOPE_NAMES[d.scope]}</Explain>
        {d.scopeFrom === "listing" ? ", going by the listing's words" : d.scopeFrom === "us" ? ", as entered below" : ", the default in Settings"}
        . {d.months.work ? `${d.months.work} months of work and ` : ""}
        {d.months.sell} months to sell.
        {abatementGap &&
          ` The listing gives taxes of ${usd(listingTaxes!)} a month; the city's figure is used, since the gap is usually the condo abatement, which only owners who live there get.`}
      </p>
      <div className="mt-4">
        <TablePanel minWidth={640} phoneMinWidth={0} stack={false}>
          <table className="data">
            <thead>
              <tr>
                <th>Item</th>
                <th className="r">Amount</th>
                <th>How</th>
                <th className="wide">From</th>
              </tr>
            </thead>
            <tbody>
              <Rows title="Buying" lines={[priceLine, ...d.buy]} />
              <Rows title="The work" lines={d.work} />
              <Rows title="Holding it" lines={d.hold} />
              <Rows title="Selling" lines={[exitLine, ...d.sell.map((l) => ({ ...l, amount: -l.amount }))]} />
              <tr>
                <td className="!pt-4 font-[620]">Profit</td>
                <td className="r !pt-4 font-[620]">{d.verdict === "unknown" ? "—" : full(d.profit)}</td>
                <td className="!pt-4 text-[13px] text-slate" colSpan={2}>
                  Sells for, less selling costs, less everything put in
                </td>
              </tr>
            </tbody>
          </table>
        </TablePanel>
      </div>
    </div>
  );
}
