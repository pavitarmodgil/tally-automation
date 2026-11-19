# Deployment Guide — Tally Automation

> Status 2026-11-20: **not deployed.** Current setup is a local prototype exposed through ngrok. This guide documents how to run it correctly today and the two production options. Production steps marked 🔒 need the owner's explicit approval (cost, external accounts, or public exposure).

## 1. The constraint that shapes everything

TallyPrime is a Windows desktop app. Its XML/HTTP server (enabled in Tally under *F12 → Advanced Configuration*, port 9000) listens on the PC and **has no authentication**. It must never be reachable from the internet. Whatever we deploy, the component that talks to Tally has to run on that PC or on its LAN.

## 2. Running locally (today)

Prerequisites: Node 20+ (verified with Node 24.14), a MongoDB Atlas cluster with **this machine's IP on the Network Access allowlist**, TallyPrime with the HTTP server on port 9000 and a company whose ledger/stock item names match the data.

```powershell
cd backend
copy .env.example .env    # then fill in values (see table below)
npm install
node src/seed.js          # first time only: loads data/customers.json and data/items.json
node server.js            # must be started from backend/ until H1 is fixed
```

```powershell
cd frontend
npm install
npx vite                  # must be started from frontend/ until H1 is fixed
```

Known issue: `.claude/launch.json` starts both from the repo root and is broken (backend can't find `.env`; Vite serves 404). Tracked as H1.

## 3. Environment variables (backend)

| Variable | Required | Purpose | Notes |
|---|---|---|---|
| `MONGO_URI` | yes | Atlas connection string | Secret. Rotate the DB user password before production. |
| `PORT` | no | API port (default 5000) | Hosts usually inject this |
| `ADMIN_PASSWORD_HASH` | yes | bcrypt hash of the admin password | Generate: `node -e "require('bcrypt').hash('…',10).then(console.log)"` |
| `JWT_SECRET` | yes | Signs admin tokens | ≥ 32 random bytes |
| `TWILIO_ACCOUNT_SID` | yes (bot) | Twilio account | Secret |
| `TWILIO_AUTH_TOKEN` | yes (bot) | Twilio auth + webhook signature check (C3) | Secret |
| `TWILIO_WHATSAPP_NUMBER` | yes (bot) | Sender, e.g. `whatsapp:+14155238886` (sandbox) | |
| `FRONTEND_URL` | yes | CORS origin + base for order links | No trailing slash |
| `TALLY_URL` | yes | Tally HTTP server, default `http://localhost:9000` | LAN only |
| `TALLY_DATE` | EDU only | Fixed voucher date for TallyPrime EDU | Becomes a Settings option (H2) |
| `PUBLIC_BASE_URL` | after C3 | Exact public URL Twilio calls, for signature validation | planned |

Secrets live only in `.env` (git-ignored, confirmed never committed) or the host's secret store.

## 4. Production options

### Option A — Everything on the Tally PC + a stable tunnel (lowest cost)

```
Internet ──► Cloudflare Tunnel (fixed hostname) ──► Express :5000 (serves API + built frontend) ──► Tally :9000
                                                    └─► MongoDB Atlas
```
- Run Express as a Windows service (e.g. NSSM or `pm2` with startup) serving `frontend/dist` (after C7).
- Use a named Cloudflare Tunnel or a paid ngrok domain so the URL never changes. 🔒 (external account; a custom domain may cost money)
- **Downside:** customers can't open order links when the PC is off or offline.

### Option B — Cloud app + Tally Bridge agent (recommended)

```
Customers / Twilio ──► Cloud host: Express API + static frontend ──► MongoDB Atlas
                                  ▲   (queue of approved vouchers)
                                  │  outbound HTTPS only (poll every ~15 s)
                       Tally PC: Bridge agent ──► Tally :9000
```
- Customers can order 24/7; vouchers sync whenever the Tally PC is on. No inbound ports on the PC.
- The bridge authenticates with its own API key, claims queued vouchers, posts them to Tally, reports the result (reuses C4's claim logic).
- Hosting candidates: **Render** or **Railway** web service for the API (choose an always-on instance — Twilio webhooks time out if the service is cold-starting), frontend served by the same service or by **Vercel/Cloudflare Pages**. Confirm current pricing at decision time. 🔒
- Extra work: F1 (bridge agent, ~1–2 days) — also the strongest architecture talking point for interviews.

### Comparison

| | Option A | Option B |
|---|---|---|
| Works when Tally PC is off | ❌ | ✅ (sync later) |
| Inbound exposure of the PC | Tunnel to Express | None |
| Monthly cost | ~0 + optional domain | Small always-on instance + optional domain |
| Extra build effort | Low | Bridge agent (F1) |
| Portfolio value | Medium | High |

## 5. Production checklist (both options)

- [ ] C1–C8 complete and tested
- [ ] `NODE_ENV=production`; required env validated at boot (H1)
- [ ] Frontend built and served by Express or static host (C7); Vite dev server never public
- [ ] `trust proxy` set to the host's exact hop count (H10)
- [ ] Twilio webhook URL set to `https://<host>/whatsapp/incoming`; signature validation on (C3)
- [ ] Atlas: dedicated DB user with least privilege; network access limited to host egress IPs where the host supports static IPs
- [ ] Rotate Mongo password, JWT secret, admin password for production
- [ ] HTTPS everywhere; `helmet` headers (M10)
- [ ] Logs: structured, PII-masked (M9); host log retention configured
- [ ] Uptime check on `/ready` (H8)
- [ ] Backups: Atlas backups or scheduled `mongodump` 🔒 (may cost)
- [ ] Smoke test after deploy: WhatsApp "order" → link → place order → admin sees it → send to Tally → voucher visible in Tally → customer notified

## 6. Live URL

Not deployed. Record the production URL here after an approved deployment and a passing smoke test.
