import { SITE_NAMES, type ListingRow, type Verdict } from "@/lib/listings";

/** Links to the listing on every site whose alerts showed it. */
export function SiteLinks({ sources }: { sources: ListingRow["sources"] }) {
  const sites = Object.entries(sources ?? {});
  if (!sites.length) return <span className="text-faint">—</span>;
  return (
    <span className="inline-flex flex-wrap gap-x-2.5 gap-y-0.5">
      {sites.map(([site, s]) =>
        s.url ? (
          <a
            key={site}
            href={s.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-patina underline decoration-patina/40 underline-offset-2 hover:decoration-patina"
          >
            {SITE_NAMES[site] ?? site}
          </a>
        ) : (
          <span key={site}>{SITE_NAMES[site] ?? site}</span>
        ),
      )}
    </span>
  );
}

/** The verdict in words; weight carries the emphasis, so it reads the same in any color scheme. */
export function VerdictLabel({ v }: { v: Verdict }) {
  const style =
    v.kind === "cheap"
      ? "font-[650] text-patina"
      : v.kind === "close"
        ? "font-[560] text-ink"
        : v.kind === "check"
          ? "font-[560] text-oxide"
          : v.kind === "none"
            ? "text-faint"
            : "text-slate";
  return <span className={style}>{v.label}</span>;
}
