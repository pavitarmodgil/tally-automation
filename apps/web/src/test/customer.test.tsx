import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.tsx";
import { Stepper } from "../components/ui.tsx";
import { CATALOG, ME, ORDER, fakeApi, quote } from "./fakeApi.ts";

function go(path: string) {
  window.history.replaceState(null, "", path);
}

beforeEach(() => {
  window.localStorage.clear();
  window.matchMedia = vi
    .fn()
    .mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} }) as never;
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Stepper honours MOQ, step and max", () => {
  function Harness() {
    const [n, setN] = useState(0);
    return (
      <>
        <Stepper value={n} onChange={setN} moq={2} step={2} max={6} label="Kulfi" />
        <output data-testid="qty">{n}</output>
      </>
    );
  }
  it("jumps to the minimum, steps, removes below the minimum, snaps typed values", () => {
    render(<Harness />);
    const plus = screen.getByRole("button", { name: "Increase Kulfi" });
    const minus = screen.getByRole("button", { name: "Decrease Kulfi" });
    const qty = () => screen.getByTestId("qty").textContent;
    expect(minus).toHaveProperty("disabled", true);
    fireEvent.click(plus);
    expect(qty()).toBe("2");
    fireEvent.click(plus);
    fireEvent.click(plus);
    expect(qty()).toBe("6");
    expect(plus).toHaveProperty("disabled", true);
    fireEvent.click(minus);
    expect(qty()).toBe("4");
    fireEvent.click(minus);
    fireEvent.click(minus);
    expect(qty()).toBe("0");
    const input = screen.getByRole("textbox", { name: "Quantity of Kulfi" });
    fireEvent.change(input, { target: { value: "3" } });
    fireEvent.blur(input);
    expect(qty()).toBe("4");
    fireEvent.change(input, { target: { value: "99" } });
    fireEvent.blur(input);
    expect(qty()).toBe("6");
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);
    expect(qty()).toBe("0");
  });
});

describe("shop → review → 409 'prices changed' → place → confirmation", () => {
  it("shows the server quote, explains price changes, then places the order once", async () => {
    window.localStorage.setItem("ta.cart.c1", JSON.stringify({ kulfi: 4 }));
    const calls = fakeApi({
      "GET /api/c/me": () => ({ body: ME }),
      "GET /api/c/catalog": () => ({ body: CATALOG }),
      "POST /api/c/quote": () => ({ body: { quote: quote(2500) } }),
      "POST /api/c/orders": [
        () => ({
          status: 409,
          body: { error: { code: "PRICE_CHANGED", message: "Prices changed", quote: quote(2600) } },
        }),
        () => ({ status: 201, body: { order: ORDER } }),
      ],
      "GET /api/c/orders/o1": () => ({ body: { order: ORDER } }),
    });
    go("/cart");
    render(<App />);
    const dialog = await screen.findByRole("dialog", { name: "Review your order" });
    expect((await within(dialog).findAllByText("₹105.00")).length).toBe(2);
    expect(within(dialog).getByText("CGST")).toBeTruthy();
    const place = within(dialog).getByRole("button", { name: "Place order" });
    await waitFor(() => expect(place).toHaveProperty("disabled", false));
    await act(async () => {
      fireEvent.click(place);
    });
    expect(
      await within(dialog).findByText(/Prices changed since you opened the cart/),
    ).toBeTruthy();
    expect(within(dialog).getByText(/was ₹25.00, now ₹26.00/)).toBeTruthy();
    expect(within(dialog).getAllByText("₹109.20").length).toBeGreaterThan(0);
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Place order" }));
    });
    expect(await screen.findByRole("heading", { name: "Order #1001 placed" })).toBeTruthy();
    const posts = calls.filter((c) => c.method === "POST" && c.path === "/api/c/orders");
    expect(posts).toHaveLength(2);
    const [first, second] = posts.map(
      (p) => p.body as { idempotencyKey: string; fingerprint: string; lines: unknown },
    );
    expect(first!.idempotencyKey).toBe(second!.idempotencyKey);
    expect(second!.fingerprint).toBe("fp-2600");
    expect(first!.lines).toEqual([{ itemId: "kulfi", qty: 4 }]);
    expect(window.localStorage.getItem("ta.cart.c1")).toBe("{}");
  });

  it("renders the catalog: usual items first, out-of-stock greyed, provisional estimate", async () => {
    fakeApi({
      "GET /api/c/me": () => ({ body: ME }),
      "GET /api/c/catalog": () => ({ body: CATALOG }),
      "POST /api/c/quote": () => new Promise(() => {}),
    });
    go("/shop");
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Your usual items" })).toBeTruthy();
    expect(screen.getAllByText("Out of stock")).toHaveLength(1);
    fireEvent.click(screen.getAllByRole("button", { name: "Increase Punjabi Kulfi 60 ml" })[0]!);
    expect(await screen.findByText("(estimate)")).toBeTruthy();
    expect(screen.getByText("₹52.50")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Search items"), { target: { value: "zzz" } });
    expect(screen.getByText('No items match "zzz".')).toBeTruthy();
  });

  it("usual items appear once; minimum order shows progress; repeat last order fills the cart", async () => {
    const calls = fakeApi({
      "GET /api/c/me": () => ({
        body: { ...ME, business: { ...ME.business, minOrderValuePaise: 10000 } },
      }),
      "GET /api/c/catalog": () => ({ body: CATALOG }),
      "GET /api/c/orders": () => ({ body: { orders: [{ ...ORDER, status: "approved" }] } }),
      "POST /api/c/quote": () => new Promise(() => {}),
      "POST /api/c/orders/o1/reorder": () => ({ body: { lines: [{ itemId: "kulfi", qty: 4 }] } }),
    });
    go("/shop");
    render(<App />);
    await screen.findByRole("heading", { name: "Your usual items" });
    // No duplicate row: the usual item is listed once, and the main list is "Other items".
    expect(screen.getAllByText("Punjabi Kulfi 60 ml")).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "Other items" })).toBeTruthy();
    // In a search the usual item stays in place, tagged.
    fireEvent.change(screen.getByLabelText("Search items"), { target: { value: "punjabi" } });
    expect(screen.getByText("usual")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Search items"), { target: { value: "" } });
    // Repeat card for the last order.
    expect(
      await screen.findByRole("heading", { name: `Repeat order ${ORDER.label}` }),
    ).toBeTruthy();
    // Below the minimum: progress, reason, and Review disabled.
    fireEvent.click(screen.getByRole("button", { name: "Increase Punjabi Kulfi 60 ml" }));
    expect(await screen.findByText("Add ₹47.50 more for the minimum order (₹100.00)")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Review order" })).toHaveProperty("disabled", true);
    expect(screen.queryByRole("heading", { name: /^Repeat order/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Increase Punjabi Kulfi 60 ml" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Review order" })).toHaveProperty(
        "disabled",
        false,
      ),
    );
    expect(screen.getByText("Minimum order reached")).toBeTruthy();
    expect(calls.some((c) => c.path === "/api/c/orders/o1/reorder")).toBe(false);
  });

  it("prices per unit and per pack; order in petis; quantities in plain words", async () => {
    fakeApi({
      "GET /api/c/me": () => ({ body: ME }),
      "GET /api/c/catalog": () => ({ body: CATALOG }),
      "POST /api/c/quote": () => new Promise(() => {}),
    });
    go("/shop");
    render(<App />);
    expect(await screen.findByText("₹26.25 / piece incl. GST")).toBeTruthy();
    expect(screen.getByText("₹630.00 per peti")).toBeTruthy();
    // Pieces: + jumps to the minimum (2), described in words.
    fireEvent.click(screen.getByRole("button", { name: "Increase Punjabi Kulfi 60 ml" }));
    expect(screen.getByText("2 pieces")).toBeTruthy();
    // Switch to petis: the loose 2 pieces round up to one peti; + adds a whole peti.
    fireEvent.click(screen.getByRole("button", { name: "Order in petis" }));
    expect(screen.getByText("24 pieces (1 peti)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Increase Punjabi Kulfi 60 ml, petis" }));
    expect(screen.getByText("48 pieces (2 peti)")).toBeTruthy();
    expect(
      (
        screen.getByRole("textbox", {
          name: "Quantity of Punjabi Kulfi 60 ml, petis",
        }) as HTMLInputElement
      ).value,
    ).toBe("2");
    // Back to pieces keeps the quantity; the choice is remembered for next time.
    fireEvent.click(screen.getByRole("button", { name: "Order in pieces" }));
    expect(screen.getByText("48 pieces (2 peti)")).toBeTruthy();
    expect(window.localStorage.getItem("ta.c.packs.c1")).toBe("[]");
  });

  it("switches to Hindi, remembers it on the server, and loads in Hindi next time", async () => {
    const calls = fakeApi({
      "GET /api/c/me": () => ({ body: ME }),
      "PATCH /api/c/me": () => ({ body: { language: "hi" } }),
      "GET /api/c/orders": () => ({ body: { orders: [ORDER] } }),
    });
    go("/orders");
    const { unmount } = render(<App />);
    expect(await screen.findByText("Waiting for approval")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "हिंदी में देखें (Switch to Hindi)" }));
    expect(await screen.findByText("मंज़ूरी का इंतज़ार")).toBeTruthy();
    expect(screen.getByRole("link", { name: "दुकान" })).toBeTruthy();
    expect(calls.find((c) => c.method === "PATCH" && c.path === "/api/c/me")?.body).toEqual({
      language: "hi",
    });
    unmount();
    // Next visit: /me says Hindi.
    fakeApi({
      "GET /api/c/me": () => ({ body: { ...ME, customer: { ...ME.customer, language: "hi" } } }),
      "GET /api/c/orders": () => ({ body: { orders: [ORDER] } }),
    });
    render(<App />);
    expect(await screen.findByRole("heading", { name: "मेरे ऑर्डर" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Switch to English" }));
    expect(await screen.findByRole("heading", { name: "My orders" })).toBeTruthy();
  });

  it("the repeat card pre-fills the cart from the last order", async () => {
    const calls = fakeApi({
      "GET /api/c/me": () => ({ body: ME }),
      "GET /api/c/catalog": () => ({ body: CATALOG }),
      "GET /api/c/orders": () => ({ body: { orders: [ORDER] } }),
      "POST /api/c/quote": () => new Promise(() => {}),
      "POST /api/c/orders/o1/reorder": () => ({ body: { lines: [{ itemId: "kulfi", qty: 4 }] } }),
    });
    go("/shop");
    render(<App />);
    const repeat = await screen.findByRole("button", { name: "Repeat" });
    await act(async () => {
      fireEvent.click(repeat);
    });
    expect(calls.some((c) => c.method === "POST" && c.path === "/api/c/orders/o1/reorder")).toBe(
      true,
    );
    await waitFor(() => expect(window.location.pathname).toBe("/cart"));
    const qty = (
      await screen.findAllByRole("textbox", { name: "Quantity of Punjabi Kulfi 60 ml" })
    )[0] as HTMLInputElement;
    expect(qty.value).toBe("4");
  });
});

describe("orders and account", () => {
  it("lists orders with status chips, and an empty state", async () => {
    fakeApi({
      "GET /api/c/me": () => ({ body: ME }),
      "GET /api/c/orders": [
        () => ({
          body: {
            orders: [
              ORDER,
              {
                ...ORDER,
                id: "o2",
                number: 1000,
                label: "#1000",
                status: "approved",
                statusLabel: "Delivered",
                invoiceNumber: "DF/25-26/0001",
              },
            ],
          },
        }),
      ],
    });
    go("/orders");
    render(<App />);
    expect(await screen.findByText("#1001")).toBeTruthy();
    expect(screen.getByText("Waiting for approval").className).toContain("review");
    expect(screen.getByText("Delivered").className).toContain("good");
    expect(screen.getByText("DF/25-26/0001")).toBeTruthy();
  });

  it("shows balance and ageing, pays by UPI link, and sends 'I've paid'", async () => {
    const calls = fakeApi({
      "GET /api/c/me": () => ({ body: ME }),
      "GET /api/c/account": () => ({
        body: {
          balancePaise: 172600,
          overduePaise: 39000,
          creditDays: 15,
          ageing: { notDuePaise: 133600, d1to30Paise: 39000, d31to60Paise: 0, d60plusPaise: 0 },
          openInvoices: [
            {
              id: "o1",
              kind: "invoice",
              number: "DF/25-26/0001",
              date: "2026-03-01",
              dueDate: "2026-03-16",
              amountPaise: 39000,
              openPaise: 39000,
              daysPastDue: 3,
            },
          ],
          receipts: [
            {
              id: "r1",
              amountPaise: 5000,
              mode: "upi",
              date: "2026-03-18",
              reference: "UTR1",
              status: "pending",
            },
          ],
          payment: {
            amountPaise: 172600,
            note: "Balance",
            link: "upi://pay?pa=demo%40okaxis&am=1726.00&cu=INR&tn=Balance",
            qrDataUrl: null,
          },
        },
      }),
      "POST /api/c/payments": () => ({
        status: 201,
        body: { receipt: { id: "r2", status: "pending", amountPaise: 172600 } },
      }),
    });
    go("/account");
    render(<App />);
    const pay = await screen.findByRole("link", { name: "Pay ₹1,726.00" });
    expect(pay.getAttribute("href")).toMatch(/^upi:\/\/pay\?/);
    expect(screen.getByText("3 days late", { exact: false })).toBeTruthy();
    expect(screen.getByText("Waiting for confirmation")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "I've paid" }));
    const sheet = await screen.findByRole("dialog", { name: "Tell us about your payment" });
    fireEvent.change(within(sheet).getByLabelText("UTR / reference number"), {
      target: { value: "412345678901" },
    });
    await act(async () => {
      fireEvent.click(within(sheet).getByRole("button", { name: "Send" }));
    });
    expect(await screen.findByText("Thanks! We'll confirm your payment shortly.")).toBeTruthy();
    const post = calls.find((c) => c.method === "POST" && c.path === "/api/c/payments");
    expect(post?.body).toEqual({ amountPaise: 172600, utr: "412345678901" });
  });
});

describe("links and sessions", () => {
  it("a used link explains itself and offers a new one on WhatsApp", async () => {
    fakeApi({
      "POST /api/c/session": () => ({
        status: 410,
        body: {
          error: {
            code: "LINK_USED",
            message: "This link was already opened on another phone or browser.",
            whatsappUrl: "https://wa.me/919000000099?text=order",
          },
        },
      }),
    });
    go("/o/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
    render(<App />);
    const link = await screen.findByRole("link", { name: "Get a new link on WhatsApp" });
    expect(link.getAttribute("href")).toBe("https://wa.me/919000000099?text=order");
    expect(screen.getByText(/already opened/)).toBeTruthy();
  });

  it("a first visit without a session shows how to get a link", async () => {
    fakeApi({
      "GET /api/c/me": () => ({
        body: { customer: null, whatsappUrl: "https://wa.me/1?text=order" },
      }),
    });
    go("/");
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Order on WhatsApp" })).toBeTruthy();
  });

  it("a successful exchange lands on the requested page, with a draft cart going to review", async () => {
    fakeApi({
      "POST /api/c/session": () => ({ body: { ok: true, draft: [{ itemId: "kulfi", qty: 24 }] } }),
      "GET /api/c/me": () => ({ body: ME }),
      "GET /api/c/catalog": () => ({ body: CATALOG }),
      "POST /api/c/quote": () => ({ body: { quote: quote(2500, 24) } }),
    });
    go("/o/BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB");
    render(<App />);
    expect(await screen.findByRole("dialog", { name: "Review your order" })).toBeTruthy();
    expect(window.location.pathname).toBe("/cart");
  });
});
