# Résumé & Portfolio Highlights — Tally Automation

> Rule: only claims backed by code or logs in this repo. No invented users, revenue, or performance numbers. Section 2 lists bullets that become true **only after** the roadmap items are done — don't use them before then.

## Short description (for a portfolio card)

**Tally Automation** — WhatsApp-to-TallyPrime order pipeline for wholesale distributors. Customers request an order link on WhatsApp, pick items on a mobile web form, and the distributor approves orders in an admin panel that posts GST-split Sales vouchers straight into TallyPrime over its XML API.
*Node.js · Express · MongoDB · React · Twilio WhatsApp · TallyPrime XML*

## 1. Bullets that are true today

- Built a WhatsApp ordering bot (Twilio webhook) that looks up registered customers in MongoDB and replies with a personal order link.
- Built an Express + MongoDB API that turns customer orders into TallyPrime Sales voucher XML — inventory lines, sales ledger allocations, CGST/SGST ledgers — and pushes it to Tally's HTTP server; vouchers were accepted by TallyPrime in end-to-end runs (server logs, Mar 2026).
- Designed GST back-calculation from GST-inclusive prices with rounding chosen so debit and credit totals always match, avoiding Tally's "mismatch in total amount" rejection.
- Secured the admin panel with bcrypt-hashed credentials, 8-hour JWTs, Zod request validation, and per-route rate limiting; centralized async error handling and structured Winston logging.
- Built a mobile-first React order form and an admin order queue (React 19, Vite).

## 2. Bullets that become true after the roadmap (do not use yet)

| Bullet | Requires |
|---|---|
| Hardened a public ordering flow: server-side pricing, unguessable single-use expiring order links, and Twilio signature verification. | C1, C2, C3 |
| Made voucher posting idempotent with an atomic claim, eliminating duplicate accounting entries under concurrent requests. | C4 |
| Wrote N unit and API tests (Vitest, Supertest, in-memory MongoDB, fake Tally server) covering GST maths, XML generation and order flows; CI on every PR. | C8, H13 — fill N from the real count |
| Designed a cloud ↔ desktop integration: a lightweight bridge agent on the Tally PC pulls approved vouchers over outbound HTTPS, so customers can order 24/7 without exposing Tally to the internet. | F1 + deployment |
| Supports intra- and inter-state GST (CGST/SGST vs IGST) with configurable company ledgers and sequential per-financial-year voucher numbering. | H2, H3, H9 |

## 3. Interview talking points (real engineering decisions in the code)

1. **Why the app computes GST instead of letting Tally do it** — exact control over rounding so the voucher balances; `calculator.js` derives the total from already-rounded parts.
2. **Tally voucher sign conventions** — `ISDEEMEDPOSITIVE` and negative amounts for credit-side ledgers; inventory entries carry their own accounting allocations (`xmlBuilder.js` header comment).
3. **TallyPrime EDU constraint** — EDU only accepts dates in its active financial year, which is why a fixed voucher date exists (and why it must become a setting).
4. **Push vs. file import** — direct HTTP push for speed, with the XML saved to disk as a manual-import fallback.
5. **Lessons from the audit (honest and strong in interviews):** never trust client-supplied prices; identity in a URL must be a secret, not a phone number; "check then act" around an external side effect needs an atomic claim to be idempotent; dev servers don't belong on the public internet.

## 4. Demo script (2 minutes)

1. Show the WhatsApp chat: send "order", receive the link.
2. Open the link on a phone-sized window, add two items, place the order.
3. Log in to `/admin`, show the new pending order with its total.
4. Click **Send to Tally**; switch to TallyPrime and open the new Sales voucher (party, items, CGST/SGST).
5. Show the generated XML in `backend/output/` and explain the ledger structure.

Requires a running Tally company with matching ledger and stock item names, and the backend's IP on the Atlas allowlist.
