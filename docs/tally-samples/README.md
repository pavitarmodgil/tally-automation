# Tally sample XML — for manual import by the owner

These files are produced by `packages/tally` and are the same XML snapshot fixtures its tests compare against (`packages/tally/test/fixtures/`). They use the fictional company **Demo Frozen Foods** and fictional ledgers.

**Why they exist.** Only the basic sales voucher shape was verified against real TallyPrime (2026-03-29, legacy code). Everything else here is new and must be checked on a real Tally before production. See `docs/OWNER_CHECKLIST.md` → "Verify Tally XML".

## How to import one

1. In TallyPrime, create (or open) a company named exactly `Demo Frozen Foods`, with the ledgers and stock items listed below. Or edit the file and replace the names with your own (keep the exact spelling and case Tally uses).
2. Gateway of Tally → **Import → Transactions** → choose the file.
3. Tally shows *Created: 1* on success, or an error line. If it fails, compare the error with the troubleshooting table in `docs/ACCOUNTING_INTEGRATION.md`.
4. Open the voucher (Display → Day Book) and check:
   - the **party is debited (Dr)** and **Sales / CGST / SGST / IGST are credited (Cr)**. If the sides are reversed, switch *Settings → Accounting → Amount sign convention* to "Tally export" (ADR 0013) and test `sales-tally-export-signs.xml`.
   - totals, tax and round-off match the file.

Masters used: ledgers `Sunrise Bakery` (Sundry Debtors), `R&S Bakers 'Main' "Shop"` (Sundry Debtors, only for the special-characters test), `Sales`, `Sales @5%`, `CGST`, `SGST`, `IGST` (Duties & Taxes), `Round Off` (Indirect Expenses), `Cash`, `HDFC Bank`; stock items `Kulfi_Punjabi_60ml` (unit `bx`), `Vanilla_750ml_Combo` (`pcs`), `FrenchFries_2.5Kg` (`PKT`), `R&S <Special> "Kulfi" 'Box'` (`pcs`); voucher types `Sales`, `Receipt`.

## Files

| File | What it tests | Verified on real Tally? |
|---|---|---|
| `sales-single-line.xml` | Proven shape + `NARRATION` | Shape yes (legacy); NARRATION no |
| `sales-multi-line.xml` | Two lines, same rate | Shape yes |
| `sales-multi-rate.xml` | 5% and 12% items | No |
| `sales-igst.xml` | Out-of-state customer → IGST | **No** |
| `sales-round-off-down.xml` / `-up.xml` | Round-off ledger, both signs | **No** |
| `sales-discount.xml` | `DISCOUNT` on an inventory line | **No** |
| `sales-special-characters.xml` | `& < > " '` escaped in every field | **No** |
| `sales-bill-wise.xml` | Party `BILLALLOCATIONS.LIST` New Ref | **No** |
| `sales-inclusive.xml` | Inclusive pricing (rate shown ex-tax) | **No** |
| `sales-tally-export-signs.xml` | Alternative sign convention + per-rate sales ledger | **No** |
| `receipt-cash.xml` | Receipt voucher, cash | **No** |
| `receipt-upi-bill-wise.xml` | Receipt, bank, Agst Ref ×2 + On Account | **No** |
| `receipt-cheque-bill-wise-exact.xml` | Receipt fully allocated | **No** |
| `receipt-bank-transfer-tally-export.xml` | Receipt, alternative signs | **No** |
| `query-voucher-exists.xml` | Export: does voucher `TA/25-26/0007` exist? | **No** (post to `http://localhost:9000` with any HTTP client) |
| `query-ledgers.xml`, `query-stock-items.xml`, `query-units.xml` | Export: master names | **No** |
| `query-outstanding.xml` | Export: debtor closing balances | **No** |

Queries are not importable; send them to Tally's HTTP port (for example with `curl -X POST --data-binary @query-ledgers.xml http://localhost:9000`) and check that the response lists names. The bridge does exactly this.
