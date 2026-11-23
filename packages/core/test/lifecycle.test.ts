import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  FULFILMENT_LABELS,
  ORDER_STATUSES,
  STATUS_LABELS,
  SYNC_LABELS,
  SYNC_STATES,
  canChangeFulfilment,
  canChangeStatus,
  canChangeSync,
  canCustomerCancel,
  canEditLines,
  customerStatusLabel,
  transitionErrorMessage,
  type OrderStatus,
  type SyncState,
} from "../src/orders.ts";
import {
  PERMISSIONS,
  ROLES,
  ROLE_LABELS,
  can,
  isScopedToAssigned,
  type Permission,
  type Role,
} from "../src/permissions.ts";

describe("order status machine", () => {
  const allowed = new Set([
    "placed>approved",
    "placed>rejected",
    "placed>cancelled",
    "approved>cancelled",
  ]);
  for (const from of ORDER_STATUSES) {
    for (const to of ORDER_STATUSES) {
      const key = `${from}>${to}`;
      it(`${key} ${allowed.has(key) ? "allowed" : "refused"}`, () => {
        assert.equal(canChangeStatus(from, to) === null, allowed.has(key));
      });
    }
  }
  const cancelCases: Array<[SyncState, boolean]> = [
    ["not_applicable", true],
    ["queued", true],
    ["failed", true],
    ["syncing", false],
    ["synced", false],
    ["unknown", false],
  ];
  for (const [sync, ok] of cancelCases) {
    it(`approved→cancelled with sync ${sync}: ${ok ? "allowed" : "refused"}`, () => {
      const err = canChangeStatus("approved", "cancelled", { syncState: sync });
      assert.equal(err === null, ok);
      if (err) assert.equal(err, "ALREADY_SYNCED_OR_SYNCING");
    });
  }
  it("cannot cancel after dispatch", () => {
    assert.equal(
      canChangeStatus("approved", "cancelled", { syncState: "queued", fulfilment: "dispatched" }),
      "ALREADY_DISPATCHED",
    );
  });
  it("edits and customer cancels only while placed", () => {
    for (const s of ORDER_STATUSES) {
      assert.equal(canEditLines(s), s === "placed");
      assert.equal(canCustomerCancel(s), s === "placed");
    }
  });
});

describe("sync machine", () => {
  const allowed: Record<SyncState, SyncState[]> = {
    not_applicable: [],
    queued: ["syncing", "cancelled"],
    syncing: ["synced", "failed", "unknown", "queued"],
    synced: [],
    failed: ["queued", "cancelled"],
    unknown: ["synced", "queued", "syncing"],
    cancelled: [],
  };
  for (const from of SYNC_STATES) {
    for (const to of SYNC_STATES) {
      it(`${from}→${to}`, () => {
        assert.equal(canChangeSync(from, to), allowed[from].includes(to));
      });
    }
  }
});

describe("fulfilment machine", () => {
  it("moves forward only, on approved orders", () => {
    assert.equal(canChangeFulfilment("approved", "pending", "packed"), null);
    assert.equal(canChangeFulfilment("approved", "pending", "dispatched"), null);
    assert.equal(canChangeFulfilment("approved", "dispatched", "packed"), "INVALID_TRANSITION");
    assert.equal(canChangeFulfilment("approved", "delivered", "delivered"), "INVALID_TRANSITION");
    assert.equal(canChangeFulfilment("placed", "pending", "packed"), "NOT_APPROVED");
  });
  it("labels and messages exist for every state and error", () => {
    for (const s of ORDER_STATUSES) assert.ok(STATUS_LABELS[s as OrderStatus]);
    for (const s of SYNC_STATES) assert.ok(SYNC_LABELS[s]);
    assert.equal(Object.keys(FULFILMENT_LABELS).length, 4);
    for (const e of [
      "INVALID_TRANSITION",
      "ALREADY_SYNCED_OR_SYNCING",
      "ALREADY_DISPATCHED",
      "NOT_APPROVED",
    ] as const) {
      assert.ok(transitionErrorMessage(e).length > 10);
    }
  });
  it("customer-facing labels", () => {
    assert.equal(customerStatusLabel("placed"), "Waiting for approval");
    assert.equal(customerStatusLabel("rejected"), "Not accepted");
    assert.equal(customerStatusLabel("cancelled"), "Cancelled");
    assert.equal(customerStatusLabel("approved"), "Approved");
    assert.equal(customerStatusLabel("approved", "packed"), "Packed");
    assert.equal(customerStatusLabel("approved", "dispatched"), "On the way");
    assert.equal(customerStatusLabel("approved", "delivered"), "Delivered");
  });
});

describe("permission matrix", () => {
  const expectations: Array<[Permission, Role[]]> = [
    ["users.manage", ["owner"]],
    ["settings.manage", ["owner"]],
    ["audit.view", ["owner"]],
    ["bridge.manage", ["owner"]],
    ["data.export", ["owner"]],
    ["settings.view", ["owner", "manager"]],
    ["orders.discount", ["owner", "manager"]],
    ["adjustments.manage", ["owner", "manager"]],
    ["prices.manage", ["owner", "manager"]],
    ["catalog.manage", ["owner", "manager"]],
    ["customers.manage", ["owner", "manager"]],
    ["sync.resolve", ["owner", "manager"]],
    ["orders.approve", ["owner", "manager", "staff"]],
    ["orders.fulfil", ["owner", "manager", "staff"]],
    ["receipts.confirm", ["owner", "manager", "staff"]],
    ["orders.view_all", ["owner", "manager", "staff"]],
    ["orders.view_assigned", ["owner", "salesman"]],
    ["orders.create", ["owner", "manager", "staff", "salesman"]],
    ["receipts.record", ["owner", "manager", "staff", "salesman"]],
  ];
  for (const [perm, roles] of expectations) {
    it(`${perm}: ${roles.join(", ")}`, () => {
      for (const role of ROLES) assert.equal(can(role, perm), roles.includes(role), role);
    });
  }
  it("owner has every permission", () => {
    for (const p of PERMISSIONS) assert.equal(can("owner", p), true);
  });
  it("only salesmen are scoped to assigned customers", () => {
    assert.deepEqual(
      ROLES.filter((r) => isScopedToAssigned(r)),
      ["salesman"],
    );
    assert.equal(ROLE_LABELS.staff, "Order desk");
  });
});
