# syntax=docker/dockerfile:1
#
# Tally Automation: one container that runs the API and serves the built web app
# (same origin). The Tally Bridge is NOT in this image; it runs on the Tally PC
# (see docs/ACCOUNTING_INTEGRATION.md).
#
#   docker build -t tally-automation .
#   docker run --env-file .env -p 4000:4000 tally-automation
#
# Node 24 runs the TypeScript sources directly (type stripping, ADR 0001), so the
# server has no build step; only the web app is bundled.

ARG NODE_VERSION=24.14.0

# ── 1. Install every dependency (needed to build the web app) ──────────────────
FROM node:${NODE_VERSION}-alpine AS deps
WORKDIR /app
# The in-memory MongoDB used by tests and the demo is a dev dependency; don't download it.
ENV MONGOMS_DISABLE_POSTINSTALL=1
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/bridge/package.json apps/bridge/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/tally/package.json packages/tally/
COPY packages/whatsapp/package.json packages/whatsapp/
COPY packages/fake-tally/package.json packages/fake-tally/
COPY tools/package.json tools/
RUN npm ci --no-audit --no-fund

# ── 2. Build the web app ───────────────────────────────────────────────────────
FROM deps AS web
COPY tsconfig.base.json tsconfig.json ./
COPY packages packages
COPY apps/web apps/web
RUN npm run build -w @tally/web

# ── 3. Runtime: production dependencies of the API only ────────────────────────
FROM node:${NODE_VERSION}-alpine AS runtime
ENV NODE_ENV=production \
    PORT=4000 \
    HOST=0.0.0.0 \
    MONGOMS_DISABLE_POSTINSTALL=1
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/bridge/package.json apps/bridge/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/tally/package.json packages/tally/
COPY packages/whatsapp/package.json packages/whatsapp/
COPY packages/fake-tally/package.json packages/fake-tally/
COPY tools/package.json tools/
RUN npm ci --omit=dev --workspace @tally/api --no-audit --no-fund \
    && npm cache clean --force
COPY packages/core/src packages/core/src
COPY packages/tally/src packages/tally/src
COPY packages/whatsapp/src packages/whatsapp/src
COPY apps/bridge/src apps/bridge/src
COPY apps/api/src apps/api/src
COPY apps/api/assets apps/api/assets
COPY --from=web /app/apps/web/dist apps/web/dist
COPY tools/create-user.ts tools/migrate-legacy.ts tools/
USER node
EXPOSE 4000
# /health answers without the database; the platform's readiness check should use /ready.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/health').then(r=>{process.exitCode=r.ok?0:1},()=>{process.exitCode=1})"
CMD ["node", "apps/api/src/main.ts"]
