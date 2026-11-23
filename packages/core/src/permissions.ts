/**
 * Staff roles and the permission matrix. Every staff API route declares one
 * permission; a table-driven test covers every route × role.
 *
 * Salesman permissions are additionally scoped to customers assigned to them
 * (enforced in the services, not by this matrix).
 */

export const ROLES = ["owner", "manager", "staff", "salesman"] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  "dashboard.view",
  "orders.view_all",
  "orders.view_assigned",
  "orders.create",
  "orders.edit",
  "orders.discount",
  "orders.approve",
  "orders.reject",
  "orders.cancel",
  "orders.fulfil",
  "sync.view",
  "sync.retry",
  "sync.resolve",
  "customers.view",
  "customers.manage",
  "customers.send_link",
  "customers.revoke_sessions",
  "registrations.manage",
  "catalog.view",
  "catalog.manage",
  "prices.manage",
  "receipts.view",
  "receipts.record",
  "receipts.confirm",
  "adjustments.manage",
  "reminders.send",
  "reports.picking",
  "settings.view",
  "settings.manage",
  "bridge.manage",
  "users.manage",
  "audit.view",
  "simulator.use",
  /** Owner only: download everything as a ZIP of CSVs (V-2.4). */
  "data.export",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const STAFF: readonly Permission[] = [
  "dashboard.view",
  "orders.view_all",
  "orders.create",
  "orders.edit",
  "orders.approve",
  "orders.reject",
  "orders.cancel",
  "orders.fulfil",
  "sync.view",
  "sync.retry",
  "customers.view",
  "customers.send_link",
  "registrations.manage",
  "catalog.view",
  "receipts.view",
  "receipts.record",
  "receipts.confirm",
  "reminders.send",
  "reports.picking",
  "simulator.use",
];

const MANAGER: readonly Permission[] = [
  ...STAFF,
  "orders.discount",
  "sync.resolve",
  "customers.manage",
  "customers.revoke_sessions",
  "catalog.manage",
  "prices.manage",
  "adjustments.manage",
  "settings.view",
];

const SALESMAN: readonly Permission[] = [
  "dashboard.view",
  "orders.view_assigned",
  "orders.create",
  "customers.view",
  "customers.send_link",
  "catalog.view",
  "receipts.view",
  "receipts.record",
];

export const ROLE_PERMISSIONS: Readonly<Record<Role, ReadonlySet<Permission>>> = {
  owner: new Set(PERMISSIONS),
  manager: new Set(MANAGER),
  staff: new Set(STAFF),
  salesman: new Set(SALESMAN),
};

export function can(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}

/** True when the role only sees customers assigned to it. */
export function isScopedToAssigned(role: Role): boolean {
  return !can(role, "orders.view_all");
}

export const ROLE_LABELS: Record<Role, string> = {
  owner: "Owner",
  manager: "Manager",
  staff: "Order desk",
  salesman: "Salesman",
};
