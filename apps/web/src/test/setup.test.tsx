import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AdminApp from "../admin/AdminApp.tsx";
import type { Checklist } from "../admin/pages/Setup.tsx";
import { RouterProvider } from "../lib/router.tsx";
import { fakeApi } from "./fakeApi.ts";

const OWNER = {
  user: { id: "u1", username: "asha", name: "Asha Sharma", role: "owner" },
  permissions: ["dashboard.view", "settings.view", "settings.manage", "bridge.manage"],
  business: { name: "Sharma Frozen Foods", initials: "SFF" },
  accountingMode: "tally",
  rejectReasons: [],
  demo: false,
  simulator: false,
  setupComplete: false,
};

const LIST: Checklist = {
  steps: [
    { key: "business", title: "Business details", done: true, status: "Sharma Frozen Foods." },
    { key: "tally", title: "Connect Tally", done: false, status: "No bridge key yet." },
    { key: "catalog", title: "Catalog and customers", done: false, status: "0 items." },
    { key: "staff", title: "Staff accounts", done: false, status: "Only you can sign in so far." },
    { key: "whatsapp", title: "WhatsApp test message", done: false, status: "Not tried yet." },
  ],
  doneCount: 1,
  completedAt: null,
  accountingMode: "tally",
  transport: "bridge",
  bridgeKeyCreated: false,
};

const render$ = () =>
  render(
    <RouterProvider>
      <AdminApp />
    </RouterProvider>,
  );

afterEach(() => vi.unstubAllGlobals());

describe("first-run setup", () => {
  it("a fresh install shows the claim form, which creates the owner and opens the checklist", async () => {
    window.history.replaceState(null, "", "/admin");
    const calls = fakeApi({
      "GET /api/admin/me": [
        () => ({ body: { user: null, needsSetup: true } }),
        () => ({ body: OWNER }),
      ],
      "POST /api/admin/setup/claim": [
        () => ({
          status: 403,
          body: { error: { code: "BAD_SETUP_CODE", message: "That setup code is not right." } },
        }),
        () => ({ status: 201, body: { user: OWNER.user, permissions: OWNER.permissions } }),
      ],
      "GET /api/admin/setup": () => ({ body: LIST }),
    });
    render$();
    expect(await screen.findByRole("heading", { name: "Set up Tally Automation" })).toBeTruthy();
    const fill = (label: string, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fill("Setup code", "WRONG-CODE");
    fill("Business name", "Sharma Frozen Foods");
    fill("Your name", "Asha Sharma");
    fill("Username", "asha");
    fill("Password", "a long first password");
    fireEvent.click(screen.getByRole("button", { name: "Create owner account" }));
    expect(await screen.findByText("That setup code is not right.")).toBeTruthy();

    fill("Setup code", "K7QM-2XRP-H9TD");
    fireEvent.click(screen.getByRole("button", { name: "Create owner account" }));
    expect(await screen.findByRole("heading", { name: "Set up" })).toBeTruthy();
    expect(calls.filter((c) => c.path === "/api/admin/setup/claim").at(-1)?.body).toEqual({
      code: "K7QM-2XRP-H9TD",
      businessName: "Sharma Frozen Foods",
      name: "Asha Sharma",
      username: "asha",
      password: "a long first password",
    });
    expect(window.location.pathname).toBe("/admin/setup");
    expect(await screen.findByText("1 of 5 done.", { exact: false })).toBeTruthy();
    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings).toContain("Step 1: Business details (done)");
    expect(headings).toContain("Step 2: Connect Tally (to do)");
  });

  it("creates a bridge key, sends a WhatsApp test, and finishes", async () => {
    window.history.replaceState(null, "", "/admin/setup");
    const sent: Checklist = {
      ...LIST,
      doneCount: 2,
      steps: LIST.steps.map((s) =>
        s.key === "whatsapp" ? { ...s, done: true, status: "Sent to +91 98200 12345." } : s,
      ),
    };
    const calls = fakeApi({
      "GET /api/admin/me": () => ({ body: OWNER }),
      "GET /api/admin/setup": () => ({ body: LIST }),
      "POST /api/admin/sync/bridge-key": () => ({ status: 201, body: { key: "ta_bridge_secret" } }),
      "POST /api/admin/setup/whatsapp-test": () => ({
        body: { test: { status: "sent" }, checklist: sent },
      }),
      "POST /api/admin/setup/complete": () => ({
        body: { ...sent, completedAt: "2026-03-10T06:00:00.000Z" },
      }),
    });
    render$();
    fireEvent.click(await screen.findByRole("button", { name: "Create bridge key" }));
    expect(await screen.findByText("ta_bridge_secret")).toBeTruthy();
    expect(screen.getByText("Copy this key now; it is not shown again.")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Your mobile number"), {
      target: { value: "98200 12345" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send test" }));
    expect(await screen.findByText("Sent to +91 98200 12345.")).toBeTruthy();
    expect(calls.find((c) => c.path === "/api/admin/setup/whatsapp-test")?.body).toEqual({
      phone: "98200 12345",
    });

    fireEvent.click(screen.getByRole("button", { name: "Finish setup for now" }));
    expect(await screen.findByRole("link", { name: "Go to the inbox" })).toBeTruthy();
  });
});
