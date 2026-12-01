/**
 * Staff devices (V-2.6). Each browser gets a long-lived random device cookie at sign-in; the
 * user remembers the hashes of the last few. A sign-in from a browser the account has not used
 * before WhatsApps the owners (not on the account's very first sign-in: the owner just made it).
 */
import { normalizePhone } from "@tally/core";
import type { AppContext } from "../context.ts";
import type { UserDoc } from "../db/collections.ts";
import { audit } from "./audit.ts";
import { sha256 } from "./crypto.ts";
import { send } from "./notify.ts";

export const DEVICE_COOKIE = "ta_d";
export const DEVICE_COOKIE_MS = 400 * 24 * 3600_000;
const KEEP_DEVICES = 10;

/** "Chrome on Windows", "Safari on iPhone"… from a User-Agent; never the raw string. */
export function deviceLabel(userAgent: string | undefined): string {
  const ua = userAgent ?? "";
  const os = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /Windows/.test(ua)
          ? "Windows"
          : /Mac OS X|Macintosh/.test(ua)
            ? "Mac"
            : /CrOS/.test(ua)
              ? "Chromebook"
              : /Linux/.test(ua)
                ? "Linux"
                : "";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\/|Opera/.test(ua)
      ? "Opera"
      : /SamsungBrowser/.test(ua)
        ? "Samsung Internet"
        : /Firefox\/|FxiOS/.test(ua)
          ? "Firefox"
          : /Chrome\/|CriOS/.test(ua)
            ? "Chrome"
            : /Safari\//.test(ua)
              ? "Safari"
              : "";
  if (!browser && !os) return "Unknown browser";
  return [browser || "Browser", os ? `on ${os}` : ""].filter(Boolean).join(" ");
}

/** "203.0.113.x" / "2001:db8:85a3::x": enough to recognise a network, not a person. */
export function maskIp(ip: string | undefined): string | undefined {
  if (!ip) return undefined;
  const v4 = ip.replace(/^::ffff:/, "");
  if (/^\d+\.\d+\.\d+\.\d+$/.test(v4)) return v4.replace(/\.\d+$/, ".x");
  const parts = ip.split(":").filter(Boolean);
  return parts.length ? `${parts.slice(0, 3).join(":")}::x` : undefined;
}

const istStamp = (at: Date) =>
  new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  })
    .format(at)
    .replace(/\s/g, " ");

/**
 * Remember this device for the user. Returns true when it was new for an account that had
 * signed in before (and the owners were told).
 */
export async function noteDevice(
  ctx: AppContext,
  user: UserDoc,
  deviceToken: string,
  label: string,
): Promise<boolean> {
  const id = sha256(deviceToken);
  const known = user.knownDevices ?? [];
  if (known.includes(id)) return false;
  await ctx.col.users.updateOne(
    { _id: user._id },
    { $set: { knownDevices: [...known, id].slice(-KEEP_DEVICES) } },
  );
  if (known.length === 0) return false; // the account's first sign-in
  const now = ctx.clock.now();
  await audit(
    ctx,
    { kind: "staff", id: user._id, name: user.name, role: user.role },
    "auth.new_device",
    { type: "user", id: user._id },
    { meta: { device: label } },
  );
  const message = `New sign-in: ${user.name} (${user.username}) on ${label}, ${istStamp(now)}. If you don't expect this, open Users, sign them out everywhere and reset the password.`;
  const owners = await ctx.col.users
    .find({ role: "owner", active: true, phone: { $exists: true, $ne: "" } })
    .toArray();
  // Users' phones are typed by hand; only numbers that normalise can get a WhatsApp.
  const phones = new Set(
    owners.map((o) => normalizePhone(o.phone ?? "")).filter((p): p is string => Boolean(p)),
  );
  for (const to of phones) {
    await send(ctx, {
      to,
      event: "staff_new_device",
      summary: message,
      respectOptOut: false,
      free: () => ctx.whatsapp.sendText(to, message),
      template: { key: "staff_alert", params: [message] },
    });
  }
  return true;
}
