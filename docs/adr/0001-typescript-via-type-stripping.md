# 0001 · TypeScript via Node 24 type stripping

**Context.** The legacy code was plain JavaScript with no type checking; money and accounting bugs went unnoticed. A build step (tsc → dist, or a bundler) for the API, bridge and tools adds moving parts, source-map issues, and a second artefact to deploy.

**Decision.** All code is TypeScript with `strict: true`. Node 24 runs `.ts` files directly through type stripping, so `apps/api`, `apps/bridge`, `packages/*` and `tools/` have **no build step**.

- Only erasable syntax (`erasableSyntaxOnly`): no `enum`, `namespace`, or constructor parameter properties.
- Imports use explicit `.ts` extensions (`allowImportingTsExtensions`, `verbatimModuleSyntax`).
- `tsc --noEmit` is the type check; Vite builds the web app.
- Workspace packages export `./src/index.ts`. Node resolves the workspace symlink to the real path, so type stripping applies (Node refuses to strip files physically inside `node_modules`).
- TypeScript is pinned to 6.0.x because `typescript-eslint` 8 supports `<6.1`.

**Consequences.** One artefact (the source tree) runs in dev, tests and production. Stack traces point at real source lines. Contributors must avoid non-erasable syntax; the compiler flags it. Node ≥ 24.11 is required (`engines`).
