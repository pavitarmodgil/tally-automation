# 0014 · Sync XML: names resolved live, amounts frozen

**Context.** Most real Tally import failures are name mismatches (ledger or stock item missing). Staff fix the name in the customer or item record and retry. But amounts must never change after approval.

**Decision.** The voucher XML is rendered at claim time.

- Amounts, quantities, rates, tax and the invoice number come from the immutable order snapshot.
- Tally names (party ledger, stock item, unit, and ledgers from Settings) are resolved from the current records, falling back to the snapshot when a record was deleted.

**Consequences.** "Fix the name and retry" works without editing an order. The invoice document always matches the voucher's numbers.
