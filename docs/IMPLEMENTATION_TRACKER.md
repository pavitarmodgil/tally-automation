# Implementation Tracker — Tally Automation

> Update this file in the same commit as the work it describes.
> **Proposed** = planned · **In progress** · **Implemented** = code merged · **Tested** = automated tests or a recorded manual check pass · **Deployed** = live on production and smoke-tested.
> A row only moves to Tested / Deployed with evidence in the Notes column.

Last updated: 2026-11-20

## Milestone M1 · Safe & correct

| ID | Item | Priority | Status | Tested | Deployed | Notes |
|---|---|---|---|---|---|---|
| C1 | Server-side pricing + price snapshot | Critical | Proposed | — | — | |
| C2 | Secure expiring order links; unlimited repeat orders | Critical | Proposed | — | — | Changes customer URL format (`/order/:phone` → `/o/:token`) |
| C3 | Twilio signature validation | Critical | Proposed | — | — | Needs `PUBLIC_BASE_URL` env |
| C4 | Idempotent Tally send (atomic claim, failed state) | Critical | Proposed | — | — | |
| C5 | XML escaping | Critical | Proposed | — | — | |
| C6 | Patch vulnerable dependencies | Critical | Proposed | — | — | Baseline: BE 11 (2 crit), FE 5 (4 high) |
| C7 | Production build served by Express | Critical | Proposed | — | — | |
| C8 | Test harness + first tests | Critical | Proposed | — | — | Baseline: 0 tests |
| H1 | Working dev setup + env validation | High | Proposed | — | — | Both launch configs fail today |

## Milestone M2 · Operable

| ID | Item | Priority | Status | Tested | Deployed | Notes |
|---|---|---|---|---|---|---|
| H2 | Configurable Tally settings | High | Proposed | — | — | |
| H3 | IGST support | High | Proposed | — | — | |
| H4 | Order lifecycle + XML download | High | Proposed | — | — | |
| H5 | Customer & catalog management | High | Proposed | — | — | |
| H6 | Order model hardening + indexes | High | Proposed | — | — | Must keep existing orders readable |
| H7 | Backend structure (`app.js`, routes, services) | High | Proposed | — | — | |
| H8 | Health/readiness, errors, validation details | High | Proposed | — | — | |
| H9 | Sequential voucher numbers | High | Proposed | — | — | |
| H11 | WhatsApp status notifications | High | Proposed | — | — | |

## Milestone M3 · Polished

| ID | Item | Priority | Status | Tested | Deployed | Notes |
|---|---|---|---|---|---|---|
| M1 | Design system & brand | Medium | Proposed | — | — | Brand name needed from owner |
| M2 | Responsive admin | Medium | Proposed | — | — | |
| M3 | Accessibility | Medium | Proposed | — | — | |
| M4 | Customer order UX | Medium | Proposed | — | — | |
| M5 | Admin order UX | Medium | Proposed | — | — | |
| M6 | Frontend architecture | Medium | Proposed | — | — | |
| M7 | Money in paise | Medium | Proposed | — | — | |
| M8 | Phone normalization | Medium | Proposed | — | — | |
| M9 | Request logging, PII masking | Medium | Proposed | — | — | |
| M10 | Security headers / limits | Medium | Proposed | — | — | |

## Milestone M4 · Launched

| ID | Item | Priority | Status | Tested | Deployed | Notes |
|---|---|---|---|---|---|---|
| H10 | Rate limiting behind proxy | High | Proposed | — | — | Hop count depends on host |
| H12 | Privacy cleanup (data + logs; history if public) | High | Proposed | — | — | History rewrite needs approval |
| H13 | README + CI | High | Proposed | — | — | |
| H14 | Production WhatsApp sender | High | Blocked | — | — | Needs owner decision + accounts |
| F1 | Tally Bridge agent | Future → High if Option B | Blocked | — | — | Needs deployment decision |

## Low / Future

| ID | Item | Status |
|---|---|---|
| L1–L5 | Cleanup, branch pruning, formatting, dark mode, PWA | Proposed |
| F2–F8 | Tally master sync, reorder, LLM ordering, credit checks, roles, dashboard, SaaS | Idea |

## Verification log

| Date | What was checked | Result |
|---|---|---|
| 2026-11-20 | Frontend lint / build | Pass / pass (281 kB JS) |
| 2026-11-20 | Backend tests | None exist |
| 2026-11-20 | `npm audit` both apps | 16 advisories (2 critical) |
| 2026-11-20 | Launch configs | Both broken (no `.env`; Vite 404) |
| 2026-11-20 | MongoDB Atlas from this machine | Refused — IP not on allowlist |
| 2026-11-20 | Unsigned Twilio webhook | Accepted (vulnerable) |
| 2026-03-29 | (from `backend/logs/app.log`) Tally push | 3 vouchers created, 0 errors |
