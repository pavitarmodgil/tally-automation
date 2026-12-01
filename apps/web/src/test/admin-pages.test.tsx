/**
 * V-2.1: every button that changes data on Catalog, Users, Accounting sync and Settings sends
 * the right request, and server errors reach the person.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AdminApp from "../admin/AdminApp.tsx";
import { RouterProvider } from "../lib/router.tsx";
import { fakeApi } from "./fakeApi.ts";

const me = (permissions: string[], role = "owner") => ({
  user: { id: "u1", username: "asha", name: "Asha Owner", role },
  permissions: ["dashboard.view", ...permissions],
  business: { name: "Demo Frozen Foods", initials: "DF" },
  accountingMode: "tally",
  rejectReasons: [],
  demo: true,
  simulator: false,
  setupComplete: true,
});

const open = (path: string) => {
  window.history.replaceState(null, "", path);
  render(
    <RouterProvider>
      <AdminApp />
    </RouterProvider>,
  );
};
const fill = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const bodyOf = (calls: ReturnType<typeof fakeApi>, method: string, path: string) =>
  calls.filter((c) => c.method === method && c.path === path).map((c) => c.body);

afterEach(() => vi.unstubAllGlobals());

const ITEM = {
  id: "i1",
  tallyName: "Kulfi_Punjabi_60ml",
  displayName: "Punjabi Kulfi 60 ml",
  aliases: [],
  hsn: "2105",
  gstRateBp: 500,
  unit: "pcs",
  moq: 1,
  step: 1,
  basePricePaise: 2500,
  active: true,
  outOfStock: false,
  sortOrder: 0,
};

describe("catalog", () => {
  it("toggles active and stock, adds an item (showing the server's error first), adds a category", async () => {
    const calls = fakeApi({
      "GET /api/admin/me": () => ({ body: me(["catalog.view", "catalog.manage"]) }),
      "GET /api/admin/items": () => ({ body: { items: [ITEM] } }),
      "GET /api/admin/categories": () => ({
        body: { categories: [{ id: "c1", name: "Kulfi", sortOrder: 0 }] },
      }),
      "PATCH /api/admin/items/i1": () => ({ body: { item: ITEM } }),
      "POST /api/admin/items": [
        () => ({
          status: 400,
          body: { error: { code: "VALIDATION", message: "HSN is 4–8 digits" } },
        }),
        () => ({ status: 201, body: { item: { ...ITEM, id: "i2" } } }),
      ],
      "POST /api/admin/categories": () => ({ status: 201, body: { category: {} } }),
    });
    open("/admin/catalog");
    fireEvent.click(await screen.findByLabelText("Punjabi Kulfi 60 ml active"));
    fireEvent.click(screen.getByLabelText("Punjabi Kulfi 60 ml in stock"));
    await waitFor(() =>
      expect(bodyOf(calls, "PATCH", "/api/admin/items/i1")).toEqual([
        { active: false },
        { outOfStock: true },
      ]),
    );

    fireEvent.click(screen.getByRole("button", { name: "Add item" }));
    fill("Tally stock name (exact)", "Kulfi_Mango_60ml");
    fill("Name customers see", "Mango Kulfi 60 ml");
    fill("Category", "c1");
    fill("HSN", "21");
    fill("GST %", "5");
    fill("Tally unit (exact)", "pcs");
    fill("Base price (₹, before GST)", "28.50");
    fill("Pack size (optional)", "24");
    fill("Pack name (peti, box…)", "peti");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("HSN is 4–8 digits")).toBeTruthy();
    fill("HSN", "2105");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodyOf(calls, "POST", "/api/admin/items")).toHaveLength(2));
    expect(bodyOf(calls, "POST", "/api/admin/items")[1]).toMatchObject({
      tallyName: "Kulfi_Mango_60ml",
      displayName: "Mango Kulfi 60 ml",
      categoryId: "c1",
      hsn: "2105",
      gstRateBp: 500,
      unit: "pcs",
      basePricePaise: 2850,
      packSize: 24,
      packLabel: "peti",
      moq: 1,
      step: 1,
      maxQty: null,
    });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());

    fill("New category", "Cones");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() =>
      expect(bodyOf(calls, "POST", "/api/admin/categories")).toEqual([
        { name: "Cones", sortOrder: 1 },
      ]),
    );
  });

  it("CSV import: check first, import only when the check is clean", async () => {
    const calls = fakeApi({
      "GET /api/admin/me": () => ({ body: me(["catalog.view", "catalog.manage"]) }),
      "GET /api/admin/items": () => ({ body: { items: [ITEM] } }),
      "GET /api/admin/categories": () => ({ body: { categories: [] } }),
      "POST /api/admin/items/import": [
        () => ({
          body: {
            report: {
              dryRun: true,
              created: 1,
              updated: 0,
              errors: [{ row: 3, message: "GST rate must be 0, 5, 12, 18 or 28" }],
            },
          },
        }),
        () => ({ body: { report: { dryRun: true, created: 2, updated: 0, errors: [] } } }),
        () => ({ body: { report: { dryRun: false, created: 2, updated: 0, errors: [] } } }),
      ],
    });
    open("/admin/catalog");
    fireEvent.click(await screen.findByRole("button", { name: "Import CSV" }));
    const csv = "tallyName,displayName\nA,B\n";
    const file = new File([csv], "items.csv", { type: "text/csv" });
    if (!("text" in file)) Object.assign(file, { text: async () => csv });
    fireEvent.change(screen.getByLabelText("CSV file"), { target: { files: [file] } });
    const check = screen.getByRole("button", { name: "Check" });
    await waitFor(() => expect((check as HTMLButtonElement).disabled).toBe(false));
    const importBtn = screen.getByRole("button", { name: "Import" }) as HTMLButtonElement;
    expect(importBtn.disabled).toBe(true);

    fireEvent.click(check);
    expect(await screen.findByText("Row 3: GST rate must be 0, 5, 12, 18 or 28")).toBeTruthy();
    expect(importBtn.disabled).toBe(true);
    fireEvent.click(check);
    expect(await screen.findByText(/Check: 2 new, 0 updated, 0 errors/)).toBeTruthy();
    expect(importBtn.disabled).toBe(false);
    fireEvent.click(importBtn);
    expect(await screen.findByText(/Imported: 2 new/)).toBeTruthy();
    expect(bodyOf(calls, "POST", "/api/admin/items/import")).toEqual([
      { csv, dryRun: true },
      { csv, dryRun: true },
      { csv, dryRun: false },
    ]);
  });
});

describe("users", () => {
  it("adds a user (showing the password rule from the server) and deactivates one", async () => {
    const users = [
      { id: "u1", username: "asha", name: "Asha Owner", role: "owner", active: true },
      { id: "u2", username: "neha", name: "Neha Desk", role: "staff", active: true },
    ];
    const calls = fakeApi({
      "GET /api/admin/me": () => ({ body: me(["users.manage"]) }),
      "GET /api/admin/users": () => ({ body: { users } }),
      "POST /api/admin/users": [
        () => ({
          status: 400,
          body: { error: { code: "BAD_REQUEST", message: "Use at least 10 characters." } },
        }),
        () => ({ status: 201, body: { user: {} } }),
      ],
      "PATCH /api/admin/users/u2": () => ({ body: { user: {} } }),
    });
    open("/admin/users");
    fireEvent.click(await screen.findByLabelText("Neha Desk active"));
    await waitFor(() =>
      expect(bodyOf(calls, "PATCH", "/api/admin/users/u2")).toEqual([{ active: false }]),
    );

    fireEvent.click(screen.getByRole("button", { name: "Add user" }));
    fill("Full name", "Ravi Salesman");
    fill("Username", "ravi");
    fill("Role", "salesman");
    fill("Temporary password", "short");
    const sheet = screen.getByRole("dialog");
    fireEvent.click(within(sheet).getByRole("button", { name: "Add user" }));
    expect(await screen.findByText("Use at least 10 characters.")).toBeTruthy();
    fill("Temporary password", "a long temporary pass");
    fireEvent.click(within(sheet).getByRole("button", { name: "Add user" }));
    expect(
      await screen.findByText("User added. Share the password with them in person."),
    ).toBeTruthy();
    expect(bodyOf(calls, "POST", "/api/admin/users")[1]).toEqual({
      username: "ravi",
      name: "Ravi Salesman",
      role: "salesman",
      password: "a long temporary pass",
    });
  });
});

describe("accounting sync", () => {
  it("retries a failed voucher, marks an unclear one as in Tally, or re-sends it", async () => {
    const job = (id: string, state: string, docNumber: string) => ({
      id,
      kind: "sales",
      refId: `o-${id}`,
      docNumber,
      docDate: "2026-03-10",
      state,
      attempts: 2,
      manualOnly: false,
      updatedAt: "2026-03-10T05:30:00.000Z",
      hint:
        state === "failed" ? "Ledger 'Corner Kirana Stores' doesn't exist in Tally." : undefined,
      lastEvent: "Tally did not answer clearly",
    });
    const calls = fakeApi({
      "GET /api/admin/me": () => ({
        body: me(["sync.view", "sync.retry", "sync.resolve", "catalog.manage"]),
      }),
      "GET /api/admin/sync": () => ({
        body: {
          mode: "tally",
          transport: "bridge",
          bridge: {
            lastHeartbeatAt: new Date().toISOString(),
            tallyReachable: true,
            offlineSince: null,
            lastSyncAt: null,
            agentVersion: "1.0.0",
            latestAgentVersion: "1.1.0",
            keyPrefix: "ta_",
          },
          counts: { failed: 1, unknown: 1 },
          problems: [job("j1", "failed", "DF/25-26/0007"), job("j2", "unknown", "DF/25-26/0008")],
          recent: [],
          masters: null,
        },
      }),
      "POST /api/admin/sync/jobs/j1/retry": () => ({ body: { state: "queued" } }),
      "POST /api/admin/sync/jobs/j2/resolve": () => ({ body: { state: "synced" } }),
      "POST /api/admin/sync/masters/refresh": () => ({ body: { ok: true } }),
    });
    open("/admin/sync");
    expect(await screen.findByText(/bridge 1\.0\.0 \(update to 1\.1\.0 available\)/)).toBeTruthy();
    const row = (doc: string) => screen.getByText(doc).closest("li") as HTMLElement;
    fireEvent.click(within(row("DF/25-26/0007")).getByRole("button", { name: "Retry" }));
    expect(within(row("DF/25-26/0008")).queryByRole("button", { name: "Retry" })).toBeNull();
    fireEvent.click(within(row("DF/25-26/0008")).getByRole("button", { name: "It's in Tally" }));
    fireEvent.click(within(row("DF/25-26/0008")).getByRole("button", { name: "Re-send" }));
    fireEvent.click(screen.getByRole("button", { name: "Check Tally names" }));
    await waitFor(() => {
      expect(bodyOf(calls, "POST", "/api/admin/sync/jobs/j1/retry")).toHaveLength(1);
      expect(bodyOf(calls, "POST", "/api/admin/sync/jobs/j2/resolve")).toEqual([
        { action: "mark_synced" },
        { action: "resend" },
      ]);
      expect(bodyOf(calls, "POST", "/api/admin/sync/masters/refresh")).toHaveLength(1);
    });
    expect(screen.getByRole("link", { name: "Import from Tally" })).toBeTruthy();
  });
});

const SETTINGS = {
  settings: {
    business: {
      name: "Demo Frozen Foods",
      initials: "DF",
      whatsappNumber: "+919000000099",
      address: "Pune",
      gstin: "27AAPFU0939F1ZV",
      stateCode: "27",
      showPrices: true,
      pricingBasis: "exclusive",
      minOrderValuePaise: 0,
    },
    invoicing: {
      invoicePrefix: "DF",
      invoiceFormat: "{prefix}/{fy}/{seq:0000}",
      receiptPrefix: "RC",
      receiptFormat: "{prefix}/{fy}/{seq:0000}",
      roundOff: true,
      eInvoiceApplies: false,
      terms: "Goods once sold will not be taken back.",
    },
    orders: {
      autoApproveStaffOrders: true,
      linkTtlDays: 7,
      customerSessionDays: 30,
      rejectReasons: [],
    },
    collections: {
      upiVpa: "demofrozen@okaxis",
      defaultCreditDays: 15,
      creditHoldOverdueDays: 45,
      reminders: { enabled: false, minDaysBetween: 7, quietStart: "09:00", quietEnd: "20:00" },
    },
    accounting: {
      mode: "tally",
      company: "Demo Frozen Foods",
      salesVoucherType: "Sales",
      receiptVoucherType: "Receipt",
      billWise: false,
      dateMode: "invoice",
      signConvention: "legacy",
      narration: "Order {order} via {source}",
      ledgers: {
        sales: "Sales",
        cgst: "CGST",
        sgst: "SGST",
        igst: "IGST",
        roundOff: "Round Off",
        cash: "Cash",
        upi: "HDFC Bank",
        cheque: "HDFC Bank",
        bankTransfer: "HDFC Bank",
      },
    },
    alerts: {
      dailySummary: false,
      dailySummaryAt: "20:00",
      bridgeOffline: true,
      bridgeOfflineMinutes: 15,
      businessHoursStart: "09:00",
      businessHoursEnd: "21:00",
    },
    whatsapp: { templates: {}, staffAlertNumbers: ["+919000000098"], texts: {} },
  },
  deployment: {
    tallyTransport: "direct",
    whatsappProvider: "simulator",
    graphVersion: "v23.0",
    publicBaseUrl: "http://localhost:4000",
    demo: true,
  },
};

describe("settings", () => {
  it("saves a section, shows the server's validation error, and saves alerts", async () => {
    const calls = fakeApi({
      "GET /api/admin/me": () => ({ body: me(["settings.view", "settings.manage"]) }),
      "GET /api/admin/settings": () => ({ body: SETTINGS }),
      "PATCH /api/admin/settings": [
        () => ({
          status: 400,
          body: { error: { code: "VALIDATION", message: "GSTIN: the check digit is wrong" } },
        }),
        () => ({ body: SETTINGS }),
      ],
    });
    open("/admin/settings");
    await screen.findByLabelText("Business name");
    fill("Business name", "Sharma Frozen Foods");
    fill("GSTIN", "27AAPFU0939F1ZX");
    fireEvent.click(screen.getByRole("button", { name: "Save business" }));
    expect(await screen.findByText("GSTIN: the check digit is wrong")).toBeTruthy();
    expect(bodyOf(calls, "PATCH", "/api/admin/settings")[0]).toMatchObject({
      business: { name: "Sharma Frozen Foods", gstin: "27AAPFU0939F1ZX", stateCode: "27" },
    });

    fireEvent.click(screen.getByLabelText(/Daily summary: today's orders/));
    fill("Daily summary at (IST)", "19:30");
    fireEvent.click(screen.getByRole("button", { name: "Save alerts" }));
    expect(await screen.findByText("Alerts saved")).toBeTruthy();
    expect(bodyOf(calls, "PATCH", "/api/admin/settings")[1]).toEqual({
      alerts: {
        dailySummary: true,
        dailySummaryAt: "19:30",
        bridgeOffline: true,
        bridgeOfflineMinutes: 15,
        businessHoursStart: "09:00",
        businessHoursEnd: "21:00",
      },
    });
  });

  it("is read-only without settings.manage", async () => {
    fakeApi({
      "GET /api/admin/me": () => ({ body: me(["settings.view"], "manager") }),
      "GET /api/admin/settings": () => ({ body: SETTINGS }),
    });
    open("/admin/settings");
    expect(await screen.findByText("Only the owner can change settings.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save business" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Setup checklist" })).toBeNull();
  });
});
