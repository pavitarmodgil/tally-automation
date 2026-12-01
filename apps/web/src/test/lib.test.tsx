import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, get, patch, post } from "../lib/api.ts";
import { Link, RouterProvider, Routes, matchPath, useRouter } from "../lib/router.tsx";

afterEach(() => vi.unstubAllGlobals());

describe("router", () => {
  it("matches params, wildcards and exact lengths", () => {
    expect(matchPath("/admin/orders/:id", "/admin/orders/o%201")).toEqual({ id: "o 1" });
    expect(matchPath("/admin/orders/:id", "/admin/orders")).toBeNull();
    expect(matchPath("/admin/orders", "/admin/orders/o1")).toBeNull();
    expect(matchPath("/admin/*", "/admin/a/b")).toEqual({ "*": "a/b" });
    expect(matchPath("/", "/")).toEqual({});
    expect(matchPath("/shop", "/shop/")).toEqual({}); // a trailing slash still matches
  });

  it("links navigate in place; modified clicks are left to the browser; unknown paths fall back", () => {
    window.history.replaceState(null, "", "/a");
    function Where() {
      const { path, search } = useRouter();
      return (
        <p>
          at {path}
          {search.get("q") ? ` q=${search.get("q")}` : ""}
        </p>
      );
    }
    render(
      <RouterProvider>
        <Link to="/b?q=1">to b</Link>
        <Routes
          routes={[
            { path: "/a", render: () => <Where /> },
            { path: "/b", render: () => <Where /> },
            { path: "/items/:id", render: (p) => <p>item {p.id}</p> },
          ]}
          fallback={<p>not found</p>}
        />
      </RouterProvider>,
    );
    expect(screen.getByText("at /a")).toBeTruthy();
    fireEvent.click(screen.getByText("to b"), { ctrlKey: true });
    expect(screen.getByText("at /a")).toBeTruthy(); // new tab: no in-app navigation
    fireEvent.click(screen.getByText("to b"));
    expect(screen.getByText("at /b q=1")).toBeTruthy();
    expect(window.location.pathname).toBe("/b");
    window.history.pushState(null, "", "/items/42");
    fireEvent(window, new PopStateEvent("popstate"));
    expect(screen.getByText("item 42")).toBeTruthy();
    window.history.pushState(null, "", "/nowhere");
    fireEvent(window, new PopStateEvent("popstate"));
    expect(screen.getByText("not found")).toBeTruthy();
  });
});

describe("api client", () => {
  it("sends the CSRF header always and JSON only with a body", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    await get("/api/x");
    await post("/api/y", { a: 1 });
    await patch("/api/z", { b: 2 });
    const calls = fetch.mock.calls as unknown as Array<[string, RequestInit]>;
    expect(calls[0]![1].headers).toEqual({ "X-Requested-With": "tally-app" });
    expect(calls[0]![1].body).toBeUndefined();
    expect(calls[1]![1]).toMatchObject({
      method: "POST",
      credentials: "same-origin",
      headers: { "X-Requested-With": "tally-app", "Content-Type": "application/json" },
      body: '{"a":1}',
    });
    expect(calls[2]![1].method).toBe("PATCH");
  });

  it("turns server errors, junk and network failures into ApiError", async () => {
    const answers = [
      new Response(
        JSON.stringify({ error: { code: "VALIDATION", message: "Check the form", fields: ["a"] } }),
        { status: 400 },
      ),
      new Response("<html>gateway</html>", { status: 502 }),
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        const next = answers.shift();
        if (!next) throw new TypeError("Failed to fetch");
        return next;
      }),
    );
    const error = (p: Promise<unknown>) => p.then(() => null).catch((e: unknown) => e as ApiError);
    const a = await error(post("/api/a", {}));
    expect(a).toMatchObject({ status: 400, code: "VALIDATION", message: "Check the form" });
    expect(a?.details).toEqual({ fields: ["a"] });
    const b = await error(get("/api/b"));
    expect(b).toMatchObject({ status: 502, code: "HTTP_502" });
    expect(b?.message).toBe("Something went wrong. Please try again.");
    const c = await error(get("/api/c"));
    expect(c).toMatchObject({ status: 0, code: "OFFLINE" });
    expect(c).toBeInstanceOf(ApiError);
  });
});
