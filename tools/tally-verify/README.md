# Tally verification kit

Answers one question on a real TallyPrime: **which amount sign convention puts the customer on the debit side and Sales on the credit side?** It also confirms the parts of the XML that real Tally has never seen: IGST, round-off, discounts, bill-wise references and receipts.

> Status: built and unit-tested against a scripted stand-in (`tools/test/tally-verify.test.ts`). **It has never been run against a real Tally.** The import side uses the same XML the app posts. The read-back exports (Day Book, Trial Balance) are standard Tally reports, but their exact XML may differ by release. If the verdict says "inconclusive", check by hand as described below.

## Why it matters (ADR 0013)

- **The legacy voucher shape**, which TallyPrime EDU accepted on 2026-03-29, marks the party `ISDEEMEDPOSITIVE=No` with a positive amount, and Sales/taxes `Yes` with negative amounts.
- **Tally's own exports** usually show the opposite.
- **The risk:** if the legacy sides are inverted, customers would show as **Cr**, as if the distributor owed them, and sales would show as debits.
- **The default stays `legacy`** until this kit (or a hand check) proves otherwise on real Tally.

## What it does

1. **Masters:** one "All Masters" import (`masters.xml`) creates every unit, ledger and stock item the vouchers need:
   - the kit's own `TV …` ledgers;
   - the masters used by `docs/tally-samples/`.
2. **Vouchers:** posts six scenarios in **both** conventions:
   - sales CGST/SGST;
   - IGST;
   - two GST rates + round-off;
   - discount;
   - bill-wise;
   - a bill-wise receipt.
   Each convention uses its own party (`TV Party Legacy` / `TV Party Export`) and sales ledger, so results can't mix.
3. **Samples:** also posts every `docs/tally-samples/sales-*.xml` and `receipt-*.xml`, with unique voucher numbers.
4. **Read-back** (export only, changes nothing):
   - the **Day Book**, giving each entry's `ISDEEMEDPOSITIVE` (Yes = Dr);
   - the **Trial Balance**, giving explicit closing **Dr / Cr** columns, which needs no sign assumptions.
5. **Verdict:** prints it and saves a Markdown report (`tally-verify-report-<run>.md`).

## Run it (owner, on a PC that can reach the Tally PC)

1. **In TallyPrime, create a separate company**, for example **`Demo Frozen Foods Verify`**. Never use your real company: the kit refuses to post to a name without "test", "verify", "demo", "sandbox" or "trial" in it.
   - Its financial year must include the voucher date (default **2026-03-31**, which TallyPrime EDU also accepts). Use `--date` to change it.
   - Turn on GST for the company (state Maharashtra, code 27, to match the samples) so the tax ledgers are valid.
2. Enable Tally's HTTP server on port 9000 (`docs/ACCOUNTING_INTEGRATION.md`) and open that company.
3. From the repository:
   ```powershell
   npm run tally:verify -- --url http://<tally-pc>:9000 --company "Demo Frozen Foods Verify"
   ```
4. Read the verdict:

   | Verdict | What to do |
   |---|---|
   | `"legacy" is correct` | Nothing to change. Note the result in ADR 0013. |
   | `"tally-export" is correct` | Settings → Accounting → Amount sign convention → **Tally export**. Ask Claude to make it the default and update ADR 0013. |
   | Both correct (Tally normalised the signs) | Either works; keep the default and note it in ADR 0013. |
   | Neither, or inconclusive | Check by hand (below) before using the app with Tally. |

5. In the report, also check that every import says **created**. A rejection shows Tally's own error line, which the troubleshooting table in `docs/ACCOUNTING_INTEGRATION.md` explains.

Options:
- `--skip-masters` if the masters already exist.
- `--skip-samples` to post only the kit's scenarios.
- `--report <file>`.
- `--date YYYY-MM-DD`.

### Prefer Tally's Import menu?

```powershell
npm run tally:verify -- --write tally-verify-files --company "Demo Frozen Foods Verify"
```

This writes `00-masters.xml` and every voucher to a folder. Import the masters first (Gateway of Tally → Import → Masters), then the vouchers (Import → Transactions), then check by hand.

## Check by hand

Display → **Day Book** for the voucher date, and open a `…-L01` and a `…-X01` voucher:
- **Correct:** the party (`TV Party …`) shows **Dr** and `TV Sales …` shows **Cr**.
- Display → **Trial Balance**, ledger-wise: the correct convention's `TV Party` ledger has a **Dr** closing balance.

## Your real company: the legacy app's three vouchers (read-only)

The prototype created `TA-E67EAF`, `TA-C33899` and `TA-3915C3` on 2026-03-29, dated with its fixed `TALLY_DATE` (default `2025-04-01`). To see which side the customer landed on without changing anything:

```powershell
npm run tally:verify -- --inspect --url http://<tally-pc>:9000 --company "<your company>" --from 2025-04-01 --to 2026-03-31 --numbers TA-E67EAF,TA-C33899,TA-3915C3
```

It prints each ledger with Dr/Cr. If the customer is on **Cr**, those three vouchers recorded the sale on the wrong side and should be corrected in Tally by hand.

## Your real company: Import from Tally (read-only)

"Import from Tally" (Catalog → Import from Tally) reads stock items (unit, HSN, GST rate, group) and the ledgers under Sundry Debtors (GSTIN, state, address, mobile). Tally has stored these fields in two shapes over the years; the parsers accept both, but neither has been checked against a real Tally yet. To check without changing anything:

```powershell
npm run tally:verify -- --import-check --url http://<tally-pc>:9000 --company "<your company>"
```

It prints how many rows came back and how many carry each field (for example `HSN 212/240`), and saves Tally's raw answers plus what the app read from them (`parsed.json`) in a `tally-import-check-…` folder. Compare a few rows with Tally. If a field you know is filled shows `0/…`, send the folder's XML to whoever maintains the app: it holds your business data, so share it privately.

## Files

| File | What |
|---|---|
| `kit.ts` | Masters, scenarios, read-back parsers, verdict, report |
| `verify.ts` | The command line |
| `masters.xml` | The masters import for company `Demo Frozen Foods Verify` (generated by `kit.ts`; a test keeps it in sync) |
