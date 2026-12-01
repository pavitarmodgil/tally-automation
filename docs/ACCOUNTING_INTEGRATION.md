# Accounting integration (TallyPrime)

The app owns the front office: orders, invoices, collections and WhatsApp. Tally stays the books. Every approved invoice and confirmed receipt becomes a voucher in TallyPrime, exactly once. If you don't use Tally, set the accounting mode to `none` and the app's invoices are final.

## How a voucher reaches Tally

```mermaid
sequenceDiagram
  participant Staff
  participant API as App (cloud)
  participant DB as MongoDB
  participant Bridge as Tally Bridge (Tally PC)
  participant Tally as TallyPrime :9000
  Staff->>API: Approve order
  API->>DB: one transaction: invoice no. + order approved + sync job "queued"
  loop every 5 s
    Bridge->>API: POST /api/bridge/heartbeat (Tally reachable?)
    Bridge->>API: POST /api/bridge/claim
    API-->>Bridge: jobs (lease 2 min) + voucher XML built now
    Bridge->>Tally: Import Data XML
    Tally-->>Bridge: CREATED=1 / LINEERROR / no answer
    Bridge->>API: POST /api/bridge/report (created | rejected | unreachable | ambiguous)
  end
  API->>DB: job synced / failed / queued again / unknown
```

- **Outbox.** Approving an order allocates the invoice number and writes a `syncJobs` row in the same MongoDB transaction. Confirming a receipt does the same. Nothing is posted from the request itself, so a slow or offline Tally never blocks staff (ADR 0004).
- **Transports.**
  - `bridge` (recommended): a small agent on the Tally PC polls the app over HTTPS. The office needs no open port and no tunnel.
  - `direct`: the app itself runs on the Tally PC (or on its LAN) and the same loop runs in-process under a database lock. Set `TALLY_TRANSPORT=direct` and `TALLY_URL`.
- **Exactly once.** The bridge separates "never sent" from "sent, no answer":
  - Connection refused or DNS failure → `unreachable`: the job goes back to `queued` with backoff.
  - A timeout or reset after the request left → `ambiguous`: the job becomes `unknown`.
  - A lease that expires without a report → also `unknown`.
  - An `unknown` job is never re-posted blindly. The bridge first asks Tally whether a voucher with that number exists (`query-voucher-exists.xml`). It marks the job synced if it does and posts only if it doesn't.
  - Tests cover a crash after Tally accepted, lease expiry, and three bridges polling at once (`apps/api/test/sync.test.ts`).
- **Names live, amounts frozen (ADR 0014).** Amounts, tax and the invoice number are fixed at approval. Ledger, stock item and unit names are read when the XML is built, so a name mismatch can be fixed in the customer, catalog or settings record and the job retried.

### Sync states

| State | Meaning | What staff do |
|---|---|---|
| Waiting for Tally (`queued`) | Not sent yet: the bridge is off, or Tally is closed | Nothing. It goes when Tally is reachable. |
| Sending to Tally (`syncing`) | Claimed by a bridge, lease running | Nothing. |
| In Tally (`synced`) | Tally said created, or the existence check found it | Nothing. |
| Tally rejected it (`failed`) | Tally answered with an error (see the table below) | Fix the cause, then **Retry** on the Accounting sync page. |
| Needs checking (`unknown`) | Sent, but no clear answer | Usually resolves itself after the existence check. Otherwise look in Tally's Day Book: **It's in Tally**, or **Re-send** (which checks first). |

Every voucher's XML can be downloaded from the Accounting sync page for a manual import (Gateway of Tally → Import → Transactions).

## Accounting mode `none`

Settings → Accounting → mode `none` (or `ACCOUNTING_MODE=none` at first start):

- no sync jobs, no bridge, no Tally screens;
- invoice numbers, PDFs, receipts, balances and statements work the same;
- the app's invoice is the final document.

Switching to `tally` later doesn't back-fill old invoices. Only invoices approved after the switch are queued.

## The vouchers

`packages/tally` builds both vouchers with every value XML-escaped. They keep the structure TallyPrime accepted from the legacy app on 2026-03-29. Twenty annotated sample files are in `docs/tally-samples/`. They are the same fixtures the tests compare against.

### Sales voucher (`docs/tally-samples/sales-bill-wise.xml`, abridged)

```xml
<VOUCHER VCHTYPE="Sales" ACTION="Create">
  <DATE>20260331</DATE>                          <!-- invoice date (IST), or the fixed date for EDU -->
  <VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>       <!-- Settings → Accounting → sales voucher type -->
  <VOUCHERNUMBER>TA/25-26/0007</VOUCHERNUMBER>   <!-- the GST invoice number; also the duplicate check -->
  <PARTYLEDGERNAME>Sunrise Bakery</PARTYLEDGERNAME> <!-- customer's "Tally ledger" -->
  <NARRATION>Order #1042 via WhatsApp</NARRATION>
  <ALLINVENTORYENTRIES.LIST>                     <!-- one per order line -->
    <STOCKITEMNAME>Kulfi_Punjabi_60ml</STOCKITEMNAME> <!-- item's "Tally stock name" -->
    <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
    <RATE>286.29/bx</RATE>                       <!-- ex-tax rate / item's Tally unit -->
    <AMOUNT>-2862.90</AMOUNT>                    <!-- taxable value -->
    <ACTUALQTY>10 bx</ACTUALQTY><BILLEDQTY>10 bx</BILLEDQTY>
    <ACCOUNTINGALLOCATIONS.LIST>
      <LEDGERNAME>Sales</LEDGERNAME>             <!-- sales ledger, or the per-rate one -->
      <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-2862.90</AMOUNT>
    </ACCOUNTINGALLOCATIONS.LIST>
  </ALLINVENTORYENTRIES.LIST>
  <LEDGERENTRIES.LIST>                           <!-- the party: invoice total -->
    <LEDGERNAME>Sunrise Bakery</LEDGERNAME>
    <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>3006.04</AMOUNT>
    <BILLALLOCATIONS.LIST>                       <!-- only with Settings → bill-wise on -->
      <NAME>TA/25-26/0007</NAME><BILLTYPE>New Ref</BILLTYPE><AMOUNT>3006.04</AMOUNT>
    </BILLALLOCATIONS.LIST>
  </LEDGERENTRIES.LIST>
  <LEDGERENTRIES.LIST><LEDGERNAME>CGST</LEDGERNAME>  <!-- or a single IGST entry for inter-state -->
    <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-71.57</AMOUNT></LEDGERENTRIES.LIST>
  <LEDGERENTRIES.LIST><LEDGERNAME>SGST</LEDGERNAME>
    <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-71.57</AMOUNT></LEDGERENTRIES.LIST>
  <!-- a Round Off entry appears when the invoice total was rounded -->
</VOUCHER>
```

Debits equal credits in every voucher. The builder refuses to emit an unbalanced one, and a seeded test builds 2,000 random carts in both sign conventions and parses each result back (`packages/tally/test/vouchers.test.ts`).

### Receipt voucher (`docs/tally-samples/receipt-cash.xml`, abridged)

```xml
<VOUCHER VCHTYPE="Receipt" ACTION="Create">
  <DATE>20260331</DATE>
  <VOUCHERNUMBER>RC/25-26/0003</VOUCHERNUMBER>   <!-- receipt number, per financial year -->
  <PARTYLEDGERNAME>Sunrise Bakery</PARTYLEDGERNAME>
  <LEDGERENTRIES.LIST><LEDGERNAME>Sunrise Bakery</LEDGERNAME>   <!-- party credited -->
    <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-5000.00</AMOUNT>
    <!-- with bill-wise on: Agst Ref per invoice paid, On Account for any excess -->
  </LEDGERENTRIES.LIST>
  <LEDGERENTRIES.LIST><LEDGERNAME>Cash</LEDGERNAME>             <!-- cash / UPI / cheque / bank-transfer ledger -->
    <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>5000.00</AMOUNT>
  </LEDGERENTRIES.LIST>
</VOUCHER>
```

### Sign convention (ADR 0013)

The legacy XML writes the Sales and tax entries as `ISDEEMEDPOSITIVE=Yes` with negative amounts, and the party as `No` with a positive amount. TallyPrime EDU accepted that shape. Tally's own exports usually show the opposite. Acceptance alone doesn't prove the ledger sides are right, so the shape is a setting: Settings → Accounting → **Amount sign convention**, `tally-export` (default since 2026-12-01: party Dr, Sales Cr, confirmed against 1,923 vouchers TallyPrime created itself; ADR 0013) or `legacy` (inverted). The owner can re-check on another Tally with the verification kit (`npm run tally:verify`, `tools/tally-verify/README.md`), which posts both conventions to a test company and reads back the Dr/Cr sides. Importing the samples by hand also works (`docs/OWNER_CHECKLIST.md` §4).

## Setting up the Tally company

Names must match **exactly**, including case and spaces. After the bridge is connected, "Check Tally names" on the Accounting sync page lists every mismatch. The order screen also warns before approval.

| In Tally | Group | Name in the app |
|---|---|---|
| One party ledger per customer, **Maintain balances bill-by-bill = Yes** if you use bill-wise | Sundry Debtors | Customer → "Tally ledger" |
| Sales ledger (or one per GST rate) | Sales Accounts | Settings → Accounting → sales ledger / per-rate ledgers |
| CGST, SGST, IGST | Duties & Taxes (type GST, with the tax head) | Settings → Accounting → CGST / SGST / IGST |
| Round off | Indirect Expenses (or Indirect Incomes) | Settings → Accounting → round-off |
| Cash | Cash-in-Hand | Settings → Accounting → cash |
| Bank account(s) for UPI, cheque and transfer | Bank Accounts | Settings → Accounting → UPI / cheque / bank-transfer ledgers |
| Stock items, with their units | Stock Items / Units | Catalog → item's "Tally stock name" and "Tally unit (exact)" |
| Voucher types `Sales` and `Receipt` (or your own names) | — | Settings → Accounting → voucher types |

**Import from Tally** (Catalog or Customers → Import from Tally) saves typing the catalog and customers again. The bridge reads stock items (base unit, HSN, GST rate, stock group) and the ledgers under Sundry Debtors (GSTIN, state, address, mobile) on its next round. The page shows what is new, what changed and what the app has that Tally doesn't; only the rows you tick are imported. New items arrive hidden from customers with price 0 until you set a price. A new Tally name that looks like an existing app name ("Corner Kirana" vs "Corner Kirana Stores") is flagged and not ticked, because fixing the name is usually right. Nothing in Tally changes and nothing in the app is deleted. Needs bridge 1.1 or later. The two export queries are unverified on real Tally: `npm run tally:verify -- --import-check` checks them read-only (tools/tally-verify/README.md).

Also in Settings → Accounting:
- **company**: the exact company name open in Tally;
- **bill-wise**: on or off;
- **narration** template;
- **voucher date**: invoice date, or a fixed date (EDU, below).

### TallyPrime Educational (EDU) mode

EDU (unlicensed) mode only accepts vouchers on certain days of the month. In the versions we know, those are the 1st, 2nd and 31st; check yours. The legacy app worked around this with a fixed `TALLY_DATE`. In the new app, set Settings → Accounting → voucher date to **Fixed date (TallyPrime EDU)** and pick an allowed date. Switch back to **Invoice date** as soon as Tally is licensed. When Tally rejects a date, the sync page shows this hint.

### Enable Tally's HTTP server

On the Tally PC, in TallyPrime:

1. **Help (F1) → Settings → Connectivity → Client/Server configuration.** Menu names vary slightly between releases.
2. Set *TallyPrime acts as* to **Both** (or Server), *Enable ODBC* to **Yes**, and *Port* to **9000**.
3. Restart TallyPrime and open the company.
4. Check it on the same PC: `curl http://127.0.0.1:9000` should answer with a short Tally response.

Keep port 9000 closed to the internet. The bridge talks to it on `127.0.0.1` only.

## Installing the Tally Bridge on the Tally PC

The bridge is a single folder of plain JavaScript with no dependencies. It needs Node.js, tested with 24 LTS.

1. On any machine with this repository: `npm run package:bridge`. This writes `dist/tally-bridge/`.
2. Install Node.js 24 LTS on the Tally PC (https://nodejs.org).
3. Copy `dist/tally-bridge/` to, for example, `C:\TallyBridge\`.
4. In the web app, open **Settings → Tally bridge key → Create new bridge key** and copy the key. It is shown once, and creating a new one stops the old one.
5. Copy `C:\TallyBridge\.env.example` to `C:\TallyBridge\.env` and set:
   ```
   BRIDGE_API_URL=https://orders.example.in   # your app's https address
   BRIDGE_KEY=tb_...                           # the key from step 4
   TALLY_URL=http://127.0.0.1:9000
   BRIDGE_POLL_MS=5000
   ```
6. Check everything from a command prompt in that folder: `node bridge\main.js --check`. It tests the app address, the bridge key, Tally's HTTP server and that the company named in Settings → Accounting is open in Tally, and says in plain words what to fix. It exits 0 when all is well.
7. Double-click `start-bridge.cmd`. It prints `Tally Bridge 1.1.0: http://127.0.0.1:9000 → https://…` and one line per voucher. The Accounting sync page should show **Tally connected** within a few seconds.

The bridge refuses plain `http://` for anything except `localhost`, and the key is stored only as a hash on the server. To keep a log file, set `BRIDGE_LOG_FILE=logs\bridge.log` in `.env` (or pass `--log-file`): it rotates at 5 MB and keeps 3 old files.

### Run it as a Windows service (NSSM)

[NSSM](https://nssm.cc) keeps the bridge running, starts it at boot and restarts it if it stops. Download and unzip it, then in PowerShell opened with **Run as administrator**, from the bridge folder:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-service.ps1 -Nssm C:\tools\nssm.exe
```

The script runs `--check` first and stops if anything fails. It installs the `TallyBridge` service (automatic start, restart 10 s after a crash, `logs\service.log` rotated at 5 MB) and starts it. `scripts\uninstall-service.ps1` removes it.

The service can start before anyone opens TallyPrime. That's fine: it reports "Tally PC offline" and jobs wait until Tally is open.

### Or with Task Scheduler (no extra software)

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-task.ps1
```

Same check first. It registers a "Tally Bridge" task that starts at boot as SYSTEM, restarts every minute if the bridge stops, and logs to `logs\bridge.log`. `scripts\uninstall-task.ps1` removes it.

Needs owner verification: the four scripts pass PowerShell's parser and use only parameters present on Windows 11, but they have not been run on a real Tally PC.

### Updating the bridge

Re-run `npm run package:bridge`, stop the service, replace the folder (keep `.env`), run `--check`, and start it again. The version shows on the Accounting sync page, which also says when a newer bridge is available.

## Troubleshooting

| What you see (Tally's message or the sync page) | Cause | Fix |
|---|---|---|
| "Ledger 'X' does not exist" | Party, sales, tax, round-off or bank ledger name doesn't match Tally | Create it in Tally, or fix the customer's Tally ledger / the names in Settings → Accounting. Then **Retry**. |
| "Stock item 'X' does not exist" | Item's Tally stock name differs (case counts) | Fix the item in Catalog, or create it in Tally. Retry. |
| "Unit 'X' does not exist" / invalid unit | Item's Tally unit symbol differs (`pcs` vs `Pcs`) | Fix the item's Tally unit. Retry. |
| "Voucher type 'X' does not exist" | Voucher type names in Settings don't match | Fix Settings → Accounting. Retry. |
| Date out of range / outside the period / educational mode | EDU date limit, or the company's financial year doesn't include the date | Use the fixed-date option, or open the right company/FY. |
| Company not open / not found | Tally is open but on another company, or the name differs | Open the company named in Settings → Accounting (exact spelling). |
| "Already exists" / duplicate | The voucher was imported before, maybe by hand | Check the Day Book, then **It's in Tally**. |
| Totals don't match | Should never happen (the builder checks debit = credit) | Report it with the downloaded XML. |
| Sync page: **Tally PC offline** | No heartbeat for 5 minutes: the PC is off, the bridge stopped, or there's no internet | Start the PC/bridge; jobs wait meanwhile. |
| Sync page: **Bridge not connected yet** | No bridge has ever called in | Install it (above); check `BRIDGE_API_URL` and the key. |
| Bridge prints `401 Bad bridge key` | Wrong key, or a new key was created | Create a key and update `.env`. |
| Jobs stay "Waiting for Tally" while the bridge runs | TallyPrime closed, HTTP server off, or the wrong port | Open Tally and the company; check the HTTP server settings and `TALLY_URL`. |
| "Needs checking" doesn't clear | Tally didn't answer the existence check | Look in the Day Book: **It's in Tally** or **Re-send** (it checks first). |
