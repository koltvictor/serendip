# Serendip

Private deal engine for the three of us. Version 1 finds downtown Manhattan condos whose net profit clears the bar, and grades its own predictions against recorded sales. The spec lives in the "NYC deal engine: version 1 build spec" doc.

**Phase 0** signs you in, archives every email sent to `in@serendip.gallery`, backs up the database nightly, and shows the system's health.

**Phase 1** loads city records for the five neighborhoods every Sunday, cleans them, values every condo unit from same-building sales, and grades that valuation against recorded sales (Buildings and Accuracy pages).

## Layout

| Folder | What it is |
| --- | --- |
| `web/` | Next.js app: sign-in, Brief, Inbox, Settings |
| `worker/` | Python worker: migrations, email intake, nightly backups, housekeeping |
| `email-worker/` | Cloudflare Email Worker: stores mail sent to `in@serendip.gallery` in R2 |
| `db/migrations/` | Plain SQL, applied in order by the worker |
| `compose.yaml`, `Caddyfile` | The production stack on the droplet |
| `deploy/bootstrap.sh` | One-time droplet setup |
| `.github/workflows/deploy.yml` | Every push to `main` tests, builds the images and ships them to the droplet |

## Run it locally

Uses the Homebrew Postgres you already run for Verso.

```sh
cd ~/Projects/serendip
cp .env.example .env
ln -s ../.env web/.env.local
createdb serendip

# worker
python3 -m venv worker/.venv
worker/.venv/bin/pip install -r worker/requirements-dev.txt
set -a; source .env; set +a
(cd worker && .venv/bin/python -m serendip.migrate)
(cd worker && .venv/bin/python -m serendip.inject tests/fixtures/streeteasy_alert.eml && .venv/bin/python -m serendip.main once intake)

# web (sign-in links print in this terminal)
cd web && pnpm install && pnpm dev
```

Open http://localhost:3000, enter your email, and open the link printed in the terminal.

Run a single job any time: `python -m serendip.main once intake|backup|housekeeping`.

## Deploy (one time)

1. **R2 bucket and email worker** (from `email-worker/`):
   `pnpm install && pnpm exec wrangler login && pnpm exec wrangler r2 bucket create serendip-archive && pnpm exec wrangler deploy`
2. **R2 API token:** Cloudflare → R2 → Manage API tokens → Create, with Object Read & Write on `serendip-archive`. Keep the account ID, access key ID and secret.
3. **Email Routing:** serendip.gallery → Email → Email Routing → Enable. Then Routing rules → Create address `in` → Action "Send to a Worker" → `serendip-email`.
4. **Resend:** add the domain `serendip.gallery`, let it configure Cloudflare DNS, and create an API key with sending access.
5. **Droplet:** Ubuntu 24.04, 2 vCPU / 4 GB, with your Mac's SSH key. Copy `deploy/bootstrap.sh` over and run it.
6. **DNS:** an `A` record for `serendip.gallery` pointing at the droplet (proxied), and `www` as a CNAME to `serendip.gallery` (proxied). Set SSL/TLS mode to **Full (strict)**.
7. **Origin certificate:** SSL/TLS → Origin Server → Create certificate for `serendip.gallery` and `*.serendip.gallery`. Put the certificate in `/opt/serendip/certs/origin.pem` and the key in `/opt/serendip/certs/origin.key` on the droplet.
8. **`/opt/serendip/.env` on the droplet:** copy `.env.example`, then set `APP_URL=https://serendip.gallery`, `STORAGE_BACKEND=r2`, the R2 values, `RESEND_API_KEY`, and `POSTGRES_PASSWORD` (`openssl rand -hex 24`).
9. **GitHub secrets:** `DROPLET_HOST` (the droplet's IP) and `DROPLET_SSH_KEY` (a private key whose public half is in the droplet's `/root/.ssh/authorized_keys`).
10. **Push to `main`.** Actions builds both images, ships them, starts the stack and checks `/api/health`.

## Phase 0 gate

- Sign in at https://serendip.gallery with a magic link.
- Forward any email to `in@serendip.gallery`. Within five minutes it appears under Inbox, and the original downloads.

## City records and valuation (Phase 1)

Sources, all on NYC Open Data (data.cityofnewyork.us): DOF annualized and rolling sales, DOF property values (each condo unit's square footage and assessed value), and ACRIS deeds, lots and parties.

- **Scope:** condo units in DOF's TriBeCa, SoHo, Greenwich Village-West, Greenwich Village-Central, Financial and Southbridge neighborhoods, each limited to its own 2020 neighborhood areas, which keeps Battery Park City out. NoHo sits inside Greenwich Village-Central; Southbridge is the Seaport blocks, shown as part of the Financial District. Condop apartments wait for listing data: public records have no square footage or deeds for them.
- **Cleaning:** sales are excluded for a nominal price, a partial interest, a deed covering several lots, a correction deed, the same party on both sides, a foreclosure, or a price outside 40–250% of the building's median $/sf. Developer and executor sales are kept and flagged.
- **Privacy:** party names and addresses are reduced to flags on the way in and never stored.
- **Valuation:** same-building comparables, weighted by recency and similarity, read two ways ($/sf with floor and size adjustments, and price relative to the city's assessed value) and averaged. Fewer than 3 recent comparables means no score.
- **Backtest:** every resale since 2023 is predicted with what was public 120 days before it closed. Results are on the Accuracy page.
- **Rough estimates:** a unit whose building lacks enough recent sales gets a rough estimate from the building's own sales over ten years, normalized for floor, size and the neighborhood index and pulled slightly toward the neighborhood's typical level. Buildings with no sales in ten years get none: similar-building estimates tested no better than the neighborhood average. Rough estimates are graded, ranged and thresholded separately (typical miss about 12%; their cheap bar is about 34% below estimate).
- **Outlier filter:** comparables more than three spreads from the center are dropped, with the spread never taken as narrower than 0.05 in log $/sf; without that floor, two near-identical sales could empty a busy building's comparables.
- **Signals:** each unit's recorded history (market deeds since 2003, common-charge liens and releases from the last seven years, mortgages from the last twelve) is kept as dates only in `unit_events`; owners are kept as a kind (individual, trust, company), never a name. Weekly signals: an open common-charge lien (no release after it, under six years old; counted per building, since several suggest the building's own finances are weak), long-held (15+ years, no mortgage in 10+, owned by an individual or trust), and probably never sold by the developer (company-owned, no recorded sale, building 4+ years old). Every valuation run grades each signal against past resales as it stood four months before closing.
- **Keys:** estimates and flags are keyed by subject kind and id (condo units: `unit` + BBL; recorded sales: `sale` + id), like facts, so other asset categories can reuse them. Accuracy runs carry a category.
- **Addresses:** every address the city uses for a building is kept (`buildings.addresses`), with DOF's truncated and abbreviated spellings repaired; search and listing matching compare them with `address_key()`.
- **Kinds of unit, ranges and the cheap bar (v1.4):** each estimate is sorted into a kind: ordinary, one or two-plus hard traits (top floor or penthouse, 2,600 sq ft or more, under 10 sales to compare, the Villages), rough, or rough from few sales. Per kind, the backtest sets the likely range (80% of resales inside), the cheap bar (a resale landed that far below its estimate only 1 time in 20, setting `list_a_alarm_rate`), and the deal's downside (1 time in 10). Until December 2026 the bar was 1.5 times the typical miss, which would have let about 1 in 8 fairly priced listings in our range through on our error alone.
- **Final exam:** resales from April 2026 on are graded separately and never used to choose how estimates are made; an engine change stays only if it holds up there too. The accuracy run also calibrates on the earlier sales alone and reports how the exam fared (December 2026: 6.8% false bargains against the 5% aim, 78% inside the range against 80%).
- **Floors and penthouses (v1.4):** "PH53G" is floor 53, "5-E" floor 5, "36M/N" floor 36; a penthouse with no floor in its name ("PH", "PHA") goes on the building's top floor. The fit adds a top-floor premium (about 10%) and a separate size slope above 2,600 sq ft. Together: typical miss 8.33% to 8.26% on the earlier sales, 8.86% to 8.77% on the exam; rough estimates 12.1% to 11.2% and 14.4% to 13.9%. Pulling rough estimates toward same-era buildings instead of the neighborhood made them worse and was dropped.
- **Machine-learning challenger (December 2026, not adopted):** a gradient-boosted model (scikit-learn) predicting each estimate's error from 17 public features, trained on sales before April 2026. On an inner split (trained before April 2025, checked April 2025 to March 2026) it made same-building estimates worse (7.80% to 8.17%); on the exam it looked better (8.77% to 7.88%), because exam resales sold about 2.5% below their estimates and it learned to shade recent estimates down. That's market timing, not knowledge of units, and it got the timing wrong the year before. A faster price index (two or three quarters instead of four) didn't remove the exam's lean and made the earlier sales worse (8.26% to 8.70–9.43%), so the index stays at four quarters (`index_quarters`). Most of the exam's lean is likely the test's four-month gap in a softening market; live estimates use deeds recorded within weeks.
- **Failed jobs:** while a job runs, its connection holds a lock named after the run; if the process dies (a deploy restarts the worker), the scheduler marks the run stopped within 30 minutes. A failure or a stopped run is emailed to `ALERT_EMAIL` (default: the first of `OWNER_EMAILS`) through Resend, at most once a day per job. The Accuracy page shows when the city records last refreshed.
- **Checks:** after each city refresh, every building gets public checks: flood zone (FEMA 2007 and 2015 maps, from PLUTO), landmark and historic district, lots on the block with much more zoning room than is built, open DOB violations from the last five years, ECB penalties owed, the facade inspection status, and a Local Law 97 estimate from the building's latest energy report (LL84) using the law's own coefficients. Each unit gets its DOF taxable value and its 421-a / J-51 / 421-g breaks with their end years. No names are fetched, and personal exemptions are filtered out in the query. Run them alone with `once checks`.
- **Data checks:** after the checks, an audit compares sources and lists every mismatch on the Accuracy page: priced ACRIS deeds with no city sale, city prices that disagree with their deeds, units resold within 18 months at prices 25% apart, units with no usable size, buildings whose sales are more than twice apart per sq ft. Live on the page: listings more than 50% from their estimate (shown as "Check the data", never a deal), listing sizes 15% off the city's, and alerts the reader couldn't read. Run it alone with `once audit`.
- **Re-reading:** when the listing reader's version goes up, every alert an older version read or failed on is read once more on the next run, so a fixed reader repairs old listings by itself. Facts only add up and listings are rebuilt from all of them. Reader 2 reads Citysnap's single-listing alerts and CityRealty's "Listed on" date and struck-through old price, so days on the market count from the real listing date and a cut shows even when we missed the first alert.
- **StreetEasy:** saved-search alerts are read too. Every link in their HTML goes through a click tracker, so each listing's own page (`streeteasy.com/sale/<id>`) comes from the plain-text copy of the same email. Alerts that arrived before the reader existed are read on the next run.
- **Co-ops:** a listing its site calls a co-op is dropped after each read, unless city records have its building as a condo. What the alert said stays in the facts.
- **Recent deeds:** the city's sales file runs weeks behind ACRIS. A single-unit deed with a price from the last 60 days before the file's newest sale, or after it, with no city sale within 45 days, is taken as the sale (`source = 'acris_deed'`, flag `deed_only`, party and developer flags as usual). The accuracy test already counts each sale as known when its deed records, so this makes today's estimates see what the test assumes; it changed the test by nothing and today's estimates for about 11,000 units by a median 0.5%. Once the city's file has the sale, the deed sale is retired (excluded, flag `retired`). Older deeds with no city sale (mostly developer sales filed under the billing lot) stay out: used as comps they made the tuning sales worse (8.26% to 8.42%) though the final exam better (8.77% to 8.59%), which doesn't pass.
- **Outside our streets:** a listing that matches no building and is on a street none of our condos is on (a broker's blast for 355 West 39th Street that didn't name the neighborhood) is dropped the same way. A building's name in place of its street ("59 John Lofts") matches by number and street name.
- **Address repairs:** when the rules for splitting a unit from the street change (`KEY_VERSION` in `listings/store.py`), the next intake re-reads every listing's address once; a fact filed under a wrong key is copied to the right one (facts are append-only; the copy has `repaired_from`) and the wrong listing goes.
- **Forwards, broker emails and site newsletters (AI reader):** mail from no listing site (a forward or a broker's blast), and a listing site's own newsletters that its alert reader doesn't know (CityRealty's daily update, StreetEasy's recommendations), are read by Claude (`claude-haiku-5-5`, JSON-schema output) once `ANTHROPIC_API_KEY` is set: the email's text, emails attached to it and PDF attachments. It lists what's for sale or rent with the words that state it; rentals, other neighborhoods and anything failing the checks (address with a number, price and size in range) are dropped, contacts are removed from the quoted words, and co-ops go the usual way. Each email is read once, at most 25 a run and `AI_READS_PER_DAY` a day; mail that arrived before the key was set is read on the next run. Prices from the AI reader never set an estimate: they're listings like any other, checked against the estimate. Sign-in, verification and welcome emails are never sent out. Rentals are counted, not listed. If the API is down or the key or model is wrong, the reader stops for that run and tries again next run (the log gives the API's own message); an email it can't read (too many listings, a bad reply) is marked with the reason and never blocks the rest; a PDF the API refuses is left out and the text read alone.
- **Sales without an area code:** the city leaves the neighborhood area code blank on about 2–3% of sales rows; those are kept when their tax block is in scope (blocks sit inside one area). Developer sales among them are marked `no_area` and left out: mostly first sales in buildings too new to be placed, they made estimates worse (typical miss 9.06% to 9.37% on all test sales); the resales were neutral (9.06% to 9.10%) and are kept.
- **Unusual sales:** a price more than 2.5 times the building's median $/sf that its own single-unit deed confirms is marked `unusual` instead of `outlier`: a penthouse or a roof deck, not an error. It counts for its own unit only, which is then estimated from its own sales alone; as a comparable for other units it made estimates worse.
- **Repeatable test:** the neighborhood index and typical level are built from sales public before the first of each month. Until v1.3 they were cached per quarter but filled with whatever day asked first, so the same data loaded in a different order gave different estimates, and the typical miss moved by up to 0.3 points between identical runs. Smaller changes measured before that are within that wobble.
- **Deal math:** for each listing with an estimate, buy at asking (Settings can assume less), add the mansion tax, buyer's fees, the renovation by scope with the cushion, taxes and common charges for the months of work and sale, the pied-à-terre surcharge when the city's value is $1M or more, then sell at the renovated value (held to the building's 90th-percentile $/sf of recent sales) less commission and transfer taxes. Profit against the bar in Settings makes List B on the Brief. Pasted listing text (unit page) supplies common charges and condition, stated facts only; the city's pre-abatement taxes are preferred over the listing's. Tests: `cd web && pnpm test`.
- **Flags:** any of us can flag a unit's estimate (a note to review, with what the estimate said then) or a past sale. A sale flagged as not a market sale, or with wrong details, stops counting toward estimates until the flag is removed; the worker re-runs the valuation within five minutes of such a flag. Open flags are listed on the Accuracy page.

Run it now instead of waiting for Sunday (takes about 5 minutes): `docker compose exec -T worker python -m serendip.main once city`. Re-run only the valuation: `... once valuation`. An optional `SOCRATA_APP_TOKEN` in `.env` raises NYC Open Data's rate limits.

## Day to day

- **Logs:** `docker compose logs -f web worker` in `/opt/serendip`.
- **Run a job now:** `docker compose exec worker python -m serendip.main once intake`.
- **Restore a backup:** download the `.dump` from R2 (`backups/`), then
  `docker compose exec -T db pg_restore -U serendip -d serendip --clean --if-exists < serendip-YYYYMMDDTHHMMSSZ.dump`.
- **Who can send to the inbox:** `ALLOWED_SENDERS` in `email-worker/wrangler.toml`; run `pnpm exec wrangler deploy` there after changing it.
