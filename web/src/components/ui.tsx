import Link from "next/link";

import { Explain } from "@/components/explain";
import { TableScroll } from "@/components/table-scroll";
import type { Term } from "@/lib/glossary";

export type Crumb = { href: string; label: string };

export function PageHeader({ title, lead, crumbs }: { title: string; lead?: React.ReactNode; crumbs?: Crumb[] }) {
  return (
    <div>
      {crumbs && crumbs.length > 0 && (
        <nav aria-label="Breadcrumb" className="mb-3 flex flex-wrap gap-x-2 text-[13.5px] text-slate">
          {crumbs.map((c, i) => (
            <span key={c.href} className="flex gap-2">
              {i > 0 && <span aria-hidden className="text-faint">/</span>}
              <Link href={c.href} className="hover:text-ink">
                {c.label}
              </Link>
            </span>
          ))}
        </nav>
      )}
      <h1 className="text-[28px] font-[650] leading-[1.15] tracking-[-0.02em] sm:text-[32px]">{title}</h1>
      {lead && <p className="mt-2 max-w-[68ch] text-slate">{lead}</p>}
    </div>
  );
}

export type Fact = { label: string; value: React.ReactNode; note?: React.ReactNode; help?: Term };

/** A row of labeled facts in one panel, divided by rules. Wraps to two columns on a phone. */
export function Facts({ items, className = "" }: { items: Fact[]; className?: string }) {
  return (
    <dl
      className={`grid grid-cols-2 overflow-hidden rounded-md border border-mortar bg-panel sm:grid-flow-col sm:auto-cols-fr sm:grid-cols-none ${className}`}
    >
      {items.map((f) => (
        <div key={f.label} className="-mb-px -mr-px border-r border-b border-mortar px-4 py-3.5 sm:border-b-0">
          <dt className="text-[12.5px] text-slate">{f.help ? <Explain term={f.help}>{f.label}</Explain> : f.label}</dt>
          <dd className="mt-0.5 text-[19px] font-[560] tracking-[-0.01em]">{f.value}</dd>
          {f.note && <dd className="mt-0.5 text-[12.5px] text-faint">{f.note}</dd>}
        </div>
      ))}
    </dl>
  );
}

export function Section({
  title,
  note,
  id,
  children,
}: {
  title: string;
  note?: React.ReactNode;
  id?: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="mt-12 scroll-mt-6">
      <h2 className="text-[18px] font-[620] tracking-[-0.01em]">{title}</h2>
      {note && <p className="mt-1 max-w-[72ch] text-[13.5px] text-slate">{note}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

/**
 * Panel that scrolls sideways instead of squeezing a table. Columns marked "wide" are hidden on a phone,
 * so the phone minimum width can be smaller.
 */
export function TablePanel({
  children,
  minWidth = 640,
  phoneMinWidth,
  stack = true,
}: {
  children: React.ReactNode;
  minWidth?: number;
  phoneMinWidth?: number;
  /** On a phone, each row becomes a card: its first cell as the title, every other cell under its column's
   *  name (each cell's data-label). Off for a ledger, whose rows read better as rows. */
  stack?: boolean;
}) {
  const style = {
    "--mw": `${minWidth}px`,
    "--pmw": stack ? "0px" : `${phoneMinWidth ?? minWidth}px`,
  } as React.CSSProperties;
  return (
    <TableScroll className={`rounded-md border border-mortar bg-panel ${stack ? "stack" : ""}`}>
      <div style={style} className="min-w-(--pmw) sm:min-w-(--mw)">
        {children}
      </div>
    </TableScroll>
  );
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-md border border-dashed border-mortar bg-panel px-6 py-9">
      <p className="text-[16px] font-[560]">{title}</p>
      {children && <div className="mt-1 max-w-[64ch] text-slate">{children}</div>}
    </div>
  );
}

export function Notice({ children, tone = "plain" }: { children: React.ReactNode; tone?: "plain" | "warn" }) {
  return (
    <p
      className={`rounded-md border px-4 py-3 text-[14px] ${
        tone === "warn" ? "border-oxide/40 bg-oxide/5 text-oxide" : "border-patina/30 bg-patina-soft/60 text-ink"
      }`}
    >
      {children}
    </p>
  );
}

export function ButtonLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-block rounded-md border border-mortar bg-panel px-3.5 py-2 text-[14px] font-medium hover:border-ink"
    >
      {children}
    </Link>
  );
}
