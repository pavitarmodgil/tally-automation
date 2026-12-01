/**
 * The WhatsApp conversation (§9). Interactive-first (list menu, reply buttons, CTA links)
 * but typed keywords always work. Free text that looks like an order is parsed and turned
 * into a pre-filled cart link — never placed automatically.
 */
import { randomUUID } from "node:crypto";
import {
  describeQty,
  customerStatusLabel,
  formatINR,
  formatOrderNumber,
  looksLikeOrder,
  parseOrderText,
  type CartLine,
} from "@tally/core";
import type { InboundMessage, SendResult } from "@tally/whatsapp";
import type { AppContext } from "../context.ts";
import type { Actor, CustomerDoc } from "../db/collections.ts";
import { issueOrderLink } from "./links.ts";
import { recordRegistration } from "./registrations.ts";
import { MENU_ROWS, text, type TextKey } from "./messages.ts";
import { send } from "./notify.ts";
import { placeCustomerOrder, usualItemIds } from "./orders.ts";
import { quoteFor } from "./quotes.ts";
import { customerReceivables } from "./receipts.ts";
import { getSettings } from "./settings.ts";

const REPEAT_TTL_MS = 30 * 60_000;
const STOP = /^(stop|unsubscribe|band karo|band)$/i;
const START = /^(start|subscribe|chalu|chalu karo)$/i;

const KEYWORDS: Array<[RegExp, string]> = [
  [/^(order|new order|naya order|new|form)$/i, "menu:order"],
  [/^(repeat|repeat order|same|wahi|dobara|same order)$/i, "menu:repeat"],
  [/^(status|order status|kahan|track)$/i, "menu:status"],
  [/^(balance|hisab|hisaab|baki|baaki|due|dues|outstanding|pay)$/i, "menu:balance"],
  [/^(help|talk|call|call me|baat karo|talk to us)$/i, "menu:help"],
  [/^(hi|hii+|hello|hey|menu|namaste|namaskar|start menu|sat sri akal)$/i, "menu"],
];

interface Reply {
  customer: CustomerDoc | null;
  to: string;
  event: string;
}

export async function handleInbound(ctx: AppContext, msg: InboundMessage): Promise<void> {
  const to = msg.from;
  const settings = await getSettings(ctx);
  const overrides = settings.whatsapp.texts;
  const t = (key: TextKey, values: Record<string, string | number | undefined> = {}) =>
    text(key, { business: settings.business.name, ...values }, overrides);
  const customer = await ctx.col.customers.findOne({ phones: to, active: true });
  const reply = (
    r: Omit<Reply, "to" | "customer">,
    summary: string,
    free: () => Promise<SendResult>,
  ) =>
    send(ctx, {
      to,
      customerId: customer?._id,
      event: r.event,
      summary,
      free,
      respectOptOut: false,
    });
  const say = (event: string, body: string) =>
    reply({ event }, body, () => ctx.whatsapp.sendText(to, body));

  const raw = msg.type === "text" ? msg.text.trim() : msg.type === "reply" ? msg.title : "";

  // Opt-out works for everyone, registered or not.
  if (msg.type === "text" && STOP.test(raw)) {
    if (customer)
      await ctx.col.customers.updateOne(
        { _id: customer._id },
        { $set: { optedOut: true, updatedAt: ctx.clock.now() } },
      );
    await say("opt_out", t("optedOut"));
    return;
  }
  if (msg.type === "text" && START.test(raw)) {
    if (customer)
      await ctx.col.customers.updateOne(
        { _id: customer._id },
        { $set: { optedOut: false, updatedAt: ctx.clock.now() } },
      );
    await say("opt_in", t("optedIn"));
    return;
  }

  if (!customer) {
    const reg = await recordRegistration(ctx, to, msg.profileName, raw || `[${msg.type}]`);
    await say("not_registered", t(reg.created ? "notRegistered" : "notRegisteredAgain"));
    return;
  }

  if (msg.type === "audio") {
    await say("voice_note", t("voiceNote"));
    return;
  }
  if (msg.type === "other") {
    await say("unsupported", t("unsupported"));
    return;
  }

  const action =
    msg.type === "reply" ? msg.replyId : (KEYWORDS.find(([re]) => re.test(raw))?.[1] ?? null);
  const actor: Actor = { kind: "customer", id: customer._id, name: customer.displayName };
  const name = customer.displayName;

  const sendLink = async (
    event: string,
    body: string,
    button: string,
    next?: string,
    draft?: CartLine[],
  ) => {
    const link = await issueOrderLink(ctx, actor, customer, { phone: to, draft });
    const url = next ? `${link.url}?next=${encodeURIComponent(next)}` : link.url;
    await reply({ event }, `${body} ${url}`, () => ctx.whatsapp.sendCtaUrl(to, body, button, url));
  };

  switch (action) {
    case "menu":
    case null:
      if (action === null && msg.type === "text") {
        const handled = await tryFreeTextOrder(ctx, customer, raw, sendLink, t);
        if (handled) return;
      }
      await reply({ event: "menu" }, action === null ? t("unknown") : t("menu", { name }), () =>
        ctx.whatsapp.sendList(
          to,
          action === null ? t("unknown") : t("menu", { name }),
          t("menuButton"),
          [{ rows: [...MENU_ROWS] }],
        ),
      );
      return;
    case "menu:order":
      await sendLink("order_link", t("orderLink", { name }), t("orderLinkButton"));
      return;
    case "menu:repeat":
      await offerRepeat(ctx, customer, to, reply, t, sendLink);
      return;
    case "repeat:place":
      await placeRepeat(ctx, customer, to, say, t);
      return;
    case "repeat:change": {
      const contact = await ctx.col.waContacts.findOne({ _id: to });
      await sendLink(
        "order_link",
        t("orderLink", { name }),
        t("orderLinkButton"),
        undefined,
        contact?.pendingRepeat?.lines,
      );
      return;
    }
    case "menu:status": {
      const orders = await ctx.col.orders
        .find({ customerId: customer._id, legacy: { $ne: true } })
        .sort({ createdAt: -1 })
        .limit(3)
        .toArray();
      if (orders.length === 0) {
        await say("status", t("noOrders"));
        return;
      }
      const lines = orders
        .map(
          (o) =>
            `${formatOrderNumber(o.number)} · ${customerStatusLabel(o.status, o.fulfilment.state)} · ${formatINR(o.pricing.totals.grandTotalPaise)}`,
        )
        .join("\n");
      await sendLink("status", t("status", { lines }), t("statusButton"), "/orders");
      return;
    }
    case "menu:balance": {
      const summary = await customerReceivables(ctx, customer);
      if (summary.balancePaise <= 0) {
        await say("balance", t("balanceNothing"));
        return;
      }
      await sendLink(
        "balance",
        t("balance", {
          balance: formatINR(summary.balancePaise),
          overdue: formatINR(summary.overduePaise),
        }),
        t("balanceButton"),
        "/account",
      );
      return;
    }
    case "menu:help":
      await say(
        "help",
        t("help", { phone: settings.business.phone ?? settings.business.whatsappNumber ?? "" }),
      );
      ctx.events.emit({ type: "help.requested", phone: to, customerId: customer._id });
      return;
    default:
      await say("unknown", t("unknown"));
  }
}

async function tryFreeTextOrder(
  ctx: AppContext,
  customer: CustomerDoc,
  message: string,
  sendLink: (
    event: string,
    body: string,
    button: string,
    next?: string,
    draft?: CartLine[],
  ) => Promise<void>,
  t: (key: TextKey, values?: Record<string, string | number | undefined>) => string,
): Promise<boolean> {
  const items = await ctx.col.items.find({ active: true }).toArray();
  const history = new Set(await usualItemIds(ctx, customer._id, 50));
  const parsed = parseOrderText(
    message,
    items.map((i) => ({
      id: i._id,
      displayName: i.displayName,
      tallyName: i.tallyName,
      aliases: i.aliases,
      unit: i.unit,
      packSize: i.packSize,
      packLabel: i.packLabel,
    })),
    { history },
  );
  if (!looksLikeOrder(parsed)) return false;
  const byId = new Map(items.map((i) => [i._id, i]));
  const lines = parsed.lines
    .map((l) => {
      const it = byId.get(l.itemId);
      const qty = it
        ? describeQty(l.qty, it.unit, { size: it.packSize, label: it.packLabel }, it.unitName)
        : String(l.qty);
      return `• ${qty} ${it?.displayName ?? ""}`.trim();
    })
    .join("\n");
  let notes = "";
  if (parsed.unparsed.length)
    notes += t("understoodUnparsed", { items: parsed.unparsed.join(", ") });
  if (parsed.ambiguous.length)
    notes += t("understoodAmbiguous", {
      items: parsed.ambiguous.map((a) => a.sourceText).join(", "),
    });
  const draft = parsed.lines.map((l) => ({ itemId: l.itemId, qty: l.qty }));
  await sendLink(
    "free_text_order",
    t("understood", { lines: lines || "—", notes }),
    t("understoodButton"),
    "/cart",
    draft,
  );
  return true;
}

async function offerRepeat(
  ctx: AppContext,
  customer: CustomerDoc,
  to: string,
  reply: (
    r: { event: string },
    summary: string,
    free: () => Promise<SendResult>,
  ) => Promise<unknown>,
  t: (key: TextKey, values?: Record<string, string | number | undefined>) => string,
  sendLink: (
    event: string,
    body: string,
    button: string,
    next?: string,
    draft?: CartLine[],
  ) => Promise<void>,
): Promise<void> {
  const last = await ctx.col.orders
    .find({
      customerId: customer._id,
      status: { $in: ["placed", "approved"] },
      legacy: { $ne: true },
    })
    .sort({ createdAt: -1 })
    .limit(1)
    .next();
  if (!last) {
    await reply({ event: "repeat" }, t("noHistory"), () =>
      ctx.whatsapp.sendText(to, t("noHistory")),
    );
    return;
  }
  const lines = last.lines.map((l) => ({ itemId: l.itemId, qty: l.qty }));
  const quote = await quoteFor(ctx, customer, lines, { allowDiscount: false });
  if (!quote.ok) {
    await sendLink(
      "repeat",
      t("repeatUnavailable"),
      t("orderLinkButton"),
      undefined,
      quote.lines.map((l) => ({ itemId: l.itemId, qty: l.qty })),
    );
    return;
  }
  await ctx.col.waContacts.updateOne(
    { _id: to },
    {
      $set: {
        pendingRepeat: { lines, expiresAt: new Date(ctx.clock.now().getTime() + REPEAT_TTL_MS) },
      },
    },
    { upsert: true },
  );
  const body = t("repeatSummary", {
    order: formatOrderNumber(last.number),
    lines: quote.lines.map((l) => `• ${describeQty(l.qty, l.unit)} ${l.displayName}`).join("\n"),
    total: formatINR(quote.totals.grandTotalPaise),
  });
  await reply({ event: "repeat" }, body, () =>
    ctx.whatsapp.sendButtons(to, body, [
      { id: "repeat:place", title: t("repeatPlace") },
      { id: "repeat:change", title: t("repeatChange") },
    ]),
  );
}

async function placeRepeat(
  ctx: AppContext,
  customer: CustomerDoc,
  to: string,
  say: (event: string, body: string) => Promise<unknown>,
  t: (key: TextKey, values?: Record<string, string | number | undefined>) => string,
): Promise<void> {
  const contact = await ctx.col.waContacts.findOne({ _id: to });
  const pending = contact?.pendingRepeat;
  if (!pending || pending.expiresAt <= ctx.clock.now()) {
    await say("repeat", t("repeatExpired"));
    return;
  }
  // The same pending offer always maps to the same idempotency key, so a double tap places one order.
  const key = `wa-repeat-${pending.expiresAt.getTime()}-${to.slice(-6)}`;
  try {
    const { order } = await placeCustomerOrder(ctx, customer, {
      lines: pending.lines,
      idempotencyKey: key,
      contactPhone: to,
      source: "whatsapp",
    });
    await ctx.col.waContacts.updateOne({ _id: to }, { $unset: { pendingRepeat: "" } });
    await say(
      "repeat_placed",
      t("repeatPlaced", {
        order: formatOrderNumber(order.number),
        total: formatINR(order.pricing.totals.grandTotalPaise),
      }),
    );
  } catch {
    await say("repeat", t("repeatUnavailable"));
  }
}

/** Unique id helper for tests and the simulator. */
export const newMessageId = () => `wamid.local.${randomUUID()}`;
