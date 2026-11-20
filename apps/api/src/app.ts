import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import compression from "compression";
import express, { type Express, type Router } from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import type { AppContext } from "./context.ts";
import { PRINT_CSS } from "./documents/html.ts";
import { errorHandler, notFoundHandler } from "./http/errors.ts";
import { csrfGuard, type RouteInfo } from "./http/guard.ts";
import { scrubUrl } from "./logger.ts";
import { adminRouter, type AdminExtension } from "./routes/admin/index.ts";
import { bridgeRoutes } from "./routes/bridge.ts";
import { customerRoutes } from "./routes/customer.ts";
import { healthRoutes } from "./routes/health.ts";
import { publicRoutes } from "./routes/public.ts";
import { webhookRoutes } from "./routes/webhook.ts";

const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;

export interface AppExtensions {
  /** Routes that need the raw body (webhooks); mounted before the JSON parser. */
  raw?: Array<{ path: string; router: Router }>;
  /** Routers mounted under /api after the JSON parser and CSRF guard. */
  api?: Array<{ path: string; router: Router }>;
  admin?: AdminExtension[];
}

export function createApp(ctx: AppContext, extensions: AppExtensions = {}): Express {
  const { config } = ctx;
  const app = express();
  const routes: RouteInfo[] = [];
  app.locals.routes = routes;
  app.disable("x-powered-by");
  // Behind N reverse proxies the client IP is the Nth from the right (legacy B10).
  app.set("trust proxy", config.TRUST_PROXY_HOPS);

  app.use(
    pinoHttp({
      logger: ctx.logger,
      genReqId: (req, res) => {
        const incoming = req.headers["x-request-id"];
        const id =
          typeof incoming === "string" && REQUEST_ID.test(incoming) ? incoming : randomUUID();
        res.setHeader("X-Request-Id", id);
        return id;
      },
      serializers: {
        req: (req: { id: string; method: string; url: string }) => ({
          id: req.id,
          method: req.method,
          url: scrubUrl(req.url),
        }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
      customProps: (req) => {
        const actor = (req as unknown as { actor?: { kind: string; id: string } }).actor;
        return actor ? { actor: `${actor.kind}:${actor.id}` } : {};
      },
      autoLogging: { ignore: (req) => req.url === "/health" },
    }),
  );

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          imgSrc: ["'self'", "data:"],
          fontSrc: ["'self'"],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
          upgradeInsecureRequests: config.isProduction ? [] : null,
        },
      },
      strictTransportSecurity: config.isProduction
        ? { maxAge: 31_536_000, includeSubDomains: true }
        : false,
      crossOriginEmbedderPolicy: false,
    }),
  );

  // gzip text responses (JSON, HTML, JS, CSS): the customer bundle is 268 kB raw, 84 kB gzipped.
  app.use(compression());

  app.use(healthRoutes(ctx));

  app.get("/api/docs/print.css", (_req, res) => {
    res.type("text/css").setHeader("Cache-Control", "public, max-age=3600").send(PRINT_CSS);
  });

  app.use(
    "/api",
    rateLimit({
      windowMs: 60_000,
      limit: 600,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      handler: (_req, res) => {
        res.status(429).json({
          error: { code: "RATE_LIMITED", message: "Too many requests. Please slow down." },
        });
      },
    }),
  );

  app.use("/api/webhooks", webhookRoutes(ctx, routes));
  for (const r of extensions.raw ?? []) app.use(r.path, r.router);

  // Everything else under /api is JSON (raw bodies are kept only on the webhook route).
  app.use("/api", express.json({ limit: "100kb" }));
  app.use("/api", csrfGuard(ctx));
  app.use("/api/admin", adminRouter(ctx, routes, extensions.admin ?? []));
  app.use("/api/c", customerRoutes(ctx, routes));
  app.use("/api/bridge", bridgeRoutes(ctx, routes));
  app.use("/api/public", publicRoutes(ctx, routes));
  for (const r of extensions.api ?? []) app.use(r.path, r.router);
  app.use("/api", notFoundHandler);

  serveWebApp(app, config.webDistDir);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

/** Serve the built web app (production and demo): one origin, no CORS. */
function serveWebApp(app: Express, distDir: string): void {
  const indexFile = path.join(distDir, "index.html");
  if (!existsSync(indexFile)) return;
  app.use(
    "/assets",
    express.static(path.join(distDir, "assets"), { immutable: true, maxAge: "365d", index: false }),
  );
  app.use(express.static(distDir, { index: false, maxAge: "1h" }));
  app.get(/^\/(?!api\/).*/, (_req, res) => {
    res.setHeader("Cache-Control", "no-cache");
    // root + relative path: `send` refuses absolute paths that contain a dot-folder.
    res.sendFile("index.html", { root: distDir });
  });
}
