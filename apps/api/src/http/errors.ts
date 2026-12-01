/**
 * Error model. Every error response has the shape
 *   { error: { code, message, issues?, requestId? } }
 * 5xx responses are generic; details go to the logs only.
 */
import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";

export interface ErrorIssue {
  path: string;
  message: string;
}

export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly issues: ErrorIssue[] | undefined;
  readonly details: Record<string, unknown> | undefined;
  constructor(
    status: number,
    code: string,
    message: string,
    extra?: { issues?: ErrorIssue[]; details?: Record<string, unknown> },
  ) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.issues = extra?.issues;
    this.details = extra?.details;
  }
}

export const badRequest = (message: string, issues?: ErrorIssue[]) =>
  new AppError(400, "BAD_REQUEST", message, issues ? { issues } : undefined);
export const unauthorized = (message = "Please sign in to continue.") =>
  new AppError(401, "UNAUTHORIZED", message);
export const forbidden = (message = "You don't have permission to do that.") =>
  new AppError(403, "FORBIDDEN", message);
export const notFound = (what = "Resource") => new AppError(404, "NOT_FOUND", `${what} not found.`);
export const conflict = (code: string, message: string, details?: Record<string, unknown>) =>
  new AppError(409, code, message, details ? { details } : undefined);
export const unprocessable = (code: string, message: string, details?: Record<string, unknown>) =>
  new AppError(422, code, message, details ? { details } : undefined);

export function zodIssues(err: ZodError): ErrorIssue[] {
  return err.issues.map((i) => ({
    path: i.path.map(String).join("."),
    message: i.message,
  }));
}

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new AppError(404, "NOT_FOUND", "No such endpoint."));
};

export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, _next) => {
  const requestId = String(req.id ?? "");
  if (res.headersSent) {
    req.log?.error({ err }, "error after headers sent");
    res.end();
    return;
  }
  if (err instanceof AppError) {
    if (err.status >= 500) req.log?.error({ err }, err.message);
    res.status(err.status).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.issues ? { issues: err.issues } : {}),
        ...(err.details ?? {}),
        ...(err.status >= 500 ? { requestId } : {}),
      },
    });
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: "VALIDATION_FAILED",
        message: "Some fields are invalid.",
        issues: zodIssues(err),
      },
    });
    return;
  }
  const e = err as { type?: string; status?: number; statusCode?: number };
  if (e?.type === "entity.parse.failed") {
    res
      .status(400)
      .json({ error: { code: "BAD_JSON", message: "Request body is not valid JSON." } });
    return;
  }
  if (e?.type === "entity.too.large") {
    res.status(413).json({ error: { code: "TOO_LARGE", message: "Request body is too large." } });
    return;
  }
  const status = e?.status ?? e?.statusCode;
  if (typeof status === "number" && status >= 400 && status < 500) {
    res.status(status).json({
      error: {
        code: status === 404 ? "NOT_FOUND" : "BAD_REQUEST",
        message: "Request could not be served.",
      },
    });
    return;
  }
  req.log?.error({ err }, "unhandled error");
  res.status(500).json({
    error: {
      code: "INTERNAL",
      message: "Something went wrong on our side. Please try again.",
      requestId,
    },
  });
};
