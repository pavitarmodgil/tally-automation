# Next plan: from "built" to "best to use" (v1.1)

> Written 2026-11-23 after an independent review of branch `claude/zealous-mestorf-749fdb` (20 commits, last `7ac52a7`).
> **Owner** marks a step only the owner can do. Everything else Claude can do.
> Effort: S < half a day · M ≈ 1 day · L ≈ 2–3 days.

## Where things stand (verified on 2026-11-23, not copied from the reports)

| Check | Result |
|---|---|
| `npm run check` (format, lint, typecheck, tests, build) | ✅ green, 526 tests, 0 failures |
| `npm audit` | ✅ 0 vulnerabilities |
| `npm run demo` | ✅ boots offline in about 20 s; logins and customer link printed |
| Customer flow at 375 px | ✅ shop → cart → review with CGST/SGST, round-off and minimum-order check |
| Staff flow | ✅ login → inbox → order → **Approve** → invoice `DF/26-27/0007` → "Created in Tally (voucher id 9)" via fake Tally |
| WhatsApp bot (simulator) | ✅ "bhaiya dhai peti malai kulfi aur 3 fries bhej do" → 60 pcs Malai Kulfi + 3 PKT fries → review link |
| Browser console | ✅ no errors |
| Real TallyPrime, real WhatsApp, Docker image, real Atlas | ❌ never exercised; these are the biggest risks |

**Verdict:** the code is in good shape. The weak points are (1) contact with reality, (2) a handful of everyday rough edges, and (3) thin web tests and no automated end-to-end test. This plan is ordered by that.

---

## P0 · Before anyone real uses it

### P0.1 Land the work (Owner approves, then S)
- **Problem:** everything lives on an unmerged, unpushed worktree branch. The main checkout still has the old *uncommitted* audit docs in `docs/`, which will block a merge ("untracked files would be overwritten").
- **Change:**
  1. Delete or move the untracked files in the main checkout's `docs/`.
  2. Merge `claude/zealous-mestorf-749fdb` into `main`.
  3. Push to the private GitHub repo.
  4. Confirm the CI workflow runs green there.
  5. Delete the four stale merged `fix/*` / `chore/*` branches (needs approval).
- **Done when:** `main` on GitHub contains v1 and CI shows green.

### P0.2 Prove the books are right in real Tally (Owner runs, Claude builds the kit: M)
- **Why this is #1 for correctness:**
  - ADR 0013 records that the legacy voucher shape (accepted by Tally in March) marks the **party as `ISDEEMEDPOSITIVE=No` with a positive amount, and Sales/taxes as `Yes` with negative amounts**.
  - Tally's own exports normally show the opposite: party debited, sales credited.
  - Tally *accepting* a voucher doesn't prove the sides are right. If they're inverted, customers would show as **Cr** (as if the distributor owes them) and sales as debits.
  - The default is still the legacy shape.
- **Change: build `tools/tally-verify/` (a verification kit):**
  - `masters.xml`: one import that creates a test company's ledgers (party, Sales, CGST/SGST/IGST, Round Off, Cash, Bank), units and stock items matching the demo catalog. No hand setup.
  - `npm run tally:verify -- --url http://<tally-pc>:9000`:
    - posts every `docs/tally-samples/*.xml` (both sign conventions) to a **test company**;
    - reads them back with a Day Book export;
    - prints, per voucher, each ledger with **Dr/Cr** and the party's closing balance;
    - ends with "convention X is correct".
  - Also check the owner's real company: open the three vouchers created on 2026-03-29 (`TA-E67EAF`, `TA-C33899`, `TA-3915C3`) and see whether the customer ledger shows Dr or Cr.
- **Done when:** the confirmed convention is the default, verified on real Tally, and recorded in ADR 0013. The same run also confirms IGST, round-off, bill-wise and receipt vouchers (still "needs real-Tally verification").

### P0.3 Automated end-to-end test of the whole loop (M)
- **Problem:** the full flow (WhatsApp → order → approve → Tally → receipt) was checked **by hand**. Web has only 12 tests for about 6,000 lines.
- **Change:**
  - `tools/test/e2e.test.ts` (`node:test`) boots the demo app in-process and drives the full flow over HTTP:
    1. Signed simulator webhook "10 kulfi 2 fries"
    2. Link → customer session → quote → order with an idempotency key
    3. Staff login → approve
    4. Bridge claim → fake Tally → `synced`
    5. Record receipt → receipt voucher synced
    6. Customer balance correct
  - Add a crash-after-accept variant.
  - Run it in `npm run check`.
- [SHOULD] Browser E2E with Playwright (dev dependency, ADR) for the two critical screens: shop → place order, and order detail → approve. Run on CI only.
- **Done when:** one command proves the product's main promise end to end, on every commit.

### P0.4 Real WhatsApp pilot on Meta's free test number (Owner sets up, Claude supports: S)
- **Owner:**
  1. Meta app and test number; add up to 5 real recipient phones (owner and one or two friendly retailers).
  2. Set the webhook URL, verify token and app secret.
  3. Submit the utility templates from `docs/WHATSAPP.md`.
  4. Check **coexistence** for the distributor's real number.
- **Claude:**
  - Add a `--record` mode that saves one real (redacted) webhook payload of each type (text, button reply, list reply, audio, status) as a test fixture, so the parser is tested against Meta's real shapes, not hand-written ones.
  - Fix whatever differs.
- **Done when:** a real phone sends "hi", gets the menu with tappable buttons, orders, and receives "approved" + invoice PDF.

### P0.5 Database and deployment basics (Owner + S)
- **Owner:**
  - Rotate the Atlas password (it was exposed in a session log on 2026-11-20) and add the IP allowlist.
  - Run `tools/migrate-legacy.ts` as a dry run, then `--apply`.
- **Claude:** add a CI job that **builds the Docker image** and runs `/health` + `/ready` in the container. The image has never been built because there's no local Docker engine; GitHub Actions can do it without the owner.
- **Done when:** the image builds and boots in CI; the real data is migrated.

---

## P1 · Everyday experience (found while using the demo)

### Customer side
| # | Problem seen | Change | Effort |
|---|---|---|---|
| 1.1 | "Punjabi Kulfi · peti of 24 · ₹26.25" doesn't say **per what**. Review shows raw Tally units ("1 PKT", "48 pcs"). | Add a **display unit name** per item (`PKT` → "packet", `pcs` → "piece"). Show "₹26.25 / piece · ₹630 per peti". If an item has a pack size, let the stepper switch between **pieces and petis** (retailers think in petis). Tally still gets base units. | M |
| 1.2 | The minimum-order warning ("Add ₹43 more") only appears on the review sheet. | Show a progress line in the sticky cart bar ("₹457 · add ₹43 for minimum order") and disable "Review" with the reason. | S |
| 1.3 | "Your usual items" repeats the same rows in "All". | Keep "usual" at the top; in "All", mark those rows with a small "usual" tag instead of a full duplicate. Or collapse "All" behind categories. | S |
| 1.4 | Repeat-last-order exists on WhatsApp but not on the shop page. | Card at the top of the shop: "Repeat order #1004 · ₹1,336 (prices may have changed)" → pre-fills the cart. | S |
| 1.5 | After placing an order, status changes only reach the customer by WhatsApp. | Order page polls (or uses SSE, see 1.7) and shows the timeline live. | S |
| 1.6 | English only. Many retailers prefer Hindi. | Hindi dictionary (the strings are already i18n-ready) + language toggle, remembered per customer. Hinglish bot replies stay. | M |

### Staff side
| # | Problem seen | Change | Effort |
|---|---|---|---|
| 1.7 | After **Approve**, the order kept saying "Waiting for Tally" until I reloaded. New orders don't appear without a refresh. | **Server-sent events** (`/api/admin/events`): order placed/changed, sync state, payment claimed. Order detail, orders list and inbox update live. Toast "New order #1009 from Sunrise Bakery" with an optional sound for the order desk. | M |
| 1.8 | Inbox tiles ("To review 1", "Sync problems 0") aren't clickable. | Each tile links to the matching filtered list. | S |
| 1.9 | At 1024 px the order-items table scrolls sideways and hides the Amount column. | Responsive table: Tally code and GST % move to a second line under the item name; Amount always visible; actions panel sticky. Check at 1024/1280/1440. | S |
| 1.10 | Customer card shows "State 27". | Show "27 · Maharashtra" everywhere a state code appears. | S |
| 1.11 | The order desk works all day with a mouse. | Keyboard shortcuts on orders: `j`/`k` move, `Enter` open, `a` approve, `r` reject, `?` help. | S |
| 1.12 | The simulator shows templates as raw placeholders ("[template order_received] …"), which breaks the demo illusion. | Render each template with its real body text, and show buttons/lists as tappable chips like WhatsApp. | S |
| 1.13 | Demo data shows ₹0 overdue, no sync failures, no pending "I've paid", no registration, so several screens look empty in a demo. | Enrich the seed: 2 overdue customers (31–60 and 60+ days), one failed sync with a hint, one pending "I've paid", one pending registration, one `unknown` sync. | S |

### Setup and onboarding (the biggest real-world friction)
| # | Problem | Change | Effort |
|---|---|---|---|
| 1.14 | Setting up a new distributor means the Settings page plus a CLI command to create the first user. | **First-run setup wizard** when the database is empty: business and GST → Tally connection test (bridge heartbeat) → import masters (1.15) or CSV → create staff → WhatsApp test message → done. | M |
| 1.15 | The bridge only *checks* names against Tally. The catalog and customers must still be typed in again. | **Import from Tally:** the bridge fetches stock items (unit, HSN, GST rate) and ledgers under Sundry Debtors (GSTIN, state, address). The admin shows a diff (new / changed / missing) and imports what's selected. Removes double entry, which distributors hate. | L |

---

## P2 · Trust and operations

| # | Change | Why | Effort |
|---|---|---|---|
| 2.1 | **Web test depth:** integration tests for OrderDetail actions, Collections (record/confirm receipt), Settings validation, Catalog CSV import, Customer account/pay, the router. Target every button that changes data. | 12 web tests can't protect 6k lines of UI. | M |
| 2.2 | **Daily owner summary on WhatsApp** (8 pm): orders and value today, waiting for review, sync problems, overdue total, top 3 overdue customers. | The owner gets value without opening the app. | S |
| 2.3 | **Bridge-offline alert:** if there's no heartbeat for 15 min during business hours, WhatsApp the owner. Show the bridge version in admin. | The Tally PC being off is the most common real failure. | S |
| 2.4 | **Backups and export:** documented Atlas snapshot/restore steps; owner-only "Export all data" (zip of CSVs). | Owner trust; no lock-in. | S |
| 2.5 | **Bridge on real Windows:** tested NSSM install/uninstall scripts, rotating log file, startup on boot, `--check` command that tests API + Tally reachability. | Instructions exist but have never run on a real PC. | M |
| 2.6 | **Staff session security:** "active sessions" list with revoke, login-alert to the owner for new devices. (2FA later.) | Shared PCs at the order desk. | S |
| 2.7 | **Perf against real Atlas:** re-run `npm run perf` with Atlas M0 from the chosen hosting region. | In-memory MongoDB numbers are optimistic. | S |
| 2.8 | **Rate limits:** document single-instance, or switch to the Mongo store if more than one instance runs. | Per-process limits are bypassable with 2+ instances. | S |
| 2.9 | **Git history PII** (Owner decision): rewrite history to remove the real phone numbers before the repo ever goes public. | Privacy. | S |

---

## P3 · Growth (after a real pilot, so real usage chooses)

1. **Earned auto-approval:** per customer, after N clean orders in a row with no staff edits, orders under ₹X auto-approve. Revoke on any edit, reject or overdue balance. (This is the "software earns its freedom" idea from your other conversation.)
2. **LLM fallback for the parser:** only when the rule parser leaves unparsed text, using the cheapest current Claude model. Confirm-before-order stays. A daily cap.
3. **Voice notes:** a transcription provider for Hindi/Hinglish, feeding the same parser.
4. **Today's rates broadcast:** opt-in template with price changes and new items.
5. **Schemes:** "10+1 free" and slab discounts, posted to Tally correctly.
6. **Stock availability from Tally:** auto out-of-stock.
7. **Outstanding pulled from Tally nightly,** with differences highlighted.
8. **Salesman beat plan:** today's shops, visit log, order or "no order" reason.
9. **Delivery proof:** photo + cash collected at drop.
10. **Public demo for the portfolio** (Owner approves hosting): a demo-mode instance that resets nightly, linked from the README with a GIF.

---

## Suggested order

| Week | Work |
|---|---|
| 1 | P0.1 land · P0.3 end-to-end test · P0.5 Docker-in-CI · P1.7–1.13 staff polish · P1.1–1.4 customer polish · P0.2 kit built |
| 2 | Owner: P0.2 real-Tally run, P0.4 Meta test number, P0.5 Atlas · Claude: fix what reality shows; P1.14 wizard; P2.1 web tests |
| 3 | P1.15 import from Tally · P2.2–2.5 · P1.6 Hindi |
| Then | Pilot with one distributor for 2–4 weeks → choose P3 items from what they actually ask for |

The rule for every item: done means **tested and visible in the demo**, the tracker row has evidence, and anything that touches real Tally or WhatsApp is marked "needs owner verification" until the owner has run it.
