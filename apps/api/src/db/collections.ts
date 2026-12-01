/**
 * Collection document types and indexes. Every query path has an index (§12 Data).
 * Ids are UUID strings so they travel through URLs and JSON unchanged.
 */
import type { TallyDebtor, TallyStockItem } from "@tally/tally";
import type { RateLimitDoc } from "../http/rate-limit.ts";
import type { Collection, Db } from "mongodb";
import type {
  CartLine,
  FulfilmentState,
  IsoDate,
  OrderStatus,
  Paise,
  PricingSnapshot,
  RegistrationType,
  Role,
  SyncState,
} from "@tally/core";

export interface Actor {
  kind: "staff" | "customer" | "system" | "bridge";
  id: string;
  name: string;
  role?: Role | undefined;
}

export interface UserDoc {
  _id: string;
  username: string;
  name: string;
  role: Role;
  passwordHash: string;
  active: boolean;
  phone?: string | undefined;
  createdAt: Date;
  updatedAt: Date;
  passwordChangedAt: Date;
  /** SHA-256 of the device cookies this account signed in from (newest last, at most 10). */
  knownDevices?: string[] | undefined;
}

export interface SessionDoc {
  _id: string; // sha256(token)
  kind: "staff" | "customer";
  subjectId: string;
  createdAt: Date;
  lastSeenAt: Date;
  /** min(idle deadline, absolute deadline); TTL index removes the document. */
  expiresAt: Date;
  absoluteExpiresAt: Date;
  /** "Chrome on Windows" (staff sessions). */
  device?: string | undefined;
  /** Masked: "203.0.113.x". */
  ip?: string | undefined;
}

export interface LoginAttemptDoc {
  _id: string; // ip|username
  failures: number;
  lockedUntil?: Date | undefined;
  updatedAt: Date;
}

export interface CustomerDoc {
  /** Language for the customer web app (default English). */
  language?: "en" | "hi" | undefined;
  _id: string;
  displayName: string;
  tallyLedgerName: string;
  phones: string[];
  gstin?: string | undefined;
  stateCode: string;
  registrationType: RegistrationType;
  address?: string | undefined;
  priceListId?: string | undefined;
  salesmanId?: string | undefined;
  creditDays: number;
  creditLimitPaise?: Paise | undefined;
  creditHold: boolean;
  openingBalancePaise: Paise;
  openingBalanceDate: IsoDate;
  itemPrices: Record<string, Paise>;
  optedOut: boolean;
  lastReminderAt?: Date | undefined;
  active: boolean;
  notes?: string | undefined;
  createdAt: Date;
  updatedAt: Date;
}

export interface CategoryDoc {
  _id: string;
  name: string;
  sortOrder: number;
}

export interface ItemDoc {
  _id: string;
  tallyName: string;
  displayName: string;
  categoryId?: string | undefined;
  aliases: string[];
  hsn: string;
  gstRateBp: number;
  unit: string;
  packSize?: number | undefined;
  packLabel?: string | undefined;
  /** Customer-facing unit name ("cone"); default derived from the Tally unit. */
  unitName?: string | undefined;
  moq: number;
  step: number;
  maxQty?: number | undefined;
  basePricePaise: Paise;
  active: boolean;
  outOfStock: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface PriceListDoc {
  _id: string;
  name: string;
  prices: Record<string, Paise>;
  createdAt: Date;
  updatedAt: Date;
}

export interface RegistrationDoc {
  _id: string;
  phone: string;
  profileName?: string | undefined;
  firstMessage: string;
  status: "pending" | "approved" | "dismissed";
  customerId?: string | undefined;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrderLinkDoc {
  _id: string; // sha256(token)
  customerId: string;
  phone?: string | undefined;
  draft?: CartLine[] | undefined;
  createdBy: Actor;
  createdAt: Date;
  expiresAt: Date;
  usedAt?: Date | undefined;
}

export interface OrderHistoryEntry {
  at: Date;
  actor: Actor;
  action: string;
  note?: string | undefined;
}

export interface OrderEdit {
  at: Date;
  by: Actor;
  changes: Array<{
    itemId: string;
    displayName: string;
    fromQty: number;
    toQty: number;
    fromDiscountBp?: number | undefined;
    toDiscountBp?: number | undefined;
  }>;
}

export interface CustomerSnapshot {
  displayName: string;
  tallyLedgerName: string;
  gstin?: string | undefined;
  stateCode: string;
  registrationType: RegistrationType;
  address?: string | undefined;
  salesmanId?: string | undefined;
}

export interface OrderSync {
  state: SyncState;
  jobId?: string | undefined;
  hint?: string | undefined;
  updatedAt: Date;
}

export interface OrderDoc {
  _id: string;
  number: number;
  customerId: string;
  customer: CustomerSnapshot;
  source: "web" | "staff" | "whatsapp" | "legacy";
  contactPhone?: string | undefined;
  idempotencyKey?: string | undefined;
  createdBy: Actor;
  status: OrderStatus;
  sync: OrderSync | null;
  fulfilment: {
    state: FulfilmentState;
    packedAt?: Date | undefined;
    dispatchedAt?: Date | undefined;
    deliveredAt?: Date | undefined;
  };
  lines: CartLine[];
  pricing: PricingSnapshot;
  invoice?:
    { number: string; fy: string; seq: number; date: IsoDate; dueDate: IsoDate } | undefined;
  customerNote?: string | undefined;
  internalNote?: string | undefined;
  requestedDate?: IsoDate | undefined;
  rejectReason?: string | undefined;
  cancelReason?: string | undefined;
  creditHold: boolean;
  edits: OrderEdit[];
  history: OrderHistoryEntry[];
  legacy?: boolean | undefined;
  createdAt: Date;
  updatedAt: Date;
  approvedAt?: Date | undefined;
}

export type SyncJobState = Exclude<SyncState, "not_applicable">;

export interface SyncAttempt {
  at: Date;
  outcome:
    "created" | "rejected" | "unreachable" | "lease_expired" | "manual" | "exists" | "check_failed";
  summary: string;
  raw?: string | undefined;
}

export interface SyncJobDoc {
  _id: string;
  kind: "sales" | "receipt";
  refId: string;
  docNumber: string;
  docDate: IsoDate;
  state: SyncJobState;
  attempts: number;
  nextAttemptAt: Date;
  leaseUntil?: Date | undefined;
  claimedBy?: string | undefined;
  /** Set when a lease expired: ask Tally whether the voucher exists before posting. */
  verifyBeforePost: boolean;
  /** Existence checks that failed in a row; after 5 the job waits for a person. */
  checkFailures?: number | undefined;
  /** True when automatic retries stopped and staff must resolve the job. */
  manualOnly?: boolean | undefined;
  hint?: string | undefined;
  lineErrors?: string[] | undefined;
  lastVchId?: string | undefined;
  log: SyncAttempt[];
  createdAt: Date;
  updatedAt: Date;
}

export type PaymentMode = "upi" | "cash" | "cheque" | "bank_transfer";

export interface ReceiptDoc {
  _id: string;
  number?: string | undefined;
  customerId: string;
  amountPaise: Paise;
  mode: PaymentMode;
  date: IsoDate;
  reference?: string | undefined;
  allocations: Array<{ orderId: string; invoiceNumber: string; amountPaise: Paise }>;
  status: "pending" | "confirmed" | "rejected";
  source: "staff" | "customer" | "delivery";
  orderId?: string | undefined;
  createdBy: Actor;
  confirmedBy?: Actor | undefined;
  confirmedAt?: Date | undefined;
  rejectReason?: string | undefined;
  sync: OrderSync | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface AdjustmentDoc {
  _id: string;
  customerId: string;
  amountPaise: Paise;
  date: IsoDate;
  reason: string;
  createdBy: Actor;
  createdAt: Date;
}

export interface NotificationDoc {
  _id: string;
  to: string;
  customerId?: string | undefined;
  orderId?: string | undefined;
  event: string;
  mode: "free" | "template" | "none";
  status: "sent" | "delivered" | "read" | "failed" | "not_sent";
  reason?: string | undefined;
  providerMessageId?: string | undefined;
  summary: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface WaInboundDoc {
  _id: string;
  from: string;
  at: Date;
}

export interface WaContactDoc {
  _id: string; // E.164
  lastInboundAt?: Date | undefined;
  pendingRepeat?: { lines: CartLine[]; expiresAt: Date } | undefined;
  lastReminderAt?: Date | undefined;
}

export interface AuditDoc {
  _id: string;
  at: Date;
  actor: Actor;
  action: string;
  entity: { type: string; id: string };
  before?: Record<string, unknown> | undefined;
  after?: Record<string, unknown> | undefined;
  meta?: Record<string, unknown> | undefined;
}

export interface CounterDoc {
  _id: string;
  seq: number;
}

export interface BridgeStatusDoc {
  _id: "bridge";
  lastHeartbeatAt?: Date | undefined;
  tallyReachable: boolean;
  agentVersion?: string | undefined;
  lastSyncAt?: Date | undefined;
  offlineSince?: Date | undefined;
  /** SHA-256 of the bridge API key; the key itself is shown once when created. */
  keyHash?: string | undefined;
  keyPrefix?: string | undefined;
  keyCreatedAt?: Date | undefined;
  mastersRequestedAt?: Date | undefined;
  /** The owner asked for the "Import from Tally" lists (V-1.15). */
  importRequestedAt?: Date | undefined;
}

export interface LockDoc {
  _id: string;
  owner: string;
  until: Date;
}

export interface MastersDoc {
  _id: "tally";
  fetchedAt: Date;
  ledgers: string[];
  stockItems: Array<{ name: string; baseUnits?: string | undefined }>;
  units: string[];
}

/** The latest "Import from Tally" lists sent by the bridge. */
export interface TallyImportDoc {
  _id: "latest";
  fetchedAt: Date;
  stockItems: TallyStockItem[];
  debtors: TallyDebtor[];
  /** Set when Tally refused the fetch; the lists are then empty. */
  error?: string;
}

export interface Collections {
  users: Collection<UserDoc>;
  sessions: Collection<SessionDoc>;
  loginAttempts: Collection<LoginAttemptDoc>;
  customers: Collection<CustomerDoc>;
  categories: Collection<CategoryDoc>;
  items: Collection<ItemDoc>;
  priceLists: Collection<PriceListDoc>;
  registrations: Collection<RegistrationDoc>;
  orderLinks: Collection<OrderLinkDoc>;
  orders: Collection<OrderDoc>;
  syncJobs: Collection<SyncJobDoc>;
  receipts: Collection<ReceiptDoc>;
  adjustments: Collection<AdjustmentDoc>;
  notifications: Collection<NotificationDoc>;
  waInbound: Collection<WaInboundDoc>;
  waContacts: Collection<WaContactDoc>;
  auditLog: Collection<AuditDoc>;
  counters: Collection<CounterDoc>;
  bridge: Collection<BridgeStatusDoc>;
  locks: Collection<LockDoc>;
  masters: Collection<MastersDoc>;
  tallyImport: Collection<TallyImportDoc>;
  rateLimits: Collection<RateLimitDoc>;
  settings: Collection<{ _id: string } & Record<string, unknown>>;
}

export function collections(db: Db): Collections {
  return {
    users: db.collection("users"),
    sessions: db.collection("sessions"),
    loginAttempts: db.collection("loginAttempts"),
    customers: db.collection("customers"),
    categories: db.collection("categories"),
    items: db.collection("items"),
    priceLists: db.collection("priceLists"),
    registrations: db.collection("registrations"),
    orderLinks: db.collection("orderLinks"),
    orders: db.collection("orders"),
    syncJobs: db.collection("syncJobs"),
    receipts: db.collection("receipts"),
    adjustments: db.collection("adjustments"),
    notifications: db.collection("notifications"),
    waInbound: db.collection("waInbound"),
    waContacts: db.collection("waContacts"),
    auditLog: db.collection("auditLog"),
    counters: db.collection("counters"),
    bridge: db.collection("bridge"),
    locks: db.collection("locks"),
    masters: db.collection("masters"),
    tallyImport: db.collection("tallyImport"),
    rateLimits: db.collection("rateLimits"),
    settings: db.collection("settings"),
  };
}

/** Create every index (idempotent). Called at boot. */
export async function ensureIndexes(c: Collections): Promise<void> {
  const day = 86_400;
  await Promise.all([
    c.users.createIndex({ username: 1 }, { unique: true }),
    c.sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.rateLimits.createIndex({ resetTime: 1 }, { expireAfterSeconds: 0 }),
    c.sessions.createIndex({ kind: 1, subjectId: 1 }),
    c.loginAttempts.createIndex({ updatedAt: 1 }, { expireAfterSeconds: day }),
    c.customers.createIndex(
      { phones: 1 },
      { unique: true, partialFilterExpression: { "phones.0": { $exists: true } } },
    ),
    c.customers.createIndex({ displayName: 1 }),
    c.customers.createIndex({ salesmanId: 1 }),
    c.customers.createIndex({ tallyLedgerName: 1 }),
    c.categories.createIndex({ sortOrder: 1, name: 1 }),
    c.items.createIndex({ tallyName: 1 }, { unique: true }),
    c.items.createIndex({ categoryId: 1, sortOrder: 1 }),
    c.priceLists.createIndex({ name: 1 }, { unique: true }),
    c.registrations.createIndex({ phone: 1, status: 1 }),
    c.registrations.createIndex({ status: 1, createdAt: -1 }),
    c.orderLinks.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 30 * day }),
    c.orderLinks.createIndex({ customerId: 1, createdAt: -1 }),
    c.orders.createIndex({ number: 1 }, { unique: true }),
    c.orders.createIndex({ status: 1, createdAt: -1 }),
    c.orders.createIndex({ customerId: 1, createdAt: -1 }),
    c.orders.createIndex({ createdAt: -1 }),
    c.orders.createIndex(
      { customerId: 1, idempotencyKey: 1 },
      { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } },
    ),
    c.orders.createIndex(
      { "invoice.number": 1 },
      { unique: true, partialFilterExpression: { "invoice.number": { $type: "string" } } },
    ),
    c.orders.createIndex({ "sync.state": 1, updatedAt: -1 }),
    c.orders.createIndex({ "customer.salesmanId": 1, createdAt: -1 }),
    c.syncJobs.createIndex({ state: 1, nextAttemptAt: 1 }),
    c.syncJobs.createIndex({ state: 1, leaseUntil: 1 }),
    c.syncJobs.createIndex({ kind: 1, refId: 1 }, { unique: true }),
    c.receipts.createIndex({ customerId: 1, date: -1 }),
    c.receipts.createIndex({ status: 1, createdAt: -1 }),
    c.receipts.createIndex(
      { number: 1 },
      { unique: true, partialFilterExpression: { number: { $type: "string" } } },
    ),
    c.adjustments.createIndex({ customerId: 1, date: 1 }),
    c.notifications.createIndex({ orderId: 1, createdAt: 1 }),
    c.notifications.createIndex({ customerId: 1, createdAt: -1 }),
    c.notifications.createIndex({ providerMessageId: 1 }),
    c.waInbound.createIndex({ at: 1 }, { expireAfterSeconds: 7 * day }),
    c.auditLog.createIndex({ at: -1 }),
    c.auditLog.createIndex({ "entity.type": 1, "entity.id": 1, at: -1 }),
    c.auditLog.createIndex({ action: 1, at: -1 }),
  ]);
}
