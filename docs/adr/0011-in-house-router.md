# 0011 · In-house client router

**Context.** The customer bundle budget is 100 kB gzip of initial JS. React + React DOM alone measured 68.7 kB gzip in this repo's first build (2026-11-20). The app needs only path matching with params, links, and programmatic navigation.

**Decision.** A small router (`apps/web/src/lib/router.tsx`) on the History API instead of `react-router`. The admin app is a separate lazy chunk.

**Consequences.** Keeps the budget with room for app code, and removes a dependency that carried four high advisories in the legacy app. No nested data loaders or route-level code splitting beyond `React.lazy`; not needed here.
