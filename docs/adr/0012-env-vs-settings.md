# 0012 · Deployment wiring in env; business configuration in Settings

**Context.** Legacy hardcoded the Tally company, ledgers and voucher date, and kept the rest in `.env` (audit H2). Business users must be able to change ledgers or templates without a deploy; secrets must never be stored in the database.

**Decision.**

- **Environment variables** hold deployment wiring and secrets: URLs, database, `APP_SECRET`, WhatsApp credentials, `TALLY_TRANSPORT` and `TALLY_URL`.
- **The Settings document** (edited by the owner in the admin) holds business configuration: brand, GST details, pricing basis, numbering formats, ledgers, templates, reminder rules, accounting mode.
- `ACCOUNTING_MODE` in env only seeds the first boot. Transport and WhatsApp provider are shown read-only in Settings.

**Consequences.** No secrets in MongoDB; no redeploys for business changes.
