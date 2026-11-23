/**
 * Every customer-facing string lives here. English is the base; Hindi is in hi.ts and is
 * chosen per customer (setLanguage). `t("key", { name })` fills `{name}` placeholders.
 */
import { hi, hiLabels } from "./hi.ts";

export const en = {
  appLoading: "Loading…",
  offline: "You're offline. We'll retry when you're back.",
  retry: "Try again",
  back: "Back",
  close: "Close",
  cancel: "Cancel",
  // Link exchange / session
  opening: "Opening your order form…",
  linkProblemTitle: "This link can't be used",
  linkProblemBody:
    "Order links work once and for 7 days. Ask for a new one on WhatsApp; it takes a second.",
  getNewLink: "Get a new link on WhatsApp",
  sessionEndedTitle: "Please open your latest link",
  sessionEndedBody: "For your security, open the order link we sent you on WhatsApp.",
  welcomeTitle: "Order on WhatsApp",
  welcomeBody: 'Send "order" to your distributor on WhatsApp to get your personal order link.',
  // Shop
  search: "Search items",
  allItems: "All",
  usualItems: "Your usual items",
  otherItems: "Other items",
  usualTag: "usual",
  repeatTitle: "Repeat order {label}",
  repeatMeta: "{count} items · {total} last time · prices may have changed",
  repeatAction: "Repeat",
  addForMin: "Add {more} more for the minimum order ({min})",
  minReached: "Minimum order reached",
  noResults: 'No items match "{q}".',
  outOfStock: "Out of stock",
  inclGst: "incl. GST",
  plusGst: "+ {rate}% GST",
  pack: "{label} of {size}",
  perUnit: "{price} / {unit}",
  perPack: "{price} per {pack}",
  orderInPacks: "Order in {packs}",
  orderInUnits: "Order in {units}",
  packWord: "pack",
  minQty: "Min {moq}",
  stepQty: "in {step}s",
  decrease: "Decrease {item}",
  increase: "Increase {item}",
  quantity: "Quantity of {item}",
  cartItems: "{count} items",
  cartItem: "1 item",
  estimate: "estimate",
  reviewOrder: "Review order",
  creditHold:
    "Your account is on credit hold. You can still order; we'll call you before approving.",
  cutoff: "{note}",
  // Review
  reviewTitle: "Review your order",
  taxable: "Taxable value",
  cgst: "CGST",
  sgst: "SGST",
  igst: "IGST",
  roundOff: "Round off",
  total: "Total",
  noteLabel: "Note for us (optional)",
  notePlaceholder: "Delivery time, gate number…",
  dateLabel: "Deliver on (optional)",
  placeOrder: "Place order",
  placing: "Placing your order…",
  minOrder: "Minimum order is {min}. Add {more} more.",
  pricesChanged:
    "Prices changed since you opened the cart. Please check the new total and place the order again.",
  priceWas: "was {old}, now {new}",
  removedItem: "no longer available",
  emptyCart: "Your cart is empty.",
  // Confirmation
  thanksTitle: "Order {order} placed",
  thanksBody: "We'll WhatsApp you when it's approved.",
  myOrders: "My orders",
  backToWhatsApp: "Back to WhatsApp",
  // Orders
  ordersTitle: "My orders",
  noOrdersYet: "No orders yet.",
  startOrder: "Start an order",
  invoice: "Invoice",
  viewInvoice: "View invoice",
  downloadPdf: "Download PDF",
  reorder: "Order again",
  cancelOrder: "Cancel order",
  cancelConfirm: "Cancel order {order}? This can't be undone.",
  cancelled: "Order cancelled.",
  reorderNote: "Prices are today's prices.",
  history: "History",
  // Account
  accountTitle: "My account",
  balance: "Outstanding",
  overdue: "Overdue",
  notDue: "Not due",
  days1to30: "1–30 days",
  days31to60: "31–60 days",
  days60plus: "60+ days",
  openInvoices: "Open invoices",
  payments: "Payments",
  pending: "Waiting for confirmation",
  confirmed: "Received",
  pay: "Pay {amount}",
  payWithUpi: "Scan with any UPI app",
  paidButton: "I've paid",
  paidTitle: "Tell us about your payment",
  amountLabel: "Amount (₹)",
  utrLabel: "UTR / reference number",
  utrHelp: "12 digits in your UPI app's payment details.",
  submitPayment: "Send",
  paymentThanks: "Thanks! We'll confirm your payment shortly.",
  nothingToPay: "Nothing to pay right now.",
  dueOn: "Due {date}",
  daysLate: "{days} days late",
  // Navigation
  navShop: "Shop",
  navOrders: "Orders",
  navAccount: "Account",
  language: "Language",
  switchLanguage: "हिंदी",
  switchLanguageLabel: "हिंदी में देखें (Switch to Hindi)",
} as const;

export type Key = keyof typeof en;
export type Lang = "en" | "hi";

let current: Lang = "en";

export function setLanguage(lang: Lang): void {
  current = lang;
  if (typeof document !== "undefined") document.documentElement.lang = lang;
}

export function getLanguage(): Lang {
  return current;
}

export function t(key: Key, values: Record<string, string | number> = {}): string {
  const text = (current === "hi" ? hi[key] : undefined) ?? en[key];
  return text.replace(/\{(\w+)\}/g, (_m, k: string) => String(values[k] ?? ""));
}

/** A label the server sent in English (e.g. order status), in the customer's language. */
export function tl(label: string): string {
  return current === "hi" ? (hiLabels[label] ?? label) : label;
}
