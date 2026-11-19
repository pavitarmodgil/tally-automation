# Changelog

All notable changes to this project. Format based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Dates are commit dates.

## [Unreleased]

### Added
- v1 rebuild, M0 foundation (2026-11-20): npm workspaces monorepo (`apps/api`, `apps/web`, `apps/bridge`, `packages/{core,tally,whatsapp,fake-tally}`, `tools/`), TypeScript strict via Node 24 type stripping, ESLint + Prettier, `node:test` + Vitest, CI workflow, Zod-validated config that fails fast, pino logging with PII masking, uniform error model, `/health` + `/ready`, `npm run demo` skeleton (in-memory MongoDB + fake Tally), fixed `.claude/launch.json`, ADRs 0001–0014.
- `docs/` — project overview, product vision, technical audit, improvement roadmap, implementation tracker, deployment guide, résumé highlights, and this changelog (2026-11-20).

## [0.1.0] — 2026-04-05 (prototype, reconstructed from git history)

### Added
- Initial Tally Automation system (2026-03-21): Express API with MongoDB, Twilio WhatsApp webhook, GST calculator, TallyPrime voucher XML builder, JWT admin login, Zod validation, rate limiting, Winston logging; React order form and admin panel.
- `.claude/launch.json` dev launch configuration (2026-03-21).

### Fixed
- Proxy `/whatsapp` through Vite so Twilio requests reach Express (PR #1, 2026-03-21).
- Restore direct HTTP push to Tally in `POST /api/orders/:id/send` (PR #2, 2026-03-21).
- Allow external hosts in Vite for ngrok/Twilio (PR #3, 2026-03-21).

### Changed
- Synced local changes to `main` (2026-04-05).
