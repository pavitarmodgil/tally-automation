# 0008 · Integer paise and basis points

**Context.** The legacy code used floating-point rupees (`286.286 × 1.05 = 300.6003`) and `Math.round(n * 100) / 100`, which mis-rounds values such as 1.005.

**Decision.** All amounts are integer paise (`number`, safe-integer checked). Decimal strings are parsed straight to paise without floating-point multiplication. Rates are basis points (5% = 500). Rounding is half away from zero, in integer arithmetic. Display uses `Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" })` with tabular numerals.

**Consequences.** Totals are exact and reproducible. Property tests assert debit == credit to the paisa across thousands of seeded random carts.
