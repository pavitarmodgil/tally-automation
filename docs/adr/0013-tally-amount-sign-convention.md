# 0013 · Keep the legacy-proven Tally sign convention, behind a setting

**Context.** The legacy voucher XML (accepted by TallyPrime EDU on 2026-03-29) marks the Sales and tax entries `ISDEEMEDPOSITIVE=Yes` with negative amounts, and the party `No` with a positive amount. Tally's own exports of a sales voucher usually show the opposite (party `Yes`/negative = debit; sales `No`/positive = credit). Tally accepted the legacy shape, but acceptance does not prove the ledger sides are right.

**Decision.** Keep the proven shape as the default (`accounting.signConvention = "legacy"`), and add the alternative (`"tally-export"`) as a Settings switch that flips every entry. Both are balanced (amounts sum to zero).

The owner verifies on real Tally that the party is **Dr** and Sales/taxes are **Cr** (see `OWNER_CHECKLIST.md`), and flips the switch if not.

**Consequences.** No guess is baked in; one setting fixes it without a deploy. Snapshot tests cover both conventions.
