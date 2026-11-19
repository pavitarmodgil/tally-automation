import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import express, { type Express } from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import type { AppContext } from "./context.ts";
import { errorHandler, notFoundHandler } from "./http/errors.ts";
import { scrubUrl } from "./logger.ts";
import { healthRoutes } from "./routes/health.ts";

const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;

export function createApp(ctx: AppContext): Express {
  const { config } = ctx;
  const app = express();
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

  app.use(healthRoutes(ctx));

  // Everything under /api is JSON; the webhook route mounts its own raw parser first.
  app.use("/api", express.json({ limit: "100kb" }));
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
