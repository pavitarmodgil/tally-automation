import type { Request, Response } from "express";

export const STAFF_COOKIE = "ta_s";
export const CUSTOMER_COOKIE = "ta_c";

export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) {
      const value = part.slice(eq + 1).trim();
      try {
        return decodeURIComponent(value);
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

export function setSessionCookie(
  res: Response,
  name: string,
  value: string,
  maxAgeMs: number,
  secure: boolean,
): void {
  res.cookie(name, value, { httpOnly: true, sameSite: "lax", secure, path: "/", maxAge: maxAgeMs });
}

export function clearSessionCookie(res: Response, name: string, secure: boolean): void {
  res.clearCookie(name, { httpOnly: true, sameSite: "lax", secure, path: "/" });
}
