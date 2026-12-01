# Security

Threat model, the controls in place, how they are tested, and the known limits. Reviewed on 2026-11-20 against the code at the end of M9. The legacy audit findings and their resolutions are in `docs/TECHNICAL_AUDIT.md`.

## What we protect

| Asset | Why it matters |
|---|---|
| Customer data: names, phones, GSTINs, addresses, balances | Personal and business data; a leak harms customers and trust |
| Prices and the right to place orders | Wrong prices or forged orders cost money |
| Invoice numbers and vouchers in Tally | Statutory documents; gaps or duplicates create tax problems |
| Receipts and balances | Money owed and paid |
| Staff accounts, especially the owner | Full control of the above |
| Secrets: database URI, `APP_SECRET`, WhatsApp token and app secret, bridge key | Each one unlocks a whole system |

## Who might attack, and where they can reach

| Actor | Entry points |
|---|---|
| Anyone on the internet | Public pages, `/api/c/session` (link exchange), `/api/admin/login`, `/api/public/*` (signed invoice links), the WhatsApp webhook, `/health`, `/ready` |
| Someone holding a forwarded order link or a customer's phone | `/o/<token>` and the customer API |
| A customer trying to pay less or see others' data | Customer API (`/api/c/*`) |
| A staff member exceeding their role (salesman, order desk) | Admin API (`/api/admin/*`) |
| Someone who stole the bridge key | Bridge API (`/api/bridge/*`) |
| Forged WhatsApp traffic | `POST /api/webhooks/whatsapp` |
| A malicious CSV or a crafted name | Imports, and anything that ends up in XML, HTML, PDF or CSV |
| Link-preview crawlers (WhatsApp, Gmail) | `GET /o/<token>` |

## Controls

### Staff sign-in and sessions (ADR 0003)

- **Passwords:** scrypt with N=2^17, r=8, p=1 (OWASP), random salt, parameters stored with the hash. Minimum length is enforced.
- **Login:** the same answer and similar cost for an unknown user and a wrong password, so usernames can't be enumerated.
- **Lockout:** after 5 failures per user + IP, with exponential backoff from 30 s up to 15 min. Login is also rate-limited to 30 per 15 min per IP.
- **Sessions:** opaque 256-bit random tokens. Only their SHA-256 hash is stored. The cookie (`ta_s`) is `HttpOnly`, `SameSite=Lax`, and `Secure` in production. Sessions end after 12 h idle or 7 days at most.
- **Revocation:** logout revokes all of the user's sessions. A password change keeps the current session and revokes the others. Deactivating a user locks them out at once.
- **Where you're signed in:** My account lists each live session by device ("Chrome on Windows"), sign-in time, last activity and a masked address (`203.0.113.x`), and signs out one or all others. The owner can sign any user out everywhere from Users.
- **New-device alert:** each browser gets a random device cookie (`ta_d`, `HttpOnly`, path `/api/admin`, about a year). The account remembers the hashes of its last 10 devices. A sign-in from a device the account has not used before WhatsApps the owners (to the phone on their user), except on the account's very first sign-in. Recorded as `auth.new_device` in the audit log.
- **Roles:** owner, manager, order desk, salesman. Every admin route declares its permission in one registry, and a table-driven test checks every role against every route (403 exactly when the permission is missing). Salesmen see only their assigned customers' data.

Tests: `apps/api/test/auth.test.ts`.

### Customers: link exchange (ADR 0009)

- Order links carry a 256-bit random token. Only its hash is stored. They expire (7 days by default) and **exchange once** for a customer session (cookie `ta_c`, 30 days by default).
- A `GET /o/<token>` never consumes the link. Only the page's `POST` does, so WhatsApp's link-preview crawler can't burn it.
- A used link opened in another browser is refused and offers a fresh link on WhatsApp.
- Staff can revoke all of a customer's sessions.
- The customer API returns only that customer's orders, invoices and balance, and never exposes Tally names or other customers.

Tests: `apps/api/test/customer.test.ts`.

### The server is the only price authority

The client sends item IDs and quantities only. The server prices every quote and order: customer price, then list, then base, with MOQ, step, stock and minimum order value. A tampered price is ignored. A price that changed since the quote returns 409, and the customer confirms again. Orders carry an idempotency key, so a double tap places one order. Tests: "a tampered price is ignored, a changed price returns 409, retries are idempotent".

### Requests

- **CSRF:** every state-changing `/api` request needs `X-Requested-With: tally-app`, which a cross-site form can't send. If the browser sends an `Origin`, it must equal `PUBLIC_BASE_URL` (or one of `ALLOWED_ORIGINS`). Without one, `Sec-Fetch-Site` must be same-origin. Exceptions are the signed webhook and the bridge's bearer key. Cookies are also `SameSite=Lax`.
- **Headers (helmet):**
  - CSP `default-src 'self'` with no inline scripts (print documents load their stylesheet from `/api/docs/print.css`);
  - `frame-ancestors 'none'`;
  - HSTS in production;
  - no `X-Powered-By`.
- **Limits:**
  - 100 kB JSON bodies (1 MB raw for the webhook);
  - 600 requests/min per client IP on `/api`, keyed on the real client IP via `TRUST_PROXY_HOPS`. A test proves one client's lockout doesn't affect another IP.
- **Validation:** every route validates input with Zod, so objects can't be smuggled into MongoDB queries. Errors use one shape and never include internals; a 500 says "Something went wrong" with a request ID (`apps/api/test/errors.test.ts`).
- **Compression:** gzip is on for text. Pages that show secrets (a new bridge key) are shown once, behind a session and CSRF-protected POST, which limits BREACH-style attacks.

### WhatsApp webhook

- Each `POST` is verified with HMAC-SHA256 of the **raw body** using `WHATSAPP_APP_SECRET`, compared in constant time. A missing, wrong or tampered signature gets 403 and is not processed.
- The `GET` handshake echoes the challenge only for the right verify token.
- Messages are processed idempotently by message ID, so Meta's retries don't double-act.
- Free text never places an order; it only pre-fills a cart the customer must confirm.

Tests: `apps/api/test/whatsapp.test.ts`, `packages/whatsapp/test/`.

### Tally bridge

- The bridge key (`tb_…`, 256-bit) is stored as a hash. It can be rotated from Settings, which stops the old key at once. It is sent as a bearer token.
- The bridge refuses a non-HTTPS API URL except `localhost`. It needs no inbound port on the office network, and Tally's port 9000 stays on `127.0.0.1`.
- Exactly-once posting: leases, an existence check before any re-post, and an audited manual resolution (`docs/ACCOUNTING_INTEGRATION.md`).

### Output encoding

- **XML:** every value is escaped (`packages/tally`), with a dedicated test using `& < > " '` in every field.
- **HTML documents:** every value is escaped by `h()`. React escapes the SPA.
- **CSV export:** cells starting with `= + - @` (or tab/CR) are prefixed with `'` to neutralise formulas. Purely numeric cells such as `+91…` phones are exempt, and import strips the prefix again.
- **PDFs:** pdfkit with an embedded font; no HTML-to-PDF.

### Signed public links

The invoice PDF sent as a WhatsApp document uses a link signed with `APP_SECRET` (HMAC, constant-time check) that expires after 7 days. It grants that one PDF and nothing else.

### Data, logs and audit

- Logs (pino, JSON):
  - phone numbers are masked;
  - tokens, cookies, passwords and keys are redacted;
  - query strings are scrubbed;
  - raw webhook bodies and full XML are never logged at info level.
- The audit log is append-only. It records who changed what (before/after) for orders, customers, items, prices, settings, users, receipts, adjustments and manual sync resolutions, with secrets redacted.
- The database is MongoDB with transactions (invoice numbers, approvals, receipts). The new app uses a new database name and never writes to the legacy one.

### Configuration and secrets

- Configuration is validated at start, and the process exits listing every problem.
- In production it refuses: demo mode, the WhatsApp simulator, a non-HTTPS `PUBLIC_BASE_URL`, and an `APP_SECRET` under 32 characters.
- `.env` is git-ignored; `.env.example` holds placeholders only.
- Demo credentials exist only in `tools/seed-demo.ts`, and seeding is refused in production.
- `npm audit`: 0 vulnerabilities on 2026-11-20 (all dependencies, and production only). CI runs `npm audit --omit=dev` on every push.

## Review against this document (2026-11-20)

Each control above was checked in code and by its test while writing this document. Issues found in this pass and fixed:

| Finding | Fix |
|---|---|
| Out-of-stock text faded below 4.5:1 contrast (accessibility, not security) | Fixed in M8 |
| `mongodb-memory-server` (a test tool that downloads a database binary) was a production dependency of `tools` | Moved to dev dependencies; not in the production image |
| `.env.example` offered `WHATSAPP_PROVIDER=twilio`, which isn't built | Documented as not in v1; the app logs a warning and records messages as not sent |

No open issues were found in authentication, authorisation, CSRF, webhook verification, link exchange or pricing.

## Known limits

- **No second factor** for staff. Owner accounts rely on a strong password, lockout and session revocation. TOTP for owners is a sensible next step.
- **Rate limits are per process by default** (`RATE_LIMIT_STORE=memory`). With more than one instance, set `RATE_LIMIT_STORE=mongo`: every limiter (API-wide, login, setup claim, link exchange, quotes, orders, payments) then counts in MongoDB and the instances share one limit (tested with two instances on one database). If MongoDB is unreachable the limiter lets requests through and logs it. Login lockout is always stored in MongoDB.
- **Live updates are per process.** With several instances, a live-update message only reaches clients of the instance that emitted it (pages still refresh on their own actions). Live streams carry only authorised ids and labels, and pages re-fetch through the normal permission checks.
- **Order links are bearer tokens.** Whoever opens a forwarded link first gets that customer's session. Links are single-exchange and expire, and staff can revoke sessions, but a customer who forwards an unused link gives it away.
- **A customer's WhatsApp account is their identity.** Whoever controls the phone can order as them, as with any WhatsApp ordering.
- **"I've paid" is a claim, not a payment.** Staff confirm UTRs by hand; there is no payment gateway yet (ADR 0007).
- **Backups and Atlas access** are the owner's: IP allowlist, password rotation (it appeared in a log on 2026-11-20), backup policy.
- **Git history contains real customer phone numbers** from the legacy prototype. Rewriting history is an owner decision (`docs/OWNER_CHECKLIST.md` §1).
- **The Docker image has not been built** in a real Docker engine. Its runtime stage was reproduced and booted by hand (`docs/FINAL_STATUS.md`).
- **No automated dependency updates** (Dependabot or Renovate) are configured.
