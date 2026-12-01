/**
 * Order lifecycle as pure state machines. The API enforces them; every transition is
 * recorded in the order's append-only history with the actor and time.
 *
 * status:     placed → approved | rejected | cancelled;  approved → cancelled (only before sync)
 * sync:       not_applicable (mode none) | queued → syncing → synced | failed | unknown
 *             syncing → queued (Tally unreachable); failed → queued (retry);
 *             unknown → synced (exists / manual) | queued (re-send) | syncing (claimed with existence check)
 *             queued | failed → cancelled (order cancelled before reaching the books)
 * fulfilment: pending → packed → dispatched → delivered (forward only; steps may be skipped)
 */

export const ORDER_STATUSES = ["placed", "approved", "rejected", "cancelled"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const SYNC_STATES = [
  "not_applicable",
  "queued",
  "syncing",
  "synced",
  "failed",
  "unknown",
  "cancelled",
] as const;
export type SyncState = (typeof SYNC_STATES)[number];

export const FULFILMENT_STATES = ["pending", "packed", "dispatched", "delivered"] as const;
export type FulfilmentState = (typeof FULFILMENT_STATES)[number];

const STATUS_EDGES: Record<OrderStatus, readonly OrderStatus[]> = {
  placed: ["approved", "rejected", "cancelled"],
  approved: ["cancelled"],
  rejected: [],
  cancelled: [],
};

const SYNC_EDGES: Record<SyncState, readonly SyncState[]> = {
  not_applicable: [],
  queued: ["syncing", "cancelled"],
  syncing: ["synced", "failed", "unknown", "queued"],
  synced: [],
  failed: ["queued", "cancelled"],
  unknown: ["synced", "queued", "syncing"],
  cancelled: [],
};

/** Sync states in which the voucher is certainly not in the books. */
export const SYNC_STATES_SAFE_TO_CANCEL: readonly SyncState[] = [
  "not_applicable",
  "queued",
  "failed",
];

export type TransitionError =
  "INVALID_TRANSITION" | "ALREADY_SYNCED_OR_SYNCING" | "ALREADY_DISPATCHED" | "NOT_APPROVED";

export function canChangeStatus(
  from: OrderStatus,
  to: OrderStatus,
  ctx: { syncState?: SyncState | undefined; fulfilment?: FulfilmentState | undefined } = {},
): TransitionError | null {
  if (!STATUS_EDGES[from].includes(to)) return "INVALID_TRANSITION";
  if (from === "approved" && to === "cancelled") {
    const sync = ctx.syncState ?? "not_applicable";
    if (!SYNC_STATES_SAFE_TO_CANCEL.includes(sync)) return "ALREADY_SYNCED_OR_SYNCING";
    if (ctx.fulfilment === "dispatched" || ctx.fulfilment === "delivered") {
      return "ALREADY_DISPATCHED";
    }
  }
  return null;
}

export function canChangeSync(from: SyncState, to: SyncState): boolean {
  return SYNC_EDGES[from].includes(to);
}

export function canChangeFulfilment(
  status: OrderStatus,
  from: FulfilmentState,
  to: FulfilmentState,
): TransitionError | null {
  if (status !== "approved") return "NOT_APPROVED";
  return FULFILMENT_STATES.indexOf(to) > FULFILMENT_STATES.indexOf(from)
    ? null
    : "INVALID_TRANSITION";
}

export function canEditLines(status: OrderStatus): boolean {
  return status === "placed";
}

export function canCustomerCancel(status: OrderStatus): boolean {
  return status === "placed";
}

export function transitionErrorMessage(error: TransitionError): string {
  switch (error) {
    case "INVALID_TRANSITION":
      return "That change isn't possible for this order's current state.";
    case "ALREADY_SYNCED_OR_SYNCING":
      return "This invoice is already in (or being sent to) the accounting system, so it can't be cancelled here. Cancel it in Tally.";
    case "ALREADY_DISPATCHED":
      return "This order has already been dispatched.";
    case "NOT_APPROVED":
      return "Only approved orders can be packed or dispatched.";
  }
}

export const STATUS_LABELS: Record<OrderStatus, string> = {
  placed: "To review",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
};

export const SYNC_LABELS: Record<SyncState, string> = {
  not_applicable: "No accounting sync",
  queued: "Waiting for Tally",
  syncing: "Sending to Tally",
  synced: "In Tally",
  failed: "Tally rejected it",
  unknown: "Needs checking",
  cancelled: "Not sent (cancelled)",
};

export const FULFILMENT_LABELS: Record<FulfilmentState, string> = {
  pending: "Not packed",
  packed: "Packed",
  dispatched: "Dispatched",
  delivered: "Delivered",
};

/** Customer-facing status, merging lifecycle and fulfilment. */
export function customerStatusLabel(
  status: OrderStatus,
  fulfilment: FulfilmentState = "pending",
): string {
  if (status === "placed") return "Waiting for approval";
  if (status === "rejected") return "Not accepted";
  if (status === "cancelled") return "Cancelled";
  if (fulfilment === "delivered") return "Delivered";
  if (fulfilment === "dispatched") return "On the way";
  if (fulfilment === "packed") return "Packed";
  return "Approved";
}
