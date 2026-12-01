# Architecture Decision Records

Short records of decisions that are non-obvious or hard to reverse. Format: context → decision → consequences. The owner can override any of them; supersede an ADR with a new one rather than editing history.

| # | Decision | Status |
|---|---|---|
| [0001](0001-typescript-via-type-stripping.md) | TypeScript via Node 24 type stripping (no build step for server code) | Accepted |
| [0002](0002-native-mongodb-driver.md) | Native MongoDB driver with a thin repository layer | Accepted |
| [0003](0003-opaque-sessions.md) | Opaque, hashed session tokens in httpOnly cookies instead of JWT | Accepted |
| [0004](0004-outbox-and-bridge-agent.md) | Outbox + bridge agent for Tally sync | Accepted |
| [0005](0005-accounting-connector.md) | Accounting is a connector; Tally is optional | Accepted |
| [0006](0006-meta-cloud-api-direct.md) | WhatsApp direct on Meta's Cloud API; Twilio optional | Accepted |
| [0007](0007-upi-links-before-gateway.md) | UPI links and staff confirmation before a payment gateway | Accepted |
| [0008](0008-integer-paise.md) | Integer paise and basis points for all money | Accepted |
| [0009](0009-customer-link-exchange.md) | Single-exchange order links that become customer sessions | Accepted |
| [0010](0010-text-parser-before-llm.md) | Deterministic text-order parser before any LLM | Accepted |
| [0011](0011-in-house-router.md) | In-house client router to meet the customer bundle budget | Accepted |
| [0012](0012-env-vs-settings.md) | Deployment wiring in env; business configuration in Settings | Accepted |
| [0013](0013-tally-amount-sign-convention.md) | Tally sign convention: party Dr, Sales Cr (default changed 2026-12-01) | Accepted, revised |
| [0014](0014-names-live-numbers-frozen.md) | Sync XML: Tally names resolved live, amounts frozen in the snapshot | Accepted |
