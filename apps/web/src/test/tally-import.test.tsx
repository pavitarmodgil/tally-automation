import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AdminApp from "../admin/AdminApp.tsx";
import type { ImportView } from "../admin/pages/TallyImport.tsx";
import { RouterProvider } from "../lib/router.tsx";
import { fakeApi } from "./fakeApi.ts";

const MANAGER = {
  user: { id: "u2", username: "manager", name: "Vikram", role: "manager" },
  permissions: [
    "dashboard.view",
    "catalog.view",
    "catalog.manage",
    "customers.manage",
    "sync.view",
  ],
  business: { name: "Demo Frozen Foods", initials: "DF" },
  accountingMode: "tally",
  rejectReasons: [],
  demo: true,
  simulator: false,
};

const EMPTY: ImportView = {
  requestedAt: null,
  fetchedAt: null,
  waiting: false,
  bridge: { online: true, agentVersion: "1.1.0" },
  items: { rows: [], same: 0, missing: [] },
  customers: { rows: [], same: 0, missing: [] },
};

const FETCHED: ImportView = {
  ...EMPTY,
  requestedAt: "2026-03-10T05:30:00.000Z",
  fetchedAt: "2026-03-10T05:30:20.000Z",
  items: {
    rows: [
      {
        name: "GreenPeas_1Kg",
        status: "changed",
        summary: "",
        changes: [{ field: "hsn", label: "HSN", from: "0710", to: "07102100" }],
        notes: [],
      },
      {
        name: "Kulfi_KesarPista_60ml",
        status: "new",
        summary: "pcs · HSN 2105 · 5% GST · group Kulfi",
        changes: [],
        notes: [],
      },
      {
        name: "Loose_Ice",
        status: "new",
        summary: "pcs",
        changes: [],
        problem: "No HSN code in Tally (4–8 digits).",
        notes: [],
      },
    ],
    same: 12,
    missing: ["Mango_Kulfi"],
  },
  customers: {
    rows: [
      {
        name: "Corner Kirana",
        status: "new",
        summary: "Unregistered · Maharashtra",
        changes: [],
        notes: ['Looks like "Corner Kirana Stores" in the app.'],
        similarTo: "Corner Kirana Stores",
      },
      {
        name: "Kaveri Restaurant",
        status: "new",
        summary: "GSTIN 27AAFCK7777G1Z0 · Maharashtra",
        changes: [],
        notes: [],
      },
    ],
    same: 4,
    missing: ["Corner Kirana Stores"],
  },
};

afterEach(() => vi.unstubAllGlobals());

describe("import from Tally page", () => {
  it("fetches, preselects the safe rows, and imports exactly the selection", async () => {
    window.history.replaceState(null, "", "/admin/import");
    const calls = fakeApi({
      "GET /api/admin/me": () => ({ body: MANAGER }),
      "GET /api/admin/tally-import": [
        () => ({ body: EMPTY }),
        () => ({ body: FETCHED }),
        () => ({ body: { ...FETCHED, items: { ...FETCHED.items, rows: [] } } }),
      ],
      "POST /api/admin/tally-import/request": () => ({
        status: 202,
        body: { ...EMPTY, requestedAt: "2026-03-10T05:30:00.000Z", waiting: true },
      }),
      "POST /api/admin/tally-import/apply": () => ({
        body: {
          created: { items: 1, customers: 1 },
          updated: { items: 1, customers: 0 },
          skipped: [],
          failed: [],
        },
      }),
    });
    render(
      <RouterProvider>
        <AdminApp />
      </RouterProvider>,
    );
    expect(await screen.findByText("Nothing fetched yet")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Fetch from Tally/ }));
    expect(await screen.findByText("Waiting for the bridge…")).toBeTruthy();

    // The page polls while waiting; the next answer has the lists.
    expect(await screen.findByText("Kulfi_KesarPista_60ml", {}, { timeout: 5_000 })).toBeTruthy();
    const box = (name: string) => screen.getByLabelText(new RegExp(name)) as HTMLInputElement;
    expect(box("GreenPeas_1Kg").checked).toBe(true);
    expect(box("Kulfi_KesarPista_60ml").checked).toBe(true);
    expect(box("Loose_Ice").disabled).toBe(true);
    expect(box("Corner Kirana Stores").checked).toBe(false); // looks like a typo: not preselected
    expect(box("Kaveri Restaurant").checked).toBe(true);
    expect(screen.getByText("No HSN code in Tally (4–8 digits).")).toBeTruthy();
    expect(screen.getByText("1 item in the app is not in Tally")).toBeTruthy();

    fireEvent.click(box("Kulfi_KesarPista_60ml"));
    fireEvent.click(screen.getByRole("button", { name: "Import 2" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/api/admin/tally-import/apply")?.body).toEqual({
        items: ["GreenPeas_1Kg"],
        customers: ["Kaveri Restaurant"],
      }),
    );
    expect(
      await screen.findByText("Imported 1 new item, 1 item updated, 1 new customer."),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "open the catalog" })).toBeTruthy();
  });

  it("says when the bridge is not connected", async () => {
    window.history.replaceState(null, "", "/admin/import");
    fakeApi({
      "GET /api/admin/me": () => ({ body: MANAGER }),
      "GET /api/admin/tally-import": () => ({
        body: { ...EMPTY, bridge: { online: false, agentVersion: null } },
      }),
    });
    render(
      <RouterProvider>
        <AdminApp />
      </RouterProvider>,
    );
    const notice = (await screen.findByText("The bridge is not connected.")).closest(".notice");
    expect(
      within(notice as HTMLElement).getByRole("link", { name: "Accounting sync" }),
    ).toBeTruthy();
  });
  it("shows Tally's refusal instead of empty lists", async () => {
    window.history.replaceState(null, "", "/admin/import");
    fakeApi({
      "GET /api/admin/me": () => ({ body: MANAGER }),
      "GET /api/admin/tally-import": () => ({
        body: {
          ...EMPTY,
          requestedAt: "2026-03-10T05:30:00.000Z",
          fetchedAt: "2026-03-10T05:30:20.000Z",
          error: "Could not set 'SVCurrentCompany' to 'My Company'",
        },
      }),
    });
    render(
      <RouterProvider>
        <AdminApp />
      </RouterProvider>,
    );
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("Tally did not send the lists")).toBeTruthy();
    expect(within(alert).getByText(/My Company/)).toBeTruthy();
    expect(screen.queryByText("Everything already matches Tally.")).toBeNull();
  });
});
