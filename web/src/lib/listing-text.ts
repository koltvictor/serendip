/**
 * Reads the facts a listing states about itself from pasted listing text: monthly costs, size, rooms,
 * outdoor space, exposure, ceilings, condition and a few features. Stated facts only: every value
 * carries the words it came from, and nothing is guessed. No imports, so the tests run on plain Node.
 */

export type Fact<T> = { value: T; quote: string };
export type Condition = "renovated" | "needs_work";

export type Stated = {
  commonCharges: Fact<number> | null; // per month
  taxes: Fact<number> | null; // per month
  sqft: Fact<number> | null;
  beds: Fact<number> | null;
  baths: Fact<number> | null; // full baths count 1, half baths 0.5
  outdoor: Fact<{ kind: string; private: boolean | null }> | null;
  exposures: Fact<string[]> | null;
  ceilingFt: Fact<number> | null;
  condition: Fact<Condition> | null;
  features: Fact<string>[];
};

const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7 };
const n = (s: string) => WORDS[s.toLowerCase()] ?? Number(s.replace(/,/g, ""));

function quoteAround(text: string, index: number, length: number): string {
  const start = Math.max(0, index - 20);
  const end = Math.min(text.length, index + length + 20);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).replace(/\s+/g, " ").trim()}${end < text.length ? "…" : ""}`;
}

function first(text: string, re: RegExp): RegExpExecArray | null {
  re.lastIndex = 0;
  return re.exec(text);
}

const AMOUNT = String.raw`\$\s?([\d,]{3,9}(?:\.\d{1,2})?)`;
const YEARLY = /(?:\/\s?(?:yr|year)|per\s+year|annual|annually|a\s+year|\/\s?annum)/i;

/** A monthly dollar amount after one of the labels, within a few words. "Annual" amounts are divided by 12. */
function monthly(text: string, labels: string, reject?: RegExp): Fact<number> | null {
  const re = new RegExp(String.raw`(?:${labels})[^$\n]{0,30}?${AMOUNT}([^\n]{0,14})`, "gi");
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const before = text.slice(Math.max(0, m.index - 12), m.index);
    if (reject && reject.test(m[0] + before)) continue;
    const amount = Number(m[1].replace(/,/g, ""));
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const yearly = YEARLY.test(m[0]) || YEARLY.test(before);
    const value = yearly ? amount / 12 : amount;
    if (value < 50 || value > 100_000) continue;
    return { value: Math.round(value), quote: quoteAround(text, m.index, m[0].length) };
  }
  return null;
}

export function readListingText(raw: string): Stated {
  const text = (raw ?? "").replace(/ /g, " ");
  const out: Stated = {
    commonCharges: monthly(text, String.raw`common\s+charges?|\bCC\b|HOA(?:\s+fees?)?`, /(?:&|and|plus)\s+(?:re\s+|real\s+estate\s+)?taxes/i),
    taxes: monthly(
      text,
      String.raw`(?:real\s+estate\s+|RE\s+|property\s+)?taxes|tax(?:es)?\s*:`,
      /mansion|transfer|abatement\s+saves|savings|(?:charges?|\bcc)\s*(?:&|and|plus)\s*(?:re\s+)?taxes/i,
    ),
    sqft: null,
    beds: null,
    baths: null,
    outdoor: null,
    exposures: null,
    ceilingFt: null,
    condition: null,
    features: [],
  };

  let m = first(text, /([\d,]{3,6})\s*(?:sq\.?\s?ft\.?|square\s+feet|sf\b|ft²|ft2)/i);
  if (m) {
    const v = n(m[1]);
    if (v >= 200 && v <= 20_000) out.sqft = { value: v, quote: quoteAround(text, m.index, m[0].length) };
  }

  m = first(text, /\b(\d|one|two|three|four|five|six|seven)[-\s]+(?:bedrooms?|beds?|br|bd)\b/i);
  if (m) out.beds = { value: n(m[1]), quote: quoteAround(text, m.index, m[0].length) };
  else if ((m = first(text, /\bstudio\b/i))) out.beds = { value: 0, quote: quoteAround(text, m.index, m[0].length) };

  // "3.5 baths", "3 full baths and 1 half bath", "2 bathrooms", "3 ba"
  const full = first(text, /\b(\d(?:\.5)?|one|two|three|four|five|six)\s+(full\s+)?(?:bathrooms?|baths?|ba)\b/i);
  const half = first(text, /\b(\d|one|two|three)\s+(?:half|powder)[-\s](?:bathrooms?|baths?|rooms?)\b|\bpowder\s+room\b/i);
  if (full) {
    let v = n(full[1]);
    let quote = quoteAround(text, full.index, full[0].length);
    if (half && !full[1].includes(".")) {
      v += 0.5 * (half[1] ? n(half[1]) : 1);
      quote += ` ${quoteAround(text, half.index, half[0].length)}`;
    }
    out.baths = { value: v, quote };
  }

  m = first(text, /\b(private\s+|shared\s+|common\s+)?(wraparound\s+|planted\s+)?(terrace|balcony|roof\s*deck|roof\s+terrace|garden|patio|outdoor\s+space)\b/i);
  if (m) {
    const near = text.slice(Math.max(0, m.index - 25), m.index + m[0].length + 25);
    const isPrivate = /private|your own|exclusive/i.test(near) ? true : /shared|common|building'?s|residents'?/i.test(near) ? false : null;
    out.outdoor = { value: { kind: m[3].toLowerCase().replace(/\s+/g, " "), private: isPrivate }, quote: quoteAround(text, m.index, m[0].length) };
  }

  const dirs = new Set<string>();
  let quote = "";
  const DIR = String.raw`(?:north|south)(?:east|west)?(?:ern)?|east(?:ern)?|west(?:ern)?`;
  const exposureRes = [
    // "south and west exposures", "north-facing", "southern light"
    new RegExp(String.raw`\b((?:${DIR})(?:\s*(?:,|and|&|\/)\s*(?:${DIR}))*)[-\s]+(?:facing|exposures?|light)\b`, "gi"),
    // "Exposures: N, S, W"
    /exposures?\s*[:\-]\s*((?:(?:north|south|east|west|[nsew])\b[\s,/&]*(?:and\s+)?){1,4})/gi,
  ];
  for (const re of exposureRes) {
    while ((m = re.exec(text))) {
      const words = m[1].toLowerCase().match(/(?:north|south)(?:east|west)?|east|west|\b[nsew]\b/g) ?? [];
      for (const d of words) dirs.add({ n: "north", s: "south", e: "east", w: "west" }[d] ?? d);
      quote ||= quoteAround(text, m.index, m[0].length);
    }
  }
  if (dirs.size) out.exposures = { value: [...dirs], quote };

  m = first(text, /\b(\d{1,2}(?:\.\d)?)\s*(?:-?\s?(?:foot|feet|ft\.?)|['’′])\s*(?:\+\s*)?(?:high\s+|tall\s+)?ceilings?\b/i) ??
    first(text, /ceilings?\s+(?:heights?\s+)?(?:of\s+|reaching\s+|up\s+to\s+)?(?:nearly\s+|over\s+)?(\d{1,2}(?:\.\d)?)\s*(?:foot|feet|ft|['’′])/i);
  if (m) {
    const v = Number(m[1]);
    if (v >= 7 && v <= 30) out.ceilingFt = { value: v, quote: quoteAround(text, m.index, m[0].length) };
  }

  // Condition: a needs-work phrase wins over a renovated one, because sellers rarely undersell.
  const needs = first(
    text,
    /\b(needs?\s+(?:some\s+)?(?:work|updating|renovation|TLC)|\bTLC\b|estate\s+condition|original\s+condition|bring\s+your\s+(?:architect|contractor|designer)|(?:gut\s+)?renovation\s+opportunity|opportunity\s+to\s+(?:renovate|customize|create)|sold\s+as[-\s]is|handyman\s+special|blank\s+canvas)/i,
  );
  const renovated = first(
    text,
    /\b((?:newly|recently|fully|gut|completely|beautifully|meticulously|impeccably)[-\s]+renovated|renovated\s+in\s+20[12]\d|mint\s+condition|move[-\s]in\s+ready|brand[-\s]new\s+(?:kitchen|renovation))/i,
  );
  if (needs) out.condition = { value: "needs_work", quote: quoteAround(text, needs.index, needs[0].length) };
  else if (renovated) out.condition = { value: "renovated", quote: quoteAround(text, renovated.index, renovated[0].length) };

  const FEATURES: [string, RegExp][] = [
    ["Washer/dryer in the unit", /washer\s*(?:\/|and|&)\s*dryer|\bW\/D\b|in[-\s]unit\s+laundry/i],
    ["Keyed elevator into the unit", /keyed\s+elevator|elevator\s+(?:opens|opening)\s+(?:directly\s+)?into|direct\s+elevator\s+access|private\s+elevator\s+landing/i],
    ["Full-time doorman", /(?:full[-\s]time|24[-\s]?(?:hour|hr)|24\/7)\s+(?:attended\s+)?(?:doorman|concierge|door\s+staff)/i],
    ["Virtual doorman", /virtual\s+doorman/i],
    ["Central air", /central\s+(?:air|a\/?c|heating\s+and\s+(?:air|cooling))|\bCAC\b/i],
    ["Water views", /(?:river|water|hudson|harbor|east\s+river)\s+views?/i],
    ["Wood-burning fireplace", /wood[-\s]burning\s+fireplace/i],
    ["Private storage", /private\s+storage|storage\s+unit\s+(?:included|conveys)|deeded\s+storage/i],
    ["Walk-up", /walk[-\s]?up/i],
  ];
  for (const [label, re] of FEATURES) {
    const f = first(text, re);
    if (f) out.features.push({ value: label, quote: quoteAround(text, f.index, f[0].length) });
  }
  return out;
}

/** True when nothing was read, so the page can say so instead of showing an empty list. */
export function nothingStated(s: Stated): boolean {
  return !s.commonCharges && !s.taxes && !s.sqft && !s.beds && !s.baths && !s.outdoor && !s.exposures && !s.ceilingFt && !s.condition && s.features.length === 0;
}
