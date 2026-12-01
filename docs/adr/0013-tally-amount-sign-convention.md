# 0013 · Tally amount sign convention: party Dr, Sales Cr (setting; default changed 2026-12-01)

**Context.** The legacy voucher XML (accepted by TallyPrime EDU on 2026-03-29) marks the Sales and tax entries `ISDEEMEDPOSITIVE=Yes` with negative amounts, and the party `No` with a positive amount. Tally's own exports of a sales voucher usually show the opposite (party `Yes`/negative = debit; sales `No`/positive = credit). Tally accepted the legacy shape, but acceptance does not prove the ledger sides are right.

**Decision (2026-11-20, superseded 2026-12-01).** Originally the legacy shape was the default (`"legacy"`), with `"tally-export"` as a Settings switch that flips every entry. Both are balanced (amounts sum to zero). Since 2026-12-01 the default is `"tally-export"`: see Result.

The owner verifies on real Tally that the party is **Dr** and Sales/taxes are **Cr** (see `OWNER_CHECKLIST.md`), and flips the switch if not.

**How to verify (added 2026-11-23).** `npm run tally:verify` (`tools/tally-verify/`) posts the same vouchers in both conventions to a test company, each against its own party and sales ledger. It reads them back from the Day Book and from the Trial Balance's Dr/Cr columns, and prints which convention is correct. `--inspect` reads, without changing anything, how the legacy app's three real vouchers from 2026-03-29 were recorded. The kit has not been run against a real Tally yet.

**Result (2026-12-01): the legacy shape is inverted. Default changed to `"tally-export"`.**

Checked read-only on the owner's TallyPrime (EDU mode, installed 2026-12-01), without posting anything:

- **A real distributor's books** (name withheld): all **1,923 Sales vouchers** that TallyPrime created itself record the party `ISDEEMEDPOSITIVE=Yes` with a negative amount (Dr), and `Sale`, `CGST`, `SGST` and `Output IGST` as `No` with positive amounts (Cr). Example: party −2,800.00 = Sale 2,500.00 + CGST 150.00 + SGST 150.00.
- **Test Automation**: the 9 vouchers the legacy app posted in March 2026 (numbers 6–10 and 18–21) carry the party as `No`/positive, i.e. **credited**: the wrong side. Voucher 13, entered by hand in Tally, has the party `Yes`/negative like the real company. Tally stores the sides it is given; it does not normalise them.

So the app now defaults to `tally-export`. `legacy` stays selectable (labelled "inverted") for anyone who relied on it, and the kit still compares both. The legacy app's vouchers in "Test Automation" are test data and were left as they are.

**Consequences.** One setting covers both shapes; snapshot tests cover both conventions, and `apps/api/test/sync.test.ts` pins the default (party Dr). Any company that received legacy-app vouchers should have them reviewed by its accountant.
