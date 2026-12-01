# Owner checklist

These steps need the owner: they involve real accounts, real money or customer data, or a decision only the business can make. Nothing here has been done. The rebuild never connected to the real database, WhatsApp, Tally or any paid service.

Do them roughly in this order. Each step says how to check it worked.

## 1. Before anything else: secrets and history

- [ ] **Rotate the MongoDB Atlas database password.** It appeared in a session log on 2026-11-20. In Atlas: Database Access → the user → Edit → Edit Password. Then update `MONGO_URI` wherever the old one is used (the legacy app, your `.env`). *Check:* the old password no longer connects.
- [ ] **Add only the IPs that need the database to the Atlas network access list.** That means your hosting provider's outbound IPs and, while migrating, your own IP. Remove `0.0.0.0/0` if it is there. *Check:* Atlas → Network Access lists only known addresses.
- [ ] **Decide about the git history before making the repository public.** Real customer names and phone numbers are in earlier commits (`backend/data/*.json`, logs). The current branch no longer contains them, but history does. Options: keep the repo private, or rewrite history (for example `git filter-repo`) and force-push, which is destructive and needs every clone re-cloned. This is your call; nothing was rewritten.
- [ ] Remove the real phone number from your local `.claude/settings.local.json` (a curl allow rule in the main checkout). It is not in git, but it is on disk.

## 2. Hosting

- [ ] **Choose and approve hosting.** `docs/DEPLOYMENT_GUIDE.md` compares the options. The example `render.yaml` and `Dockerfile` are ready but untested on a real host. Docker wasn't available while building, so the image has never been built; its steps were checked without Docker (see `docs/FINAL_STATUS.md`).
- [ ] Set the production environment variables listed in `docs/DEPLOYMENT_GUIDE.md`: `NODE_ENV=production`, an `https://` `PUBLIC_BASE_URL`, `MONGO_URI`, a new random `APP_SECRET` of 32+ characters, and `TRUST_PROXY_HOPS=1` behind one proxy. *Check:* the app starts. If a value is missing it exits and names it.
- [ ] *Check:* `https://<your-domain>/ready` returns `{"status":"ready","db":true}`.

## 3. First login and settings

- [ ] **Create the first owner user.** Open `https://<your-domain>/admin`: with no accounts it shows **Set up Tally Automation**. The setup code is in the app's log on the line that starts `First-run setup`. (Or, from a machine whose `.env` points at the production database: `node tools/create-user.ts --username <you> --name "<Your Name>" --role owner`.) The legacy shared admin password is **not** carried over. *Check:* you land on the **Set up** checklist; follow it.
- [ ] **Your phone on your user** (Users → you): new-device sign-in alerts go there.
- [ ] **Settings → Business and Invoicing:** legal name, address, GSTIN, state, phone, minimum order value, cut-off note; invoice and receipt prefixes, number format, authorised signatory.
- [ ] **Set your UPI ID** (Settings → Collections: business UPI ID and payee name). Customers' "Pay" button and QR use it. *Check:* the Pay link on a test customer's Account page opens your UPI app with your name and the right amount. Make a ₹1 test payment to yourself if you want to be sure.
- [ ] Add staff users with the right roles (Users page): owner, manager, order desk, salesman.
- [ ] **Settings → Alerts:** turn on the daily summary if you want it, and check the Tally-offline alert's business hours. Both go to Settings → WhatsApp → staff alert numbers.

## 4. Tally

Read `docs/ACCOUNTING_INTEGRATION.md` first.

- [ ] **Create the ledgers in your Tally company** using the exact names in Settings → Accounting: sales, CGST, SGST, IGST, round-off, cash, bank. Make sure every customer's "Tally ledger" name matches a party ledger with bill-wise details on.
- [ ] **Import from Tally** (Catalog → Import from Tally) instead of typing the catalog and customers again. First run the read-only check on your real company and compare a few rows: `npm run tally:verify -- --import-check --url http://<tally-pc>:9000 --company "<your company>"` (it saves Tally's answers; keep the folder private).
- [ ] Make sure every catalog item's "Tally stock name" and unit match a stock item and unit in Tally. After the bridge is running, the Accounting sync page's "Check Tally names" lists any mismatches.
- [ ] **Run the Tally verification kit** against a **test company** (for example "Demo Frozen Foods Verify"): `npm run tally:verify -- --url http://<tally-pc>:9000 --company "Demo Frozen Foods Verify"`. It creates the masters, posts both sign conventions and the samples, reads them back, and prints which convention is correct (`tools/tally-verify/README.md`). Also run its read-only `--inspect` on your real company for the three legacy vouchers `TA-E67EAF`, `TA-C33899`, `TA-3915C3`.
- [ ] Or **verify the sample vouchers by manual import** (Gateway of Tally → Import → Transactions) from `docs/tally-samples/`, in a **test company** first. Then open each voucher and check:
  - the party is debited and Sales and tax are credited;
  - the bill-wise reference is the invoice number;
  - CGST/SGST or IGST land in the right ledgers.
  The default convention (`tally-export`, party Dr) was confirmed on real TallyPrime on 2026-12-01 (ADR 0013). If the sides look reversed on your Tally, switch Settings → Accounting → "Amount sign convention" to `legacy` and import the matching samples again. The legacy shape was accepted by TallyPrime EDU on 2026-03-29, but acceptance alone does not prove the ledger sides are right.
- [ ] **If you still use TallyPrime EDU:** it only accepts certain dates. Use Settings → Accounting → voucher date "Fixed date (TallyPrime EDU)" until you move to a licensed copy, then switch back to "invoice date".
- [ ] **Enable TallyPrime's HTTP server** on port 9000 on the Tally PC.
- [ ] **Install the Tally Bridge** on the Tally PC: run `npm run package:bridge`, copy `dist/tally-bridge/` across, set `.env` with a key from Settings → "Tally bridge key" → Create new bridge key, run `node bridge\main.js --check` there until every line says OK, then install it with `scripts\install-service.ps1` (NSSM) or `scripts\install-task.ps1` (Task Scheduler) from an administrator PowerShell (`docs/ACCOUNTING_INTEGRATION.md`). These scripts have not been run on a real PC yet. *Check:* the Accounting sync page says "Tally connected" and a test order you approve shows "In Tally". Open it in Tally. Restart the PC once and check it comes back by itself.

## 5. WhatsApp

Read `docs/WHATSAPP.md` first.

- [ ] **Coexistence check before migrating your number.** If customers already message you on a WhatsApp Business app number, check whether that number can be connected to the Cloud API **and** stay on the app in your region. If it can't, decide whether to move the number (the app stops working on it) or use a new number.
- [ ] **Meta Business verification** for your business portfolio.
- [ ] Create the Meta app, add WhatsApp, add the phone number, and create a system-user token. Set `WHATSAPP_PROVIDER=meta` with `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET` and `WHATSAPP_VERIFY_TOKEN`.
- [ ] Register the webhook URL `https://<your-domain>/api/webhooks/whatsapp` with the same verify token, and subscribe to `messages`.
- [ ] **Submit the message templates** in `docs/WHATSAPP.md` (Utility category) and enter their approved names in Settings → WhatsApp. Until they are approved, messages outside the 24-hour window are recorded as "not sent" with the reason.
- [ ] *Check:* from a test phone, send "hi" to the business number. You should get the menu, and Admin → Order detail timelines should show delivery statuses.

## 6. Data migration

- [ ] **Dry run:** with `LEGACY_MONGO_URI` (+ `LEGACY_DB_NAME`) pointing at the old database and `MONGO_URI` at the new one, run `node tools/migrate-legacy.ts`. It writes nothing and reports what it would import, including problem rows (bad phones, unknown items).
- [ ] Fix anything the dry run reports that you care about, in the legacy data or afterwards in the new admin.
- [ ] **Real run:** `node tools/migrate-legacy.ts --apply`. Re-running it is safe (idempotent). The legacy database is never modified. *Check:* customers and items appear in the admin, and old orders appear as history.
- [ ] After migration, set each customer's GSTIN, state and Tally ledger name (the legacy data had only a name and phone).

## 7. Tax decisions (with your CA)

- [ ] **E-invoicing:** decide whether e-invoicing (IRN) applies to your turnover. The threshold was ₹5 crore aggregate turnover under the 2023 notification; confirm the current rule with your CA. This app does **not** generate IRNs. If e-invoicing applies, invoices must also be reported to the IRP, for example from Tally or a GSP (see `docs/INVOICING_AND_GST.md`).
- [ ] Confirm the invoice particulars, the numbering format (16 characters or fewer, unique per financial year) and the round-off treatment match how you file returns.

## 7b. Backups

- [ ] Choose database backups (Atlas tier or a weekly `mongodump`) and do the restore drill once: `docs/BACKUPS.md`.
- [ ] Settings → **Export all data (.zip)** once a month, kept somewhere private.
- [ ] Running more than one app instance? Set `RATE_LIMIT_STORE=mongo` (`docs/DEPLOYMENT_GUIDE.md`).

## 8. Go live

- [ ] Send yourself an order link from Admin → Customers → Send link, place an order, approve it, and confirm it in Tally, on the WhatsApp timeline, and on the customer's Account page.
- [ ] Tell customers the new way to order: send "hi" to the business WhatsApp number.
- [ ] Keep the legacy app read-only for a few weeks, then retire it.
