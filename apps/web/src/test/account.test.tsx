import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AdminApp from "../admin/AdminApp.tsx";
import type { SessionRow } from "../admin/pages/Account.tsx";
import { RouterProvider } from "../lib/router.tsx";
import { fakeApi } from "./fakeApi.ts";

const ME = {
  user: { id: "u3", username: "neha", name: "Neha Desk", role: "staff" },
  permissions: ["dashboard.view"],
  business: { name: "Demo Frozen Foods", initials: "DF" },
  accountingMode: "tally",
  rejectReasons: [],
  demo: false,
  simulator: false,
  setupComplete: true,
};
const now = new Date().toISOString();
const SESSIONS: SessionRow[] = [
  {
    id: "aaaaaaaaaaaaaaaa",
    device: "Chrome on Windows",
    ip: "10.0.0.x",
    createdAt: now,
    lastSeenAt: now,
    current: true,
  },
  {
    id: "bbbbbbbbbbbbbbbb",
    device: "Chrome on Android",
    ip: null,
    createdAt: now,
    lastSeenAt: now,
    current: false,
  },
  {
    id: "cccccccccccccccc",
    device: "Safari on iPhone",
    ip: null,
    createdAt: now,
    lastSeenAt: now,
    current: false,
  },
];

afterEach(() => vi.unstubAllGlobals());

describe("my account", () => {
  it("changes the password (checking the repeat first) and signs other browsers out", async () => {
    const calls = fakeApi({
      "GET /api/admin/me": () => ({ body: ME }),
      "GET /api/admin/sessions": () => ({ body: { sessions: SESSIONS } }),
      "POST /api/admin/password": [
        () => ({
          status: 400,
          body: { error: { code: "BAD_PASSWORD", message: "The current password is wrong." } },
        }),
        () => ({ body: { ok: true } }),
      ],
      "POST /api/admin/sessions/bbbbbbbbbbbbbbbb/revoke": () => ({
        body: { sessions: SESSIONS.filter((s) => s.id !== "bbbbbbbbbbbbbbbb") },
      }),
      "POST /api/admin/sessions/revoke-others": () => ({
        body: { revoked: 1, sessions: [SESSIONS[0]] },
      }),
    });
    window.history.replaceState(null, "", "/admin");
    render(
      <RouterProvider>
        <AdminApp />
      </RouterProvider>,
    );
    fireEvent.click(await screen.findByRole("link", { name: "My account: Neha Desk" }));
    expect(await screen.findByRole("heading", { name: "My account" })).toBeTruthy();

    const fill = (label: string, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fill("Current password", "old password 1");
    fill("New password", "a brand new password");
    fill("New password again", "a brand new passwrd");
    fireEvent.click(screen.getByRole("button", { name: "Change password" }));
    expect(await screen.findByText("The two new passwords are different.")).toBeTruthy();
    expect(calls.some((c) => c.path === "/api/admin/password")).toBe(false);
    fill("New password again", "a brand new password");
    fireEvent.click(screen.getByRole("button", { name: "Change password" }));
    expect(await screen.findByText("The current password is wrong.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Change password" }));
    expect(
      await screen.findByText("Password changed. Other browsers were signed out."),
    ).toBeTruthy();
    expect(calls.filter((c) => c.path === "/api/admin/password").at(-1)?.body).toEqual({
      currentPassword: "old password 1",
      newPassword: "a brand new password",
    });

    const section = screen.getByRole("region", { name: "Where you're signed in" });
    const list = within(section).getByRole("list");
    expect(within(list).getByText("This browser")).toBeTruthy();
    expect(within(list).getAllByRole("button")).toHaveLength(2); // not for this browser
    fireEvent.click(within(list).getByRole("button", { name: /Sign out Chrome on Android/ }));
    await waitFor(() => expect(screen.queryByText("Chrome on Android")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Sign out everywhere else" }));
    await waitFor(() => expect(screen.queryByText("Safari on iPhone")).toBeNull());
    expect(screen.getByText("Chrome on Windows")).toBeTruthy();
  });
});
