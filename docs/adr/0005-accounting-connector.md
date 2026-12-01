# 0005 · Accounting is a connector; Tally is optional

**Context.** Distributors keep Tally for books, GST returns, e-invoicing and their CA. Re-implementing accounting would be a mistake, but not every distributor runs Tally.

**Decision.** The product owns the front office (ordering, pricing, invoices, collections, dispatch). It connects to the books through an `AccountingConnector` interface: `postSales`, `postReceipt`, `voucherExists`, `fetchMasters`, `fetchOutstanding`.

- **Tally** (via the bridge) and **None** (our invoice is the final document) are implemented.
- Both render from the same invoice snapshot.
- CSV exports for Busy/Marg/Zoho are Future.

**Consequences.** Tally-specific code lives only in `packages/tally` and the bridge. In `none` mode, a Settings flag stops us presenting our document as a tax invoice when e-invoicing applies (we never generate IRNs).
