# 0013 · Keep the legacy-proven Tally sign convention, behind a setting

**Context.** The legacy voucher XML (accepted by TallyPrime EDU on 2026-03-29) marks the Sales and tax entries `ISDEEMEDPOSITIVE=Yes` with negative amounts, and the party `No` with a positive amount. Tally's own exports of a sales voucher usually show the opposite (party `Yes`/negative = debit; sales `No`/positive = credit). Tally accepted the legacy shape, but acceptance does not prove the ledger sides are right.

**Decision.** Keep the proven shape as the default (`accounting.signConvention = "legacy"`), and add the alternative (`"tally-export"`) as a Settings switch that flips every entry. Both are balanced (amounts sum to zero).

The owner verifies on real Tally that the party is **Dr** and Sales/taxes are **Cr** (see `OWNER_CHECKLIST.md`), and flips the switch if not.

**How to verify (added 2026-11-23).** `npm run tally:verify` (`tools/tally-verify/`) posts the same vouchers in both conventions to a test company, each against its own party and sales ledger. It reads them back from the Day Book and from the Trial Balance's Dr/Cr columns, and prints which convention is correct. `--inspect` reads, without changing anything, how the legacy app's three real vouchers from 2026-03-29 were recorded. The kit has not been run against a real Tally yet.

**Result.** *Pending the owner's run.* Record here: date, Tally release, verdict, and whether the default changed.

**Consequences.** No guess is baked in; one setting fixes it without a deploy. Snapshot tests cover both conventions.
