# Serendip

Private deal engine for the three of us. Version 1 finds downtown Manhattan condos whose net profit clears the bar, and grades its own predictions against recorded sales. The spec lives in the "NYC deal engine: version 1 build spec" doc.

This is **Phase 0: the foundation**. It signs you in, archives every email sent to `in@serendip.gallery`, backs up the database nightly, and shows the system's health. Valuation starts in Phase 1.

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

## Day to day

- **Logs:** `docker compose logs -f web worker` in `/opt/serendip`.
- **Run a job now:** `docker compose exec worker python -m serendip.main once intake`.
- **Restore a backup:** download the `.dump` from R2 (`backups/`), then
  `docker compose exec -T db pg_restore -U serendip -d serendip --clean --if-exists < serendip-YYYYMMDDTHHMMSSZ.dump`.
- **Who can send to the inbox:** `ALLOWED_SENDERS` in `email-worker/wrangler.toml`; run `pnpm exec wrangler deploy` there after changing it.
