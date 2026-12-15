/**
 * Plain words for the public checks the worker writes on each building (buildings.checks) and the tax
 * figures on each unit. The worker decides the level; this file only says it.
 */

export type Level = "watch" | "note" | "clear" | "unknown" | "info";
export type CheckRow = { key: string; label: string; level: Level; text: string; term?: string };

export const LEVEL_WORDS: Record<Level, string> = { watch: "Watch", note: "Note", clear: "Clear", unknown: "No data", info: "" };
export const LEVEL_ORDER: Level[] = ["info", "watch", "note", "unknown", "clear"];

type Json = Record<string, any>;

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const date = (d: string | null | undefined) =>
  d ? new Date(`${d}T12:00:00`).toLocaleDateString("en-US", { month: "short", year: "numeric" }) : "";
const title = (s: string) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const sentence = (s: string) => {
  const t = s.toLowerCase().replace(/\s+/g, " ").trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What every buyer's lawyer would look up about the building, from city records. */
export function buildingChecks(c: Json | null | undefined): CheckRow[] {
  if (!c || !Object.keys(c).length) return [];
  const rows: CheckRow[] = [];

  if (c.facade) {
    const f = c.facade;
    const text =
      f.required === false
        ? "Six floors or fewer, so no facade inspections are required."
        : f.status === "UNSAFE"
          ? `Facade filed unsafe in the current inspection cycle${f.filed ? ` (${date(f.filed)})` : ""}. Expect a sidewalk shed and repairs, often paid with a special assessment.`
          : f.status === "NO REPORT FILED"
            ? "No facade report filed for the current inspection cycle. Late reports draw fines, and the inspection may find repairs."
            : f.status === "SWARMP"
              ? `Facade safe, with repairs due before the next inspection${f.filed ? ` (filed ${date(f.filed)})` : ""}. Repairs can come as an assessment.`
              : f.status === "SAFE"
                ? `Facade filed safe${f.filed ? ` (${date(f.filed)})` : ""}.`
                : "No facade filings found.";
    rows.push({ key: "facade", label: "Facade", level: f.level, text, term: "facade_check" });
  }

  if (c.dob) {
    const d = c.dob;
    const latest = d.items?.[0];
    const older = (d.open ?? 0) - (d.open_recent ?? 0);
    const text = d.open_recent
      ? `${plural(d.open_recent, "open violation")} from the last five years${d.facade_recent ? `, ${d.facade_recent} about the facade or masonry` : ""}. Latest, ${date(latest?.date)}: ${sentence(latest?.text ?? "")}`
      : `No open violations from the last five years.${older > 0 ? ` ${plural(older, "older one")} still open on paper, usually never formally closed.` : ""}`;
    rows.push({ key: "dob", label: "Buildings Department", level: d.level, text, term: "dob_check" });
  }

  if (c.ecb) {
    const e = c.ecb;
    const text = e.open
      ? `${plural(e.open, "open penalty case")}${e.owed ? `, ${usd(e.owed)} owed` : ""}${e.hazardous_recent ? `, ${e.hazardous_recent} rated hazardous in the last five years` : ""}. Latest: ${sentence(e.items?.[0]?.text ?? "")}`
      : "No penalties owed and nothing open from the last five years.";
    rows.push({ key: "ecb", label: "Penalties owed", level: e.level, text, term: "ecb_check" });
  }

  if (c.ll97) {
    const l = c.ll97;
    let text: string;
    if (l.covered === false) text = "Under 25,000 sq ft, so the emissions law (Local Law 97) doesn't apply.";
    else if (l.estimated) {
      const from = `From the building's ${l.year} energy report.`;
      text =
        l.level === "watch"
          ? `Over its emissions limit now: about ${usd(l.fine_2024)} a year in fines, ${usd(l.fine_2030)} a year from 2030. ${from}`
          : l.level === "note"
            ? `Under the limit now, over the stricter 2030 limit: about ${usd(l.fine_2030)} a year in fines from 2030 unless the building upgrades. ${from}`
            : `Under its emissions limits now and from 2030. ${from}`;
    } else if (l.mixed) text = "Mostly not apartments, so its limit blends several uses; no estimate.";
    else text = "No energy report found for the building.";
    rows.push({ key: "ll97", label: "Emissions law", level: l.level, text, term: "ll97" });
  }

  if (c.flood) {
    const f = c.flood;
    const maps = [f.map_2007 && "the 2007 map in force", f.map_2015 && "the 2015 preliminary map"].filter(Boolean).join(" and ");
    const text =
      f.level === "watch"
        ? `In FEMA's 1%-a-year flood zone on ${maps}. Flood insurance, and where the boilers and electrical sit, matter.`
        : "Outside FEMA's 1%-a-year flood zone on both the current and the preliminary map.";
    rows.push({ key: "flood", label: "Flood zone", level: f.level, text, term: "flood" });
  }

  if (c.landmark) {
    const l = c.landmark;
    const what = [l.landmark && title(l.landmark), l.district && `In the ${title(l.district)} historic district`].filter(Boolean).join(". ");
    const text =
      l.level === "note"
        ? `${what}. Changes to the outside, windows included, need Landmarks Commission approval; it also protects the surroundings.`
        : "Not a landmark and not in a historic district.";
    rows.push({ key: "landmark", label: "Landmark", level: l.level, text, term: "landmark" });
  }

  if (c.dev_room) {
    const r = c.dev_room;
    const top = r.lots?.[0];
    const text = top
      ? `${plural(r.count, "lot")} on this block could build much bigger. ${title(top.address)}: zoning allows about ${Math.round(top.room_sqft).toLocaleString("en-US")} sq ft more than is there (built ${top.built_far} of ${top.max_far} allowed). Worth checking which way it faces.`
      : "No lot on this block has much unbuilt room. Condos, landmarks and historic districts are left out; they rarely grow.";
    rows.push({ key: "dev_room", label: "Room to build next door", level: r.level, text, term: "dev_room" });
  }

  return rows.sort((a, b) => LEVEL_ORDER.indexOf(a.level) - LEVEL_ORDER.indexOf(b.level));
}

export type Exemption = { program: string; start: number | null; years: number | null; ends: number | null; exempt_value: number };

export type UnitTaxFacts = {
  sqft: number | null;
  taxableValue: number | null;
  marketValue: number | null;
  exemptions: Exemption[];
  buildingSqft: number | null; // all units' sq ft in the building, for its share of a fine
  ll97: Json | null;
  taxRate: number;
  thisYear: number;
};

/** The checks that are about this unit: its taxes, tax breaks, the surcharge, its share of a fine. */
export function unitChecks(u: UnitTaxFacts): CheckRow[] {
  const rows: CheckRow[] = [];
  if (u.taxableValue != null) {
    const monthly = (u.taxableValue * u.taxRate) / 12;
    rows.push({
      key: "taxes",
      label: "Property taxes",
      level: "info",
      text: `About ${usd(monthly)} a month: the city's taxable value of ${usd(u.taxableValue)} at ${(u.taxRate * 100).toFixed(3)}%. That is before the condo abatement, which only goes to owners who live here.`,
      term: "unit_taxes",
    });
  }
  for (const e of u.exemptions) {
    const full = u.taxableValue != null ? ((u.taxableValue + e.exempt_value) * u.taxRate) / 12 : null;
    const soon = e.ends != null && e.ends - u.thisYear <= 5;
    rows.push({
      key: `break-${e.program}`,
      label: `${e.program} tax break`,
      level: soon ? "watch" : "note",
      text: `${e.ends ? `Ends ${e.ends}` : "End date not on record"}${e.start && e.years ? ` (began ${e.start}, ${e.years} years)` : ""}. It phases out before it ends${full != null ? `, so taxes rise toward about ${usd(full)} a month` : ""}.`,
      term: "tax_break",
    });
  }
  if (u.marketValue != null) {
    const rate = u.marketValue >= 5_000_000 ? 0.065 : u.marketValue >= 3_000_000 ? 0.0525 : u.marketValue >= 1_000_000 ? 0.04 : 0;
    rows.push({
      key: "surcharge",
      label: "Pied-à-terre surcharge",
      level: rate ? "note" : "clear",
      text: rate
        ? `The city values it at ${usd(u.marketValue)}, so if nobody lives here on January 5 the surcharge is about ${usd(u.marketValue * rate)} for that year. A tenant living here counts.`
        : `The city values it at ${usd(u.marketValue)}, under the $1M line for the surcharge.`,
      term: "surcharge",
    });
  }
  const l = u.ll97;
  if (l?.estimated && l.fine_2030 > 0 && u.sqft && u.buildingSqft) {
    const share = u.sqft / u.buildingSqft;
    const now = (l.fine_2024 * share) / 12;
    const later = (l.fine_2030 * share) / 12;
    rows.push({
      key: "ll97_share",
      label: "Its share of emissions fines",
      level: now > 0 ? "watch" : "note",
      text: `${now > 0 ? `About ${usd(now)} a month now, ` : ""}about ${usd(later)} a month from 2030, by its share of the building's square footage. On the expert's rule of thumb that knocks about ${usd(later * 185)} off what a buyer can pay.`,
      term: "ll97",
    });
  }
  return rows;
}
