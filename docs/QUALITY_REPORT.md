# Quality report: accessibility, performance, print

Measured on 2026-11-20 against `npm run demo` on a developer laptop. These are real runs, not targets. Numbers on other machines, and against a hosted database, will differ. Re-run them with the commands below.

## Accessibility (Lighthouse)

Command: `npm run demo`, then `npm run lighthouse -- <the Customer link it prints>`.
Lighthouse 13.6.0, mobile emulation (simulated slow 4G, 4× CPU slowdown), Chrome headless.

| Page | Accessibility | Performance | Best practices | LCP | TBT | CLS |
|---|---:|---:|---:|---:|---:|---:|
| /shop | 100 | 100 | 100 | 1,822 ms | 14 ms | 0.000 |
| /orders | 100 | 100 | 100 | 765 ms | 0 ms | 0.000 |
| /account | 100 | 100 | 100 | 1,814 ms | 0 ms | 0.000 |

That is the final run. The requirement is accessibility ≥ 90 on these three pages. Earlier runs, and what changed between them:

| Run | Shop a11y / perf / LCP | Orders | Account | Change before the next run |
|---|---|---|---|---|
| 1 | 96 / 96 / 2.7 s | 100 / 100 / 0.76 s | 100 / 96 / 2.7 s | Out-of-stock rows were faded with `opacity: 0.6`, taking their price and "Out of stock" text down to 2.6:1 (`color-contrast` failed). They now use a tinted background with full-contrast text. |
| 2 | 100 / 100 / 0.76 s | 100 / 100 / 0.76 s | 100 / 97 / 2.6 s | Found while reading the numbers: the server sent text **uncompressed** (the 84 kB-gzip bundle went over the wire as 268 kB). Added gzip (`compression` middleware). |
| 3 (final) | 100 / 100 / 1.8 s | 100 / 100 / 0.77 s | 100 / 100 / 1.8 s | — |

Simulated LCP moves between runs because the largest element is painted after the catalog/account API answers; compare the account page across runs 2 and 3 for the compression effect.

Other accessibility work in M8:

- Visible `:focus-visible` outline everywhere, and a "Skip to content" link in the admin.
- Escape closes the admin drawer and returns focus to the menu button. A closed drawer is `visibility: hidden`, so it leaves the tab order.
- Sheets and dialogs trap focus, close on Escape and restore focus (`components/ui.tsx`).
- `aria-live` on the cart total, the order total in the admin "New order" page, toasts and the simulator conversation.
- `prefers-reduced-motion` turns animations and transitions off (`styles/base.css`).
- Every input has a label (Lighthouse `label` audit passes; admin tables use visually hidden labels for inline inputs).
- The admin login has a Show/Hide password button with `aria-pressed`.

## Performance

### Bundle size

| Bundle | Size (gzip) | Budget |
|---|---:|---:|
| Customer entry JS (`index-*.js`) | 84.2 kB | ≤ 100 kB |
| Customer CSS | 3.3 kB | — |
| Admin chunk (lazy, loaded only under `/admin`) | 23 kB JS + 1.5 kB CSS | — |

From `npm run build` (Vite) on 2026-11-20. Measured over HTTP from the demo with `Accept-Encoding: gzip`: the entry JS transfers as 83,440 bytes (268,385 bytes uncompressed).

### Perf fixture: 500 items, 200 customers, 5,000 orders

Command: `npm run perf`. It builds the fixture through the real service layer (server-side pricing, transactions, gapless invoice numbers, sync jobs) in an in-memory MongoDB replica set. It then times each endpoint 30 times after one warm-up.

Machine: 13th Gen Intel(R) Core(TM) i5-13450HX (16 threads), 24 GB RAM, win32 10.0.26200, Node v24.14.0.
Database: MongoDB in memory on the same machine (no network latency). 30 timed requests per row after one warm-up.

Fixture: 500 items, 200 customers, 5000 orders (4218 approved here), 4226 sync jobs.

| Build step | Count | Total | Per record |
|---|---:|---:|---:|
| Demo seed (users, settings, 12 items, 6 customers, 8 orders) | 1 | 0.9 s | — |
| Items via createItem (to 500) | 488 | 7.6 s | 15.6 ms |
| Customers via createCustomer (to 200) | 194 | 2.4 s | 12.4 ms |
| Orders via placeCustomerOrder + approveOrder (to 5000, ~85% approved) | 4993 | 283.8 s | 56.8 ms |

| Request | Median | p95 | Max | Response size |
|---|---:|---:|---:|---:|
| Customer: catalog (500 items, customer prices) | 14.8 ms | 18.8 ms | 22.2 ms | 130.9 kB |
| Customer: quote, 10 lines | 6.5 ms | 7.8 ms | 7.9 ms | 3.1 kB |
| Customer: my orders | 6.4 ms | 8.2 ms | 8.6 ms | 33.8 kB |
| Customer: account (balance, ageing, invoices) | 15.0 ms | 19.3 ms | 19.8 ms | 7.4 kB |
| Customer: place order, 10 lines | 28.3 ms | 46.7 ms | 46.9 ms | 2.3 kB |
| Admin: inbox dashboard | 55.2 ms | 81.2 ms | 81.5 ms | 0.7 kB |
| Admin: orders, All tab, first 50 | 16.1 ms | 20.7 ms | 23.3 ms | 19.4 kB |
| Admin: orders, To review tab | 9.7 ms | 13.2 ms | 13.5 ms | 19.4 kB |
| Admin: orders, search by customer name | 15.9 ms | 22.6 ms | 23.6 ms | 24.2 kB |
| Admin: order detail | 5.3 ms | 6.6 ms | 6.7 ms | 2.4 kB |
| Admin: collections (balances + ageing, 200 customers) | 50.9 ms | 73.9 ms | 75.1 ms | 57.6 kB |
| Admin: customers list | 5.7 ms | 6.5 ms | 6.5 ms | 68.3 kB |
| Admin: catalog list (500 items) | 8.7 ms | 10.9 ms | 11.8 ms | 149.6 kB |
| Admin: picking summary | 98.6 ms | 137 ms | 138 ms | 738.9 kB |
| Admin: accounting sync overview | 19.1 ms | 34.7 ms | 35.5 ms | 8.7 kB |
| Admin: customers CSV export | 6.1 ms | 7.6 ms | 9.5 ms | 21.1 kB |
| Admin: invoice HTML | 4.0 ms | 6.1 ms | 6.3 ms | 3.4 kB |
| Admin: invoice PDF | 69.8 ms | 87.2 ms | 94.7 ms | 12.2 kB |
| Admin: approve one order (transaction + invoice number + sync job) | 15.6 ms | 29.8 ms | 31.4 ms | 5.1 kB |

Run 2026-11-20 with gzip on (Node's `fetch` asks for compressed responses). Response sizes are uncompressed JSON/HTML. An earlier run without compression gave the same picture within a few milliseconds per row.

What stands out:

- **Every request has a median under 100 ms; the slowest p95 is 137 ms** (picking summary). The picking summary is a worst case here. The fixture approves orders across 180 days and leaves about 1,300 of them undispatched, so one summary covers far more orders than a real day's packing.
- **Inbox dashboard (55 ms) and collections (51 ms)** aggregate all 5,000 orders and the receipts on every load. That is fine at this size. If the order count grows by 10×, these are the first candidates for caching or pre-aggregation.
- **Invoice PDF (70 ms)** is CPU time in pdfkit (embedding Noto Sans subsets).
- **Building the fixture** took ~57 ms per order (place + approve + fulfilment, each in its own transaction). That is about 1,000 orders a minute through the full service layer, far above what the business needs.

How to read these numbers:

- MongoDB runs in memory on the same machine, so there is **no network latency**. Against MongoDB Atlas, add the round-trip time between the host and the database (typically 1–30 ms) for each query a request makes.
- A single Node process on a laptop. The production host will be slower or faster depending on its CPU share.
- Orders were placed through the same functions the API uses, one after another. This is not a concurrency benchmark.

## Print

Checked by printing each document to PDF through headless Chrome with `preferCSSPageSize`, then reading the PDFs page by page.

| Document | Paper | Result |
|---|---|---|
| Tax invoice | A4 (210 × 297 mm) | 1 page: header, bill-to/supply boxes, line table with HSN, CGST/SGST columns, totals, amount in words, HSN summary, signatory |
| Tax invoice, thermal (`?format=narrow`, "Thermal" button) | 80 mm roll (`@page thermal`) | 1 page: single column, HSN summary dropped, totals and words kept |
| Packing slip | A4 | tick column, item + Tally name, quantity, "Packed by" line |
| Picking summary | A4 | item-wise totals with tick column, orders included |
| Customer statement | A4 | balance box, ledger with running balance, ageing |

Fixed while checking:

- The thermal layout printed on A4. `@page` can't be scoped by a body class, and `size: 80mm auto` is invalid CSS. It now uses a named page (`body.narrow { page: thermal }`, `@page thermal { size: 80mm 297mm }`).
- On the slip and picking summary the empty first column took a quarter of the width. It is now a 30 px tick column with a hidden "Packed" header.
- Rows, boxes, totals and signature blocks no longer split across pages. Table headers repeat on each page.

## Copy review

All customer and admin strings, and every API error message, were read for tone and consistency. Messages are plain and say what to do next. Changed:

- "Invalid cursor." → "That page of results has expired. Reload the list."
- "A price list with this name exists." → "A price list with this name already exists."
