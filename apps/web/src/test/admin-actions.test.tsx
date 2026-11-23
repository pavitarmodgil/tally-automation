/**
 * V-2.1: order fulfilment, cancel, invoice, notes; customers (add, edit, link, sign-out).
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AdminApp from "../admin/AdminApp.tsx";
import { RouterProvider } from "../lib/router.tsx";
import { fakeApi } from "./fakeApi.ts";

const ME = {
  user: { id: "u2", username: "vikram", name: "Vikram Manager", role: "manager" },
  permissions: [
    "dashboard.view",
    "orders.view_all",
    "orders.edit",
    "orders.approve",
    "orders.reject",
    "orders.cancel",
    "orders.fulfil",
    "sync.view",
    "customers.view",
    "customers.manage",
    "customers.send_link",
    "customers.revoke_sessions",
  ],
  business: { name: "Demo Frozen Foods", initials: "DF" },
  accountingMode: "tally",
  rejectReasons: [],
  demo: true,
  simulator: false,
  setupComplete: true,
};

const open = (path: string) => {
  window.history.replaceState(null, "", path);
  render(
    <RouterProvider>
      <AdminApp />
    </RouterProvider>,
  );
};
const bodyOf = (calls: ReturnType<typeof fakeApi>, method: string, path: string) =>
  calls.filter((c) => c.method === method && c.path === path).map((c) => c.body);

afterEach(() => vi.unstubAllGlobals());

const ORDER = {
  id: "o1",
  number: 1042,
  label: "#1042",
  customerId: "c1",
  customerName: "Sunrise Bakery",
  status: "approved",
  statusLabel: "Approved",
  invoiceNumber: "DF/25-26/0007",
  invoice: { number: "DF/25-26/0007", date: "2026-03-10", dueDate: "2026-03-25" },
  sync: { state: "queued", label: "Waiting for Tally", jobId: "j1" },
  fulfilment: "pending",
  fulfilmentLabel: "Not packed",
  totalPaise: 10500,
  lineCount: 1,
  source: "web",
  creditHold: false,
  edited: false,
  createdAt: "2026-03-10T05:30:00.000Z",
  customer: {
    displayName: "Sunrise Bakery",
    tallyLedgerName: "Sunrise Bakery",
    stateCode: "27",
    registrationType: "regular",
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
};

describe("order actions", () => {
  it("packs, sends the invoice, saves a note, delivers with cash, and cancels with a reason", async () => {
    const calls = fakeApi({
      "GET /api/admin/me": () => ({ body: ME }),
      "GET /api/admin/orders/o1": () => ({
        body: { order: ORDER, timeline: [], masterIssues: null },
      }),
      "GET /api/admin/customers/c1": () => ({
        body: {
          customer: { id: "c1", phones: ["+919000000001"], creditHold: false, creditDays: 15 },
          receivables: { balancePaise: 0, overduePaise: 0 },
          creditHoldSuggestion: { suggest: false, reasons: [] },
        },
      }),
      "POST /api/admin/orders/o1/fulfilment": () => ({ body: { order: ORDER } }),
      "POST /api/admin/orders/o1/send-invoice": () => ({ body: { status: "sent" } }),
      "PATCH /api/admin/orders/o1/notes": () => ({ body: { order: ORDER } }),
      "POST /api/admin/orders/o1/cancel": () => ({ body: { order: ORDER } }),
    });
    open("/admin/orders/o1");
    fireEvent.click(await screen.findByRole("button", { name: "Mark packed" }));
    expect(await screen.findByText("Marked packed")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Send invoice/ }));
    expect(await screen.findByText("Invoice sent on WhatsApp (see timeline)")).toBeTruthy();

    const note = screen.getByLabelText("Internal note (staff only)");
    fireEvent.change(note, { target: { value: "Back door" } });
    fireEvent.blur(note);
    await waitFor(() =>
      expect(bodyOf(calls, "PATCH", "/api/admin/orders/o1/notes")).toEqual([
        { internalNote: "Back door" },
      ]),
    );

    fireEvent.click(screen.getByRole("button", { name: "Mark delivered" }));
    const deliver = await screen.findByRole("dialog");
    fireEvent.change(within(deliver).getByLabelText("Cash collected (optional, ₹)"), {
      target: { value: "105" },
    });
    fireEvent.click(within(deliver).getByRole("button", { name: "Mark delivered" }));
    expect(await screen.findByText("Delivered; cash recorded as a receipt")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Cancel order" }));
    const cancel = await screen.findByRole("dialog");
    fireEvent.click(within(cancel).getByLabelText("Duplicate order"));
    fireEvent.click(within(cancel).getByRole("button", { name: "Cancel order" }));
    await waitFor(() =>
      expect(bodyOf(calls, "POST", "/api/admin/orders/o1/cancel")).toEqual([
        { reason: "Duplicate order" },
      ]),
    );
    expect(bodyOf(calls, "POST", "/api/admin/orders/o1/fulfilment")).toEqual([
      { state: "packed" },
      { state: "delivered", cashCollectedPaise: 10500 },
    ]);
  });
});

const CUSTOMER = {
  id: "c1",
  displayName: "Sunrise Bakery",
  tallyLedgerName: "Sunrise Bakery",
  phones: ["+919000000001"],
  stateCode: "27",
  registrationType: "unregistered",
  creditDays: 15,
  creditHold: false,
  openingBalancePaise: 0,
  optedOut: false,
  active: true,
};

describe("customers", () => {
  it("adds a customer, then on the detail page edits, sends a link and signs out everywhere", async () => {
    const calls = fakeApi({
      "GET /api/admin/me": () => ({ body: ME }),
      "GET /api/admin/customers": () => ({ body: { customers: [CUSTOMER] } }),
      "GET /api/admin/price-lists": () => ({ body: { priceLists: [] } }),
      "POST /api/admin/customers": [
        () => ({
          status: 409,
          body: {
            error: {
              code: "PHONE_TAKEN",
              message: "+919000000001 already belongs to another customer.",
            },
          },
        }),
        () => ({ status: 201, body: { customer: { ...CUSTOMER, id: "c2" } } }),
      ],
      "GET /api/admin/customers/c1": () => ({
        body: {
          customer: CUSTOMER,
          receivables: {
            balancePaise: 0,
            overduePaise: 0,
            ageing: { notDuePaise: 0, d1to30Paise: 0, d31to60Paise: 0, d60plusPaise: 0 },
          },
          creditHoldSuggestion: { suggest: false, reasons: [] },
          orders: [],
          receipts: [],
        },
      }),
      "PATCH /api/admin/customers/c1": () => ({ body: { customer: CUSTOMER } }),
      "POST /api/admin/customers/c1/send-link": () => ({ body: { status: "sent" } }),
      "POST /api/admin/customers/c1/revoke-sessions": () => ({ body: { revoked: 1 } }),
    });
    open("/admin/customers");
    fireEvent.click(await screen.findByRole("button", { name: "Add customer" }));
    const sheet = await screen.findByRole("dialog");
    const fill = (label: string, value: string) =>
      fireEvent.change(within(sheet).getByLabelText(label), { target: { value } });
    fill("Display name", "Kaveri Restaurant");
    fill("Tally ledger name (exact)", "Kaveri Restaurant");
    fill("WhatsApp numbers", "+919000000001, 90000 00021");
    fill("Credit days", "21");
    fill("Opening balance (₹)", "1,250.50");
    fireEvent.click(within(sheet).getByRole("button", { name: "Save" }));
    expect(
      await within(sheet).findByText("+919000000001 already belongs to another customer."),
    ).toBeTruthy();
    fill("WhatsApp numbers", "90000 00021");
    fireEvent.click(within(sheet).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodyOf(calls, "POST", "/api/admin/customers")).toHaveLength(2));
    expect(bodyOf(calls, "POST", "/api/admin/customers")[1]).toMatchObject({
      displayName: "Kaveri Restaurant",
      tallyLedgerName: "Kaveri Restaurant",
      phones: ["90000 00021"],
      gstin: null,
      creditDays: 21,
      openingBalancePaise: 125050,
      creditHold: false,
      active: true,
    });

    window.history.pushState(null, "", "/admin/customers/c1");
    fireEvent(window, new PopStateEvent("popstate"));
    fireEvent.click(await screen.findByRole("button", { name: "Send order link" }));
    expect(await screen.findByText("Order link sent on WhatsApp (if within 24 h)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sign out everywhere" }));
    expect(await screen.findByText("Signed out on all phones")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const edit = await screen.findByRole("dialog");
    fireEvent.change(within(edit).getByLabelText("Credit days"), { target: { value: "30" } });
    fireEvent.click(within(edit).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(bodyOf(calls, "PATCH", "/api/admin/customers/c1")[0]).toMatchObject({
        creditDays: 30,
        phones: ["+919000000001"],
      }),
    );
  });
});
