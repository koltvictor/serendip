/**
 * Plain-language explanations shown on hover (tap on a phone). One place, so every page says the same thing.
 * Examples use a $2M apartment; no live figures here, so nothing goes stale.
 */
export const GLOSSARY = {
  estimate:
    "Our best guess at what this unit would sell for today, worked out from what units in the same building actually sold for.",
  price_per_sqft: "Price divided by the unit's size. It lets you compare units of different sizes fairly.",
  likely_range:
    "Where the sale price is likely to land. On past sales, 8 in 10 real prices fell inside a range like this.",
  confidence:
    "How well the building's recent sales agree with each other. High means five or more similar recent sales that agree closely. Rough means the building rarely sells.",
  rough:
    "This building rarely sells, so the estimate leans on its own sales over ten years. Rough estimates miss by more, so a listing needs a bigger discount before it counts as cheap.",
  typical_miss:
    "How far off our estimates usually are. Line up every miss from smallest to largest and this is the middle one. If it's 9%, a typical estimate for a $2M apartment is off by about $180K, up or down.",
  within_10:
    "The share of estimates that landed within 10% of the real sale price. For a $2M sale, that means the estimate was somewhere between $1.8M and $2.2M.",
  within_5: "The same as within 10%, but tighter: for a $2M sale, an estimate between $1.9M and $2.1M.",
  leans:
    "Whether estimates tend to come out too high or too low. Even means no tilt. '3% high' means they typically land 3% above the real price, which makes listings there look a little cheaper than they are.",
  has_estimate: "How often the system had enough sales in the building to make an estimate at all.",
  range_holds: "How often the real sale price landed inside the estimate's likely range, on past sales.",
  sales_tested: "How many real past sales this row is based on. A small number means a less reliable row.",
  cheap_bar:
    "How far below its estimate a listing must be priced before we call it cheap. It's 1.5 times the typical miss, so the estimate's own error can't create a fake bargain.",
  typical_psf:
    "The middle price per square foot of the building's resales over the last two years. Developer sales are left out. Shown once there are at least three resales.",
  sales_3y:
    "Recorded sales in the last three years that count toward estimates. Family transfers, token prices and the like are left out.",
  last_sale: "The most recent sale that counts toward estimates.",
  units: "Apartments in the building, from the city's tax records. Shops, offices and parking spaces are left out.",
  built: "The year the building went up, from the city's records.",
  counts:
    "Whether this sale is used to estimate other units. 'Yes, less' means it counts at a lower weight, because developers price new units differently from owners.",
  why: "Why a sale was set aside or marked, from the city's deed records or from one of our flags.",
  psf_then: "What that sale worked out to per square foot, on the day it closed.",
  adjusted_psf:
    "That sale's price per square foot, adjusted to this unit: for its floor, its size and how prices in the neighborhood have moved since.",
  counts_for: "How much weight that sale carries in this estimate. Recent sales of a similar size count most.",
  signals:
    "Things in the city's records that have tended to come before a below-estimate sale, such as an unpaid common-charge lien or an owner who has held the unit for decades.",
  sold_below_by: "How far below its estimate the typical sale with this signal closed.",
  sold_10_below:
    "The share of past sales that closed at least 10% below their estimate. Compare it with the all-resales row: higher means the signal points toward bargains.",
  grid: "Each cell is a unit, laid out by floor and line. The number is its estimated price per square foot. Darker means pricier than the building's typical unit.",
  emails: "Every email sent or forwarded to in@serendip.gallery. Listing alerts are read from here.",
  mail_checked: "When the system last looked for new email. It checks every five minutes.",
  backup: "The database is copied to off-site storage every night, so nothing is lost if the server fails.",
  flags: "Estimates or sales one of us thinks are off. Anyone can flag from a unit or building page.",
} as const;

export type Term = keyof typeof GLOSSARY;
