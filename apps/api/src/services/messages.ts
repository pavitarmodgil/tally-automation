/**
 * WhatsApp message texts. Plain English that reads naturally to Hinglish speakers.
 * Each text can be overridden in Settings → WhatsApp → texts; `{placeholders}` are filled in.
 * Template parameter order (for Meta-approved utility templates) is documented in docs/WHATSAPP.md.
 */
import type { TemplateKey } from "../settings.ts";

export const TEXTS = {
  menu: "Hi {name}! What would you like to do?",
  menuButton: "Menu",
  unknown:
    'Sorry, I didn\'t get that. Pick an option from the menu, or type your order like "10 kulfi 2 fries".',
  orderLink: "Here is your order form, {name}. It opens in your browser and is valid for 7 days.",
  orderLinkButton: "Open order form",
  notRegistered:
    "Hello! This number isn't registered with {business} yet. We've told the owner, who will add you soon.",
  notRegisteredAgain: "We've already told {business} about you. They'll add you soon.",
  voiceNote:
    'Sorry, I can\'t listen to voice notes yet. Please type your order (like "10 kulfi 2 fries") or tap New order.',
  unsupported: "Sorry, I can only read text messages. Please type your order or tap New order.",
  understood:
    "I understood:\n{lines}{notes}\n\nTap below to check prices and confirm. Nothing is ordered until you confirm.",
  understoodButton: "Review & confirm",
  understoodUnparsed: "\n\nI couldn't place: {items}",
  understoodAmbiguous: "\n\nPlease pick the right item for: {items}",
  noHistory: "You haven't ordered before. Tap New order to start.",
  repeatSummary:
    "Your last order ({order}):\n{lines}\n\nTotal at today's prices: {total}. Place it again?",
  repeatPlace: "Place order",
  repeatChange: "Change",
  repeatUnavailable:
    "Some items from your last order aren't available now. Please use the order form.",
  repeatExpired: 'That repeat order expired. Send "repeat" to see it again.',
  repeatPlaced: "Done! Order {order} placed ({total}). We'll message you when it's approved.",
  status: "Your recent orders:\n{lines}",
  statusButton: "My orders",
  noOrders: "You have no orders yet. Tap New order to start.",
  balance: "Outstanding: {balance}\nOverdue: {overdue}",
  balanceNothing: "You have nothing to pay right now. Thank you!",
  balanceButton: "Pay now",
  help: "Our team will call you shortly. You can also reach us at {phone}.",
  optedOut:
    "You won't get updates or reminders from {business} any more. Send START to turn them back on.",
  optedIn: "Updates are back on. Send STOP any time to turn them off.",
  orderReceived:
    "Thanks {name}! We got your order {order} ({total}). We'll message you when it's approved.",
  orderApproved: "Your order {order} is approved. Invoice {invoice}, total {total}.",
  orderChanged: "Your order {order} is approved with changes: {changes}. New total {total}.",
  orderRejected:
    "Sorry, we couldn't accept order {order}: {reason}. Please call us if you have questions.",
  orderCancelled: "Your order {order} was cancelled: {reason}.",
  orderDispatched: "Your order {order} is on the way.",
  orderDelivered: "Your order {order} was delivered. Thank you!",
  invoiceCaption: "Invoice {invoice} ({total})",
  paymentReceived: "We received {amount} (receipt {receipt}). Thank you! Balance: {balance}.",
  paymentReminder:
    "Hi {name}, a gentle reminder: {overdue} is overdue (total outstanding {balance}). Pay here: {link}",
  staffNewOrder: "New order {order} from {customer}: {total}{hold}. Review: {url}",
  staffPaid: "{customer} says they paid {amount} (UTR {utr}). Confirm: {url}",
  staffRegistration: 'Unknown number {phone} ({profile}) wrote: "{message}". Add them: {url}',
  staffHelp: "{customer} ({phone}) asked to talk to someone.",
} as const;

export type TextKey = keyof typeof TEXTS;

export function fill(
  template: string,
  values: Record<string, string | number | undefined>,
): string {
  return template.replace(/\{(\w+)\}/g, (_m, k: string) => String(values[k] ?? ""));
}

export function text(
  key: TextKey,
  values: Record<string, string | number | undefined> = {},
  overrides: Partial<Record<string, string>> = {},
): string {
  return fill(overrides[key] ?? TEXTS[key], values);
}

/** Template body parameters, in order, for each utility template (docs/WHATSAPP.md). */
export const TEMPLATE_PARAMS: Record<TemplateKey, readonly string[]> = {
  order_received: ["customer name", "order number", "order total"],
  order_approved: ["order number", "invoice number", "invoice total"],
  order_changed: ["order number", "changes", "new total"],
  order_rejected: ["order number", "reason"],
  invoice_ready: ["invoice number", "invoice total"],
  payment_reminder: ["customer name", "overdue amount", "outstanding amount", "payment link"],
  payment_received: ["amount", "receipt number", "balance"],
  staff_alert: ["message"],
};

/**
 * The template bodies to submit to Meta (Utility category), with {{n}} in TEMPLATE_PARAMS
 * order. docs/WHATSAPP.md lists the same texts; the simulator renders sends with them.
 */
export const TEMPLATE_BODIES: Record<TemplateKey, string> = {
  order_received:
    "Thanks {{1}}! We got your order {{2}} ({{3}}). We'll message you when it's approved.",
  order_approved: "Your order {{1}} is approved. Invoice {{2}}, total {{3}}.",
  order_changed: "Your order {{1}} is approved with changes: {{2}}. New total {{3}}.",
  order_rejected:
    "Sorry, we couldn't accept order {{1}}: {{2}}. Please call us if you have questions.",
  invoice_ready: "Your invoice {{1}} ({{2}}) is ready.",
  payment_reminder:
    "Hi {{1}}, a gentle reminder: {{2}} is overdue (total outstanding {{3}}). Pay here: {{4}}",
  payment_received: "We received {{1}} (receipt {{2}}). Thank you! Balance: {{3}}.",
  staff_alert: "{{1}}",
};

/** Fill a template body's {{n}} placeholders (1-based) with its parameters. */
export function renderTemplateBody(key: TemplateKey, params: readonly string[]): string {
  return TEMPLATE_BODIES[key].replace(
    /\{\{(\d+)\}\}/g,
    (_m, n: string) => params[Number(n) - 1] ?? "",
  );
}

export const MENU_ROWS = [
  { id: "menu:order", title: "New order", description: "Get your order form" },
  { id: "menu:repeat", title: "Repeat last order", description: "Same items, today's prices" },
  { id: "menu:status", title: "Order status", description: "Your last 3 orders" },
  { id: "menu:balance", title: "My balance", description: "Outstanding and pay by UPI" },
  { id: "menu:help", title: "Talk to us", description: "We'll call you back" },
] as const;
