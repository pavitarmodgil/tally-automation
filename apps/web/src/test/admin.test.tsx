import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminApp from "../admin/AdminApp.tsx";
import { RouterProvider } from "../lib/router.tsx";
import { fakeApi } from "./fakeApi.ts";

const ME = {
  user: { id: "u1", username: "desk", name: "Neha Desk", role: "staff" },
  permissions: [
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
    "receipts.view",
    "receipts.record",
    "receipts.confirm",
    "reminders.send",
    "reports.picking",
  ],
  business: { name: "Demo Frozen Foods", initials: "DF" },
  accountingMode: "tally",
  rejectReasons: ["Items out of stock", "Duplicate order"],
  demo: true,
  simulator: true,
};

const ORDER = {
  id: "o1",
  number: 1042,
  label: "#1042",
  customerId: "c1",
  customerName: "Sunrise Bakery",
  status: "placed",
  statusLabel: "To review",
  sync: null,
  fulfilment: "pending",
  fulfilmentLabel: "Not packed",
  totalPaise: 10500,
  lineCount: 1,
  source: "web",
  creditHold: true,
  edited: false,
  createdAt: "2026-03-10T05:30:00.000Z",
  customer: {
    displayName: "Sunrise Bakery",
    tallyLedgerName: "Sunrise Bakery",
    stateCode: "27",
    registrationType: "regular",
    gstin: "27AAPFU0939F1ZV",
  },
  pricing: {
    interstate: false,
    basis: "exclusive",
    lines: [
      {
        itemId: "kulfi",
        tallyName: "Kulfi_Punjabi_60ml",
        displayName: "Punjabi Kulfi 60 ml",
        hsn: "2105",
        unit: "pcs",
        qty: 4,
        unitPricePaise: 2500,
        discountBp: 0,
        gstRateBp: 500,
        taxablePaise: 10000,
        totalPaise: 10500,
      },
    ],
    totals: {
      taxablePaise: 10000,
      cgstPaise: 250,
      sgstPaise: 250,
      igstPaise: 0,
      roundOffPaise: 0,
      grandTotalPaise: 10500,
    },
  },
  customerNote: "Back door please",
};

function go(path: string) {
  window.history.replaceState(null, "", path);
}

beforeEach(() => {
  window.localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe("admin order detail", () => {
  it("shows the order with tax breakdown, edits a quantity, approves; rejects with a reason", async () => {
    const approved = {
      ...ORDER,
      status: "approved",
      statusLabel: "Approved",
      invoiceNumber: "DF/25-26/0007",
      invoice: { number: "DF/25-26/0007", date: "2026-03-10", dueDate: "2026-03-25" },
      sync: { state: "queued", label: "Waiting for Tally", jobId: "j1" },
    };
    const calls = fakeApi({
      "GET /api/admin/me": () => ({ body: ME }),
      "GET /api/admin/orders/o1": [
        () => ({
          body: {
            order: ORDER,
            timeline: [
              { at: ORDER.createdAt, title: "Order placed by Sunrise Bakery", tone: "neutral" },
            ],
            masterIssues: ['Stock item "Kulfi_Punjabi_60ml" is not in Tally.'],
          },
        }),
        () => ({
          body: {
            order: {
              ...ORDER,
              edited: true,
              pricing: {
                ...ORDER.pricing,
                lines: [{ ...ORDER.pricing.lines[0], qty: 6, totalPaise: 15750 }],
              },
            },
            timeline: [],
            masterIssues: [],
          },
        }),
        () => ({ body: { order: approved, timeline: [], masterIssues: [] } }),
      ],
      "GET /api/admin/customers/c1": () => ({
        body: {
          customer: { id: "c1", phones: ["+919000000001"], creditHold: true, creditDays: 15 },
          receivables: { balancePaise: 50000, overduePaise: 20000 },
          creditHoldSuggestion: { suggest: false, reasons: [] },
        },
      }),
      "PATCH /api/admin/orders/o1/lines": () => ({ body: { order: ORDER } }),
      "POST /api/admin/orders/o1/approve": () => ({ body: { order: approved } }),
    });
    go("/admin/orders/o1");
    render(
      <RouterProvider>
        <AdminApp />
      </RouterProvider>,
    );
    expect(await screen.findByRole("heading", { name: "Order #1042" })).toBeTruthy();
    expect(screen.getByText(/Tally will reject this voucher/)).toBeTruthy();
    expect(screen.getByText(/credit hold/i)).toBeTruthy();
    expect(screen.getByText("Back door please")).toBeTruthy();
    expect(screen.getByText("Kulfi_Punjabi_60ml")).toBeTruthy();
    expect(await screen.findByText("₹200.00")).toBeTruthy(); // overdue from the customer card
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Increase Punjabi Kulfi 60 ml" }));
    fireEvent.click(screen.getByRole("button", { name: "Increase Punjabi Kulfi 60 ml" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    });
    const patchCall = calls.find((c) => c.method === "PATCH");
    expect(patchCall?.body).toEqual({ lines: [{ itemId: "kulfi", qty: 6 }] });
    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    });
    await waitFor(() =>
      expect(calls.some((c) => c.path === "/api/admin/orders/o1/approve")).toBe(true),
    );
    expect(await screen.findByText("DF/25-26/0007", { exact: false })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Tally XML/ }).getAttribute("href")).toBe(
      "/api/admin/orders/o1/xml",
    );
  });

  it("rejects with a chosen reason", async () => {
    const calls = fakeApi({
      "GET /api/admin/me": () => ({ body: ME }),
      "GET /api/admin/orders/o1": () => ({
        body: { order: ORDER, timeline: [], masterIssues: null },
      }),
      "GET /api/admin/customers/c1": () => ({
        body: {
          customer: { id: "c1", phones: [], creditHold: false, creditDays: 15 },
          receivables: { balancePaise: 0, overduePaise: 0 },
          creditHoldSuggestion: { suggest: false, reasons: [] },
        },
      }),
      "POST /api/admin/orders/o1/reject": () => ({
        body: { order: { ...ORDER, status: "rejected" } },
      }),
    });
    go("/admin/orders/o1");
    render(
      <RouterProvider>
        <AdminApp />
      </RouterProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Reject" }));
    const dialog = await screen.findByRole("dialog", { name: "Reject #1042" });
    fireEvent.click(within(dialog).getByLabelText("Duplicate order"));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Reject order" }));
    });
    expect(calls.find((c) => c.path === "/api/admin/orders/o1/reject")?.body).toEqual({
      reason: "Duplicate order",
    });
  });

  it("live: a new order shows a toast; a change to this order reloads it", async () => {
    class FakeEventSource {
      static all: FakeEventSource[] = [];
      readonly listeners = new Map<string, Array<(e: MessageEvent<string>) => void>>();
      closed = false;
      readonly url: string;
      constructor(url: string) {
        this.url = url;
        FakeEventSource.all.push(this);
      }
      addEventListener(type: string, fn: (e: MessageEvent<string>) => void) {
        this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
      }
      close() {
        this.closed = true;
      }
      emit(type: string, data: Record<string, unknown>) {
        for (const fn of this.listeners.get(type) ?? [])
          fn(new MessageEvent(type, { data: JSON.stringify({ type, ...data }) }));
      }
    }
    vi.stubGlobal("EventSource", FakeEventSource);
    const calls = fakeApi({
      "GET /api/admin/me": () => ({ body: ME }),
      "GET /api/admin/orders/o1": () => ({
        body: { order: ORDER, timeline: [], masterIssues: null },
      }),
      "GET /api/admin/customers/c1": () => ({
        body: {
          customer: {
            id: "c1",
            phones: [],
            creditHold: false,
            creditDays: 15,
            tallyLedgerName: "Sunrise Bakery",
          },
          receivables: { balancePaise: 0, overduePaise: 0 },
          creditHoldSuggestion: { suggest: false, reasons: [] },
        },
      }),
    });
    go("/admin/orders/o1");
    render(
      <RouterProvider>
        <AdminApp />
      </RouterProvider>,
    );
    await screen.findByRole("button", { name: "Approve" });
    const es = FakeEventSource.all.filter((e) => e.url === "/api/admin/events");
    expect(es.length).toBe(1);
    act(() =>
      es[0]!.emit("order.placed", { orderId: "o9", text: "New order #1050 from Gupta (₹500.00)" }),
    );
    expect(await screen.findByText("New order #1050 from Gupta (₹500.00)")).toBeTruthy();
    const loads = () =>
      calls.filter((c) => c.method === "GET" && c.path === "/api/admin/orders/o1").length;
    const before = loads();
    act(() => es[0]!.emit("sync.changed", { orderId: "o2", state: "synced" }));
    act(() => es[0]!.emit("order.approved", { orderId: "o1" }));
    await waitFor(() => expect(loads()).toBe(before + 1));
  });

  it("keyboard: ? lists the shortcuts, r opens reject, a approves; ignored while typing", async () => {
    const calls = fakeApi({
      "GET /api/admin/me": () => ({ body: ME }),
      "GET /api/admin/orders/o1": () => ({
        body: { order: ORDER, timeline: [], masterIssues: null },
      }),
      "GET /api/admin/customers/c1": () => ({
        body: {
          customer: {
            id: "c1",
            phones: [],
            creditHold: false,
            creditDays: 15,
            tallyLedgerName: "Sunrise Bakery",
          },
          receivables: { balancePaise: 0, overduePaise: 0 },
          creditHoldSuggestion: { suggest: false, reasons: [] },
        },
      }),
      "POST /api/admin/orders/o1/approve": () => ({
        body: { order: { ...ORDER, status: "approved", invoiceNumber: "TA/25-26/0001" } },
      }),
    });
    go("/admin/orders/o1");
    render(
      <RouterProvider>
        <AdminApp />
      </RouterProvider>,
    );
    await screen.findByRole("button", { name: "Approve" });
    // The listener is attached in an effect; press until it is (immediate in practice).
    const help = await waitFor(() => {
      fireEvent.keyDown(document.body, { key: "?" });
      return screen.getByRole("dialog", { name: "Keyboard shortcuts" });
    });
    expect(within(help).getByText("Approve this order")).toBeTruthy();
    expect(within(help).getByText("Reject this order")).toBeTruthy();
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).toBeNull(),
    );
    // Typing "a" in the internal note does not approve.
    const note = screen.getByLabelText("Internal note (staff only)");
    fireEvent.keyDown(note, { key: "a" });
    expect(calls.some((c) => c.path === "/api/admin/orders/o1/approve")).toBe(false);
    fireEvent.keyDown(document.body, { key: "r" });
    const reject = await screen.findByRole("dialog", { name: "Reject #1042" });
    // Shortcuts are off while a dialog is open.
    fireEvent.keyDown(document.body, { key: "a" });
    expect(calls.some((c) => c.path === "/api/admin/orders/o1/approve")).toBe(false);
    expect(reject).toBeTruthy();
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await act(async () => {
      fireEvent.keyDown(document.body, { key: "a" });
    });
    await waitFor(() =>
      expect(
        calls.some((c) => c.method === "POST" && c.path === "/api/admin/orders/o1/approve"),
      ).toBe(true),
    );
  });
});

describe("admin collections", () => {
  it("confirms an 'I've paid' and records a payment", async () => {
    const calls = fakeApi({
      "GET /api/admin/me": () => ({ body: ME }),
      "GET /api/admin/collections": () => ({
        body: {
          rows: [
            {
              customerId: "c1",
              displayName: "Corner Kirana",
              creditHold: true,
              creditDays: 7,
              balancePaise: 125000,
              overduePaise: 125000,
              oldestOverdueDays: 40,
              ageing: { notDuePaise: 0, d1to30Paise: 0, d31to60Paise: 125000, d60plusPaise: 0 },
            },
          ],
          totals: { balancePaise: 125000, overduePaise: 125000 },
        },
      }),
      "GET /api/admin/receipts": () => ({
        body: {
          receipts: [
            {
              id: "r1",
              customerId: "c1",
              customerName: "Corner Kirana",
              amountPaise: 50000,
              mode: "upi",
              date: "2026-03-10",
              reference: "412345678901",
              status: "pending",
              source: "customer",
              createdBy: "Corner Kirana",
            },
          ],
        },
      }),
      "POST /api/admin/receipts/r1/confirm": () => ({
        body: { receipt: { id: "r1", status: "confirmed" } },
      }),
      "POST /api/admin/receipts": () => ({ status: 201, body: { receipt: { id: "r2" } } }),
    });
    go("/admin/collections");
    render(
      <RouterProvider>
        <AdminApp />
      </RouterProvider>,
    );
    expect(await screen.findByText(`"I've paid" to confirm`)).toBeTruthy();
    expect(screen.getByText("412345678901")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    });
    expect(calls.some((c) => c.path === "/api/admin/receipts/r1/confirm")).toBe(true);
    fireEvent.click(await screen.findByRole("button", { name: "Record payment" }));
    const sheet = await screen.findByRole("dialog", { name: "Payment from Corner Kirana" });
    fireEvent.change(within(sheet).getByLabelText("Amount (₹)"), { target: { value: "500" } });
    fireEvent.change(within(sheet).getByLabelText("Mode"), { target: { value: "cash" } });
    await act(async () => {
      fireEvent.click(within(sheet).getByRole("button", { name: "Save receipt" }));
    });
    const recorded = calls.find((c) => c.method === "POST" && c.path === "/api/admin/receipts");
    expect(recorded?.body).toMatchObject({ customerId: "c1", amountPaise: 50000, mode: "cash" });
  });
});

describe("admin login", () => {
  it("shows the login page when signed out and signs in", async () => {
    let signedIn = false;
    fakeApi({
      "GET /api/admin/me": () => ({ body: signedIn ? ME : { user: null } }),
      "POST /api/admin/login": () => {
        signedIn = true;
        return { body: { user: ME.user, permissions: ME.permissions } };
      },
      "GET /api/admin/dashboard": () => ({
        body: {
          toReview: 3,
          awaitingSync: 0,
          syncProblems: 0,
          pendingPayments: { count: 1, amountPaise: 50000 },
          pendingRegistrations: 0,
          overduePaise: 0,
          overdueCustomers: 0,
          todayOrderValuePaise: 0,
          last7Days: [],
          accountingMode: "tally",
          tally: {
            transport: "bridge",
            lastHeartbeatAt: null,
            tallyReachable: false,
            lastSyncAt: null,
            offlineSince: null,
          },
        },
      }),
    });
    go("/admin");
    render(
      <RouterProvider>
        <AdminApp />
      </RouterProvider>,
    );
    fireEvent.change(await screen.findByLabelText("Username"), { target: { value: "desk" } });
    const pass = screen.getByLabelText("Password");
    fireEvent.change(pass, { target: { value: "demo-desk-pass" } });
    expect(pass.getAttribute("type")).toBe("password");
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(pass.getAttribute("type")).toBe("text");
    fireEvent.click(screen.getByRole("button", { name: "Hide" }));
    expect(pass.getAttribute("type")).toBe("password");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    });
    expect(await screen.findByText("To review")).toBeTruthy();
    expect(screen.getByText(/bridge hasn't connected yet/)).toBeTruthy();
    // Every tile is a link to the matching filtered list.
    const tile = (name: RegExp) => screen.getByRole("link", { name }).getAttribute("href");
    expect(tile(/^To review: 3\. Open the list$/)).toBe("/admin/orders?tab=review");
    expect(tile(/^Sync problems: 0/)).toBe("/admin/orders?tab=sync");
    expect(tile(/^"I've paid" to confirm: 1, ₹500\.00/)).toBe("/admin/collections");
    expect(tile(/^Today's orders/)).toMatch(
      /^\/admin\/orders\?tab=all&from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}$/,
    );
  });
});
