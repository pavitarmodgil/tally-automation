# Deployment guide

> **Status 2026-11-20: not deployed.** Everything below is ready to use, but choosing a host, creating accounts and pointing a domain are owner actions (`docs/OWNER_CHECKLIST.md`). Steps marked 🔒 cost money, create an external account, or expose something publicly.

## 1. The constraint that shapes everything

TallyPrime is a Windows desktop app. Its HTTP server (port 9000) has **no authentication** and must never be reachable from the internet. So the piece that talks to Tally runs on the Tally PC or its LAN, and that choice gives two transports:

| Transport | Where the app runs | How vouchers reach Tally |
|---|---|---|
| `bridge` (recommended) | Any cloud host | The **Tally Bridge** on the Tally PC polls the app over HTTPS and posts to `127.0.0.1:9000`. No inbound port on the office network. Customers can order 24/7; vouchers sync whenever the PC is on. |
| `direct` | On the Tally PC (or its LAN), published through a tunnel | The app posts to `TALLY_URL` itself, under a database lock. Cheapest, but the shop is down whenever that PC is off. |

And two accounting modes:

| `ACCOUNTING_MODE` | Meaning |
|---|---|
| `tally` | Approved invoices and confirmed receipts are posted to TallyPrime (either transport) |
| `none` | No Tally; the app's invoices are final. Bridge and transport settings are ignored. |

Both are initial values; the mode can be changed later in Settings → Accounting.

## 2. Try it first: `npm run demo`

No accounts, no `.env`, nothing leaves the machine:

```powershell
npm install
npm run demo
```

It starts an in-memory MongoDB, a fake TallyPrime, the WhatsApp simulator and fictional data, then prints the admin logins and a customer link (http://localhost:4000). Node 24 is required.

## 3. Environment variables

Validated at start. The process exits listing every problem. In development they are read from the repo-root `.env` (copy `.env.example`); on a host, set them in its secret store.

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `NODE_ENV` | yes in prod | `development` | `production` turns on HSTS and Secure cookies, and refuses demo mode and the simulator |
| `PORT`, `HOST` | no | `4000`, `0.0.0.0` | Listen address |
| `PUBLIC_BASE_URL` | yes | — | Public URL (must be `https://` in production): order links, invoice links, CSRF origin |
| `ALLOWED_ORIGINS` | no | — | Extra origins allowed to make state-changing requests (comma-separated) |
| `TRUST_PROXY_HOPS` | yes behind a proxy | `0` | Number of reverse proxies (Render/Railway/Fly: `1`). Rate limits and lockout use the real client IP from this. |
| `MONGO_URI` | yes | — | MongoDB **replica set** (Atlas clusters are); transactions are required. **Secret.** |
| `MONGO_DB_NAME` | no | `tally_automation` | A new database; the legacy one is never touched |
| `APP_SECRET` | yes | — | 32+ random characters; signs invoice links. **Secret.** Generate with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"` |
| `LOG_LEVEL` | no | `info` | `fatal`…`trace`, `silent` |
| `ACCOUNTING_MODE` | no | `tally` | `tally` or `none` (initial value) |
| `TALLY_TRANSPORT` | no | `bridge` | `bridge` or `direct` |
| `RATE_LIMIT_STORE` | no | `memory` | `memory` for one instance; `mongo` when more than one instance runs, so every instance shares the rate-limit counters (collection `rateLimits`) |
| `TALLY_URL` | direct only | `http://127.0.0.1:9000` | Tally's HTTP server, as seen from the app |
| `WHATSAPP_PROVIDER` | no | `disabled` | `meta`, `disabled`, or `simulator` (development only); `twilio` is not built in v1 |
| `WHATSAPP_GRAPH_VERSION` | no | `v26.0` | Meta Graph API version |
| `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` | with `meta` | — | `docs/WHATSAPP.md`. Token and app secret are **secrets**. |
| `DEMO_MODE` | no | `false` | Refused in production |
| `WEB_DIST_DIR` | no | `apps/web/dist` | Built web app to serve |
| `WHATSAPP_RECORD_DIR` | no | — | Pilot only: keep one redacted copy of each kind of real webhook payload as a test fixture (`docs/WHATSAPP.md`); also `--record <dir>` |
| `SCHEDULER_INTERVAL_MS` | no | `30000` | Background jobs (lease expiry, reminders, direct sync); `0` turns them off |

The bridge has its own four variables (`BRIDGE_API_URL`, `BRIDGE_KEY`, `TALLY_URL`, `BRIDGE_POLL_MS`) in `.env` on the Tally PC (`docs/ACCOUNTING_INTEGRATION.md`).

## 4. Option B (recommended): cloud app + Tally Bridge

```
Customers ─┐                     ┌────────────── Cloud host ──────────────┐
Meta ──────┼── HTTPS ──────────► │ one container: API + built web app      │ ──► MongoDB Atlas
Staff ─────┘                     └─────────────────────▲──────────────────┘
                                                       │ outbound HTTPS poll (bridge key)
                                 Tally PC: Tally Bridge ──► TallyPrime 127.0.0.1:9000
```

### Container image

`Dockerfile` (repo root) builds in three stages:

1. Install all dependencies.
2. Build the web app.
3. Runtime: Node 24 Alpine with only the API's production dependencies (~49 MB `node_modules`), the API and package sources, the built web app, and `tools/create-user.ts` + `tools/migrate-legacy.ts`.

It runs as the `node` user, exposes 4000, and has a `HEALTHCHECK` on `/health`.

```powershell
docker build -t tally-automation .
docker run --env-file .env -p 4000:4000 tally-automation
```

The image has not been built in a real Docker engine yet (none on the dev PC). Its stages were rehearsed without Docker: a clean `npm ci` plus the web build, and the runtime install booted in production mode (`docs/FINAL_STATUS.md`). The CI workflow's `docker` job builds the image on every push and checks it against a MongoDB service container: `/health`, `/ready` (db true), the SPA, a non-root user, `create-user`, and the HEALTHCHECK reaching "healthy". It first runs when the branch is pushed.

### Render (example Blueprint) 🔒

`render.yaml` describes one Docker web service:

- health check on `/ready`, auto-deploy off;
- `APP_SECRET` generated by Render;
- secrets (`MONGO_URI`, `PUBLIC_BASE_URL`, WhatsApp values) set in the dashboard (`sync: false`);
- `TRUST_PROXY_HOPS=1`.

Use an always-on instance type: Meta's webhooks and the bridge expect the app to answer promptly. Check the current plans and prices at decision time.

Other hosts work the same way: any service that runs a Dockerfile, sets environment variables and terminates HTTPS (Railway, Fly.io, a VPS with Caddy). Set `TRUST_PROXY_HOPS` to the number of proxies in front of the app.

### After the app is up

1. `https://<host>/ready` → `{"status":"ready","db":true}`.
2. Create the first owner. Open `https://<host>/admin`: with no accounts yet it shows **Set up Tally Automation**. The setup code is in the app's log, on the line that starts `First-run setup` (it is derived from `APP_SECRET`, so it is the same on every instance and restart, and it stops working once an owner exists). Or, without the browser: `node tools/create-user.ts --username <you> --name "<Name>" --role owner` from a machine whose `.env` points at the production database, or inside the container.
3. Follow the **Set up** checklist that opens next: business details, Tally (create the bridge key, install the bridge on the Tally PC, `docs/ACCOUNTING_INTEGRATION.md`), catalog and customers (Import from Tally or CSV), staff accounts, and a WhatsApp test message (`docs/WHATSAPP.md`). Each step turns green by itself; the Inbox shows a reminder until you press **Finish setup**. It stays reachable from Settings → Setup checklist.
4. Settings: invoicing, collections (UPI) and the rest of accounting.

To try the first-run flow without a server: `npm run demo -- --fresh` starts the offline demo with no data and prints the setup code.

## 5. Option A: everything on the Tally PC + a tunnel (lowest cost)

```
Internet ──► named tunnel (fixed hostname) ──► app :4000 on the Tally PC ──► TallyPrime 127.0.0.1:9000
                                                 └──► MongoDB Atlas
```

- Install Node 24 on the Tally PC, clone the repo, `npm ci`, `npm run build`, then run `node apps/api/src/main.ts` as a Windows service (NSSM, as for the bridge).
- Set `TALLY_TRANSPORT=direct` and `TALLY_URL=http://127.0.0.1:9000`.
- Publish it through a **named** tunnel with a fixed hostname (for example Cloudflare Tunnel) 🔒, and set `PUBLIC_BASE_URL` to that hostname and `TRUST_PROXY_HOPS=1`.
- **Downside:** customers can't open order links, and WhatsApp replies fail, whenever the PC is off or offline.

| | Option A (direct) | Option B (bridge) |
|---|---|---|
| Works when the Tally PC is off | No | Yes (sync later) |
| Inbound exposure of the office | A tunnel to the app | None |
| Monthly cost | ~0 (+ optional domain) | A small always-on instance (+ optional domain) |
| Moving parts | One process | App + bridge |

## 6. Production checklist

- [ ] `NODE_ENV=production`, `https://` `PUBLIC_BASE_URL`, a new random `APP_SECRET`, the right `TRUST_PROXY_HOPS`.
- [ ] Atlas: a dedicated database user with least privilege; network access limited to the host's egress IPs where the host offers static IPs; password rotated (`docs/OWNER_CHECKLIST.md` §1).
- [ ] Backups: Atlas backups or a scheduled `mongodump`, and one restore drill ([Backups](BACKUPS.md)) 🔒 (may cost).
- [ ] Uptime check on `/ready`.
- [ ] Log retention on the host (logs are JSON on stdout, PII masked).
- [ ] Bridge installed as a service; the Accounting sync page shows "Tally connected".
- [ ] Meta webhook pointing at `https://<host>/api/webhooks/whatsapp`; templates approved.
- [ ] Smoke test: WhatsApp "hi" → New order → place → admin approve → "In Tally" → voucher in Tally's Day Book → customer gets the invoice → record a receipt → it syncs too.

## 7. Updating

- **App:** deploy a new image (or `git pull && npm ci && npm run build` and restart for option A). Index creation and settings defaults run at start; there are no manual migrations in v1.
- **Bridge:** re-package, replace the folder on the Tally PC (keep `.env`), restart the service.

## 8. Live URL

Not deployed. Record the production URL here after an approved deployment and a passing smoke test.
