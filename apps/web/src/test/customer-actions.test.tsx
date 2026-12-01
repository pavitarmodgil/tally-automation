/** V-2.1: the customer's own order actions — cancel (with confirmation) and reorder. */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.tsx";
import { CATALOG, ME, ORDER, fakeApi } from "./fakeApi.ts";

beforeEach(() => {
  window.localStorage.clear();
  window.matchMedia = vi
    .fn()
    .mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} }) as never;
});
afterEach(() => vi.unstubAllGlobals());

describe("customer order actions", () => {
  it("cancel asks first; backing out sends nothing; confirming cancels and hides the button", async () => {
    const cancelled = {
      ...ORDER,
      status: "cancelled",
      statusLabel: "Cancelled",
      canCancel: false,
      history: [...ORDER.history, { at: "2026-03-10T06:00:00.000Z", title: "Cancelled" }],
    };
    const calls = fakeApi({
      "GET /api/c/me": () => ({ body: ME }),
      "GET /api/c/orders/o1": () => ({ body: { order: ORDER } }),
      "POST /api/c/orders/o1/cancel": () => ({ body: { order: cancelled } }),
    });
    window.history.replaceState(null, "", "/orders/o1");
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Cancel order" }));
    let dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Cancel order #1001? This can't be undone.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(calls.some((c) => c.path === "/api/c/orders/o1/cancel")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Cancel order" }));
    dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel order" }));
    expect(await screen.findByText("Order cancelled.")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Cancel order" })).toBeNull());
    expect(screen.getAllByText("Cancelled").length).toBeGreaterThan(0);
  });

  it("reorder fills the cart at today's prices and opens the review", async () => {
    fakeApi({
      "GET /api/c/me": () => ({ body: ME }),
      "GET /api/c/orders/o1": () => ({ body: { order: { ...ORDER, canCancel: false } } }),
      "POST /api/c/orders/o1/reorder": () => ({ body: { lines: [{ itemId: "kulfi", qty: 4 }] } }),
      "GET /api/c/catalog": () => ({ body: CATALOG }),
      "POST /api/c/quote": () => new Promise(() => {}),
      "GET /api/c/orders": () => ({ body: { orders: [] } }),
    });
    window.history.replaceState(null, "", "/orders/o1");
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Order again" }));
    expect(await screen.findByText("Prices are today's prices.")).toBeTruthy();
    await waitFor(() => expect(window.location.pathname).toBe("/cart"));
    const qty = (
      await screen.findAllByRole("textbox", { name: "Quantity of Punjabi Kulfi 60 ml" })
    )[0] as HTMLInputElement;
    expect(qty.value).toBe("4");
  });
});
