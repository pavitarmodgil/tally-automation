/**
 * First-run setup (V-1.14).
 *
 * Claiming the app: while there are no users, the owner can create the first account in the
 * browser with a setup code instead of running tools/create-user.ts. The code is derived from
 * APP_SECRET (so every instance and every restart agree on it) and printed in the server log
 * at start-up. It opens nothing once a user exists.
 *
 * The checklist: business details → Tally connection → catalog and customers → staff →
 * WhatsApp test → done. Each step's state is read from the data, so it stays true when the
 * owner does a step somewhere else (e.g. adds staff on the Users page).
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { formatPhone, normalizePhone } from "@tally/core";
import type { AppContext } from "../context.ts";
import type { Actor, UserDoc } from "../db/collections.ts";
import { AppError, badRequest, conflict } from "../http/errors.ts";
import { audit } from "./audit.ts";
import { send } from "./notify.ts";
import { getSettings, updateSettings } from "./settings.ts";
import { createUser } from "./users.ts";

const STATE_ID = "setup";
const CLAIM_ID = "setup-claim";
const DEFAULT_BUSINESS_NAME = "My Distribution Co";
/** Same window as the Accounting sync page uses for "connected". */
const BRIDGE_FRESH_MS = 5 * 60_000;
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I

export interface SetupState {
  _id: typeof STATE_ID;
  ownerClaimedAt?: Date | undefined;
  completedAt?: Date | undefined;
  whatsappTest?: { at: Date; to: string; status: "sent" | "not_sent"; reason?: string | undefined };
}

/** The first-run code, e.g. "K7QM-2XRP-H9TD": 60 bits from HMAC(APP_SECRET). */
export function setupCode(appSecret: string): string {
  const bytes = createHmac("sha256", appSecret).update("tally-automation/first-run-setup").digest();
  let s = "";
  for (let i = 0; i < 12; i++) s += ALPHABET[bytes[i]! % ALPHABET.length];
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}

function codeMatches(given: string, expected: string): boolean {
  const norm = (v: string) => Buffer.from(v.toUpperCase().replace(/[^A-Z0-9]/g, ""));
  const a = norm(given);
  const b = norm(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function needsOwner(ctx: AppContext): Promise<boolean> {
  return (await ctx.col.users.countDocuments({}, { limit: 1 })) === 0;
}

export const ClaimInput = z.object({
  code: z.string().trim().min(1).max(40),
  businessName: z.string().trim().min(1).max(100),
  name: z.string().trim().min(1).max(80),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9._-]{3,32}$/, "3–32 letters, digits, . _ -"),
  password: z.string().min(1).max(200),
});
export type ClaimInput = z.infer<typeof ClaimInput>;

/** "Sharma Frozen Foods" → "SF"; one word → its first two letters. */
export function initialsFor(name: string): string {
  const words = name.match(/[A-Za-z0-9]+/g) ?? [];
  const letters =
    words.length >= 2 ? words.slice(0, 3).map((w) => w[0]) : [...(words[0] ?? "TA").slice(0, 2)];
  return letters.join("").toUpperCase().slice(0, 3);
}

/** Create the first owner. Only one claim can ever win, even when two arrive together. */
export async function claimOwner(ctx: AppContext, input: ClaimInput): Promise<UserDoc> {
  if (!codeMatches(input.code, setupCode(ctx.config.APP_SECRET)))
    throw new AppError(
      403,
      "BAD_SETUP_CODE",
      "That setup code is not right. It is in the server log, on the line that starts “First-run setup”.",
    );
  if (!(await needsOwner(ctx)))
    throw conflict("ALREADY_SET_UP", "This app already has an owner. Sign in instead.");
  const now = ctx.clock.now();
  try {
    await ctx.col.settings.insertOne({ _id: CLAIM_ID, at: now });
  } catch (err) {
    if ((err as { code?: number }).code === 11000)
      throw conflict("ALREADY_SET_UP", "This app already has an owner. Sign in instead.");
    throw err;
  }
  const system: Actor = { kind: "system", id: "setup", name: "First-run setup" };
  let user: UserDoc;
  try {
    user = await createUser(ctx, system, {
      username: input.username,
      name: input.name,
      role: "owner",
      password: input.password,
    });
  } catch (err) {
    // A weak password, say: let them try again.
    await ctx.col.settings.deleteOne({ _id: CLAIM_ID });
    throw err;
  }
  const owner: Actor = { kind: "staff", id: user._id, name: user.name, role: "owner" };
  await updateSettings(ctx, owner, {
    business: { name: input.businessName, initials: initialsFor(input.businessName) },
  });
  await ctx.col.settings.updateOne(
    { _id: STATE_ID },
    { $set: { ownerClaimedAt: now } },
    { upsert: true },
  );
  await audit(ctx, owner, "setup.claim", { type: "user", id: user._id });
  return user;
}

async function readState(ctx: AppContext): Promise<SetupState | null> {
  return (await ctx.col.settings.findOne({ _id: STATE_ID })) as SetupState | null;
}

export type StepKey = "business" | "tally" | "catalog" | "staff" | "whatsapp";

export interface SetupStep {
  key: StepKey;
  title: string;
  done: boolean;
  /** One line on where this step stands. */
  status: string;
}

export interface Checklist {
  steps: SetupStep[];
  doneCount: number;
  completedAt: Date | null;
  accountingMode: "tally" | "none";
  transport: "bridge" | "direct";
  bridgeKeyCreated: boolean;
}

export async function setupChecklist(ctx: AppContext): Promise<Checklist> {
  const [settings, state, bridge, items, customers, users] = await Promise.all([
    getSettings(ctx),
    readState(ctx),
    ctx.col.bridge.findOne({ _id: "bridge" }),
    ctx.col.items.countDocuments({}),
    ctx.col.customers.countDocuments({}),
    ctx.col.users.countDocuments({ active: true }),
  ]);
  const b = settings.business;
  const missing = [
    b.name === DEFAULT_BUSINESS_NAME ? "name" : "",
    b.stateCode ? "" : "state",
    b.gstin ? "" : "GSTIN",
    b.address ? "" : "address",
    b.whatsappNumber ? "" : "WhatsApp number",
  ].filter(Boolean);
  const fresh = Boolean(
    bridge?.lastHeartbeatAt &&
    ctx.clock.now().getTime() - bridge.lastHeartbeatAt.getTime() < BRIDGE_FRESH_MS,
  );
  const tallyOk = settings.accounting.mode === "none" || (fresh && bridge!.tallyReachable);
  const test = state?.whatsappTest;
  const steps: SetupStep[] = [
    {
      key: "business",
      title: "Business details",
      done: missing.length === 0,
      status: missing.length
        ? `Missing: ${missing.join(", ")}.`
        : `${b.name}, state ${b.stateCode}.`,
    },
    {
      key: "tally",
      title: "Connect Tally",
      done: tallyOk,
      status:
        settings.accounting.mode === "none"
          ? "Accounting mode is None: invoices are made here and nothing goes to Tally."
          : tallyOk
            ? `Connected${bridge?.agentVersion ? ` (bridge ${bridge.agentVersion})` : ""}.`
            : fresh
              ? "The bridge is running but cannot reach Tally. Open Tally and its HTTP server."
              : bridge?.keyHash || ctx.config.TALLY_TRANSPORT === "direct"
                ? "Waiting for the bridge to call in."
                : "No bridge key yet.",
    },
    {
      key: "catalog",
      title: "Catalog and customers",
      done: items > 0 && customers > 0,
      status: `${items} item${items === 1 ? "" : "s"}, ${customers} customer${customers === 1 ? "" : "s"}.`,
    },
    {
      key: "staff",
      title: "Staff accounts",
      done: users >= 2,
      status: users >= 2 ? `${users} people can sign in.` : "Only you can sign in so far.",
    },
    {
      key: "whatsapp",
      title: "WhatsApp test message",
      done: test?.status === "sent",
      status: !test
        ? "Not tried yet."
        : test.status === "sent"
          ? `Sent to ${formatPhone(test.to)}.`
          : (test.reason ?? "Not sent."),
    },
  ];
  return {
    steps,
    doneCount: steps.filter((s) => s.done).length,
    completedAt: state?.completedAt ?? null,
    accountingMode: settings.accounting.mode,
    transport: ctx.config.TALLY_TRANSPORT,
    bridgeKeyCreated: Boolean(bridge?.keyHash),
  };
}

/**
 * Send one test message. Inside the 24-hour window (the owner messaged the business number
 * first) it is plain text; outside it, the staff_alert template, which must be approved.
 */
export async function sendWhatsappTest(
  ctx: AppContext,
  actor: Actor,
  rawPhone: string,
): Promise<SetupState["whatsappTest"]> {
  const to = normalizePhone(rawPhone);
  if (!to) throw badRequest("Enter a mobile number, e.g. 98200 12345.");
  const body = "Test from Tally Automation: WhatsApp messages are working.";
  const n = await send(ctx, {
    to,
    event: "setup_test",
    summary: body,
    free: () => ctx.whatsapp.sendText(to, body),
    template: { key: "staff_alert", params: [body] },
    respectOptOut: false,
  });
  const test = {
    at: ctx.clock.now(),
    to,
    status: n.status === "not_sent" ? ("not_sent" as const) : ("sent" as const),
    reason: n.status === "not_sent" ? n.reason : undefined,
  };
  await ctx.col.settings.updateOne(
    { _id: STATE_ID },
    { $set: { whatsappTest: test } },
    { upsert: true },
  );
  await audit(
    ctx,
    actor,
    "setup.whatsapp_test",
    { type: "settings", id: STATE_ID },
    { meta: { status: test.status } },
  );
  return test;
}

export async function completeSetup(ctx: AppContext, actor: Actor): Promise<void> {
  await ctx.col.settings.updateOne(
    { _id: STATE_ID },
    { $set: { completedAt: ctx.clock.now() } },
    { upsert: true },
  );
  await audit(ctx, actor, "setup.complete", { type: "settings", id: STATE_ID });
}

export async function setupComplete(ctx: AppContext): Promise<boolean> {
  return Boolean((await readState(ctx))?.completedAt);
}
