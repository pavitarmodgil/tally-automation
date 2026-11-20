/**
 * Passwords (scrypt, OWASP parameters stored in the hash), opaque tokens and HMAC
 * signatures. node:crypto only (no native bcrypt addon).
 */
import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";

/** OWASP Password Storage Cheat Sheet: scrypt N=2^17, r=8, p=1. */
export const SCRYPT_DEFAULTS = { logN: 17, r: 8, p: 1 } as const;
const KEYLEN = 64;

function scryptAsync(
  password: string,
  salt: Buffer,
  logN: number,
  r: number,
  p: number,
): Promise<Buffer> {
  const N = 2 ** logN;
  return new Promise((resolve, reject) => {
    scrypt(password, salt, KEYLEN, { N, r, p, maxmem: 256 * N * r + 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key),
    );
  });
}

/** "scrypt$17$8$1$<salt>$<hash>" (base64url). Lower `logN` only in tests. */
export async function hashPassword(
  password: string,
  params: { logN?: number } = {},
): Promise<string> {
  const logN = params.logN ?? SCRYPT_DEFAULTS.logN;
  const { r, p } = SCRYPT_DEFAULTS;
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, logN, r, p);
  return `scrypt$${logN}$${r}$${p}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, logN, r, p, salt, hash] = parts as [string, string, string, string, string, string];
  const expected = Buffer.from(hash, "base64url");
  const nums = [Number(logN), Number(r), Number(p)];
  if (nums.some((n) => !Number.isInteger(n) || n < 1) || Number(logN) > 20) return false;
  const key = await scryptAsync(
    password,
    Buffer.from(salt, "base64url"),
    nums[0]!,
    nums[1]!,
    nums[2]!,
  );
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/** Does this stored hash use weaker parameters than today's defaults? */
export function needsRehash(stored: string): boolean {
  const logN = Number(stored.split("$")[1]);
  return !Number.isInteger(logN) || logN < SCRYPT_DEFAULTS.logN;
}

/** 32 random bytes, base64url (43 characters). */
export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function constantTimeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Short-lived signed token for public document links: "<payload>.<sig>". */
export function signToken(payload: Record<string, unknown>, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifySignedToken<T>(token: string, secret: string): T | null {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", secret).update(body).digest("base64url");
  if (!constantTimeEqual(sig, expected)) return null;
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}
