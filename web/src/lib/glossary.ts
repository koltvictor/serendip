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
    "How far below its estimate a listing must be priced before we call it cheap: far enough that, among past resales of units like it, our estimate was that far too high fewer than 1 time in 20. Harder units (penthouses, very large units, buildings with few sales) need a bigger discount.",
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
  asking: "The price on the listing now. If it has been cut, the earlier price shows underneath.",
  against_estimate:
    "How far the asking price sits below or above our estimate for the unit, as a share of the estimate. A $2M estimate with a $1.8M ask is 10% below.",
  verdict:
    "Cheap: far enough below the estimate that past estimates for units like it were that far too high fewer than 1 time in 20 (the bar on the Accuracy page). Close: within a fifth of that bar. Too close to call: below the estimate, but by an amount our own error often explains, so it could be underpriced or our estimate could be high.",
  no_estimate_building:
    "The city's tax records don't list this building's apartments as condo units yet. Usually it's a new development or conversion still selling its first units, or a co-op. With no past sales there is nothing to compare against.",
  no_estimate:
    "The building is in our records, but this unit can't be estimated: its number isn't in the city's records, or the building has too few recent sales.",
  listed: "When the first alert for this listing arrived. Days on the market count from here.",
  sites: "Which saved-search alerts have shown this listing. Each link opens the listing on that site.",
  sold: "Listings whose unit had a deed or a city sale recorded after it was listed. Deeds show up within days of closing; the city's sale list follows weeks later with the checked price.",
  sold_vs_asking:
    "How far the sale price came in below or above the asking price on the day it sold. This is what the deal math will assume we can negotiate.",
  sold_vs_estimate:
    "The sale price against our estimate while the unit was listed. The estimate is saved at listing time, because once the sale is recorded the live estimate includes it.",
  days_on_market: "From the first alert to the deed (sold) or to the last alert (withdrawn). The middle one is shown.",
  withdrawn:
    "Still showing as for sale, but no new alert and no recorded sale for the number of days in Settings (135 to start), or a site said it came off the market.",
  for_sale_now: "Listings from your saved searches still on the market, as far as the alerts show.",
  new_this_week: "Listings whose first alert arrived in the last seven days.",
  grid: "Each cell is a unit, laid out by floor and line. The number is its estimated price per square foot. Darker means pricier than the building's typical unit.",
  emails: "Every email sent or forwarded to in@serendip.gallery. Listing alerts are read from here.",
  read_as:
    "What the listing reader found in this email: listings, an account or marketing email, or mail from a site it doesn't read yet. 'Couldn't read' means it looked like an alert but no listing could be read.",
  mail_checked: "When the system last looked for new email. It checks every five minutes.",
  backup: "The database is copied to off-site storage every night, so nothing is lost if the server fails.",
  flags: "Estimates or sales one of us thinks are off. Anyone can flag from a unit or building page.",
  deal_profit:
    "What's left after selling at the renovated value and paying for everything: the price, the buyer's taxes and fees, the work, the months of taxes and common charges, and the seller's commission and transfer taxes.",
  deal_margin:
    "The profit as a share of everything put in. A $300K profit on $2M put in is 15%. The bar in Settings is 15% and $250K; a deal has to clear both.",
  deal_verdict:
    "Clears the bar: profit and share both at or above the bar in Settings. Close: both within a fifth of it. Can't tell yet: a figure the math needs is missing, usually the unit's size.",
  deal_downside:
    "The same deal if our estimate is as far too high as it was 1 time in 10 for units like this. If this is still positive, all but the worst estimating errors leave the deal making money.",
  renovated_value:
    "Today's estimate plus what the work usually adds (Settings), but never above the building's top recent price per square foot: renovating past what the building sells for rarely pays back.",
  mansion_tax:
    "A state tax the buyer pays on homes of $1M or more: 1% up to $2M, 1.25% to $3M, 1.5% to $5M, more above. It's on the whole price, so $1.99M and $2M differ by more than the extra dollar.",
  transfer_taxes:
    "Taxes the seller pays: the city's 1.425% and the state's 0.4% (0.65% from $3M). On a $2M sale that's $36,500.",
  surcharge:
    "A yearly city tax on condos the city values at $1M or more that are nobody's home on January 5: 4% of the city's value up to $3M, then 5.25%, then 6.5%. The city's value is usually far below the price. A tenant living there counts as a home.",
  carrying:
    "Taxes and common charges for every month we own it before the sale closes: the work plus the time to sell. A loan adds interest.",
  scope:
    "How much work the deal assumes. The listing's own words set it when they say renovated or needs work; you can pick one. Costs per square foot and months are in Settings.",
  listing_details:
    "Paste the description and facts from a listing page. Serendip reads only what the listing states (common charges, taxes, size, rooms, condition, outdoor space) and shows the words it read.",
  checks:
    "What a buyer's lawyer would look up about the building, from city records, refreshed weekly. Watch means it could cost money or limit the deal.",
  facade_check:
    "Buildings over six floors file a facade inspection every five years. Safe, safe with repairs due, or unsafe. Unsafe means a sidewalk shed and repairs, often paid with a special assessment.",
  dob_check:
    "Open Buildings Department violations. Many decades-old ones were never formally closed, so only the last five years count toward the level.",
  ecb_check: "Penalties from Buildings Department violations heard at the city's tribunal: open cases and what's still owed.",
  ll97:
    "Local Law 97 caps the emissions of buildings over 25,000 sq ft, with a stricter cap from 2030; over it, the fine is $268 a ton a year. Worked out from the building's own energy report with the law's own factors. Owners pay it through common charges.",
  flood: "FEMA's maps of the area with a 1% chance of flooding in any year: the 2007 map in force and the 2015 preliminary one that will replace it.",
  landmark:
    "A landmark or a building in a historic district needs Landmarks Commission approval for changes to the outside, windows included. It also keeps the street from changing much.",
  dev_room:
    "Lots on the same block where zoning allows far more floor space than is built: a taller building could go up next door. Condos, landmarks and historic districts are left out.",
  unit_taxes:
    "The city's taxable value times the condo tax rate. The condo abatement, which only owners who live there get, is left out, since we'd be buying to renovate, sell or rent.",
  tax_break:
    "421-a, J-51 and similar programs cut a unit's taxes for a set number of years and phase out before they end. Taxes then rise, and buyers price that in.",
} as const;

export type Term = keyof typeof GLOSSARY;
