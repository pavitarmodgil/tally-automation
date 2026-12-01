/**
 * Server-rendered printable documents (invoice, slip, picking summary, statement).
 * No inline scripts or styles (strict CSP); the stylesheet is served from /api/docs/print.css.
 */
import { bpToPercent, formatINR, formatIsoDate, type Paise } from "@tally/core";

export function h(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export const money = (p: Paise) => h(formatINR(p));
export const pct = (bp: number) => `${h(bpToPercent(bp))}%`;
export const date = (iso: string | undefined) => (iso ? h(formatIsoDate(iso)) : "—");

export function page(
  title: string,
  body: string,
  options: { narrow?: boolean; watermark?: string | undefined } = {},
): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${h(title)}</title>
<link rel="stylesheet" href="/api/docs/print.css">
</head>
<body class="doc${options.narrow ? " narrow" : ""}">
${options.watermark ? `<div class="watermark" aria-hidden="true">${h(options.watermark)}</div>` : ""}
<main class="sheet">
${body}
</main>
</body>
</html>`;
}

export const PRINT_CSS = `
:root { --ink: #1c1b19; --muted: #5d5a54; --line: #d9d4ca; --paper: #fff; --accent: #0f5c5a; }
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body.doc { margin: 0; background: #f4f1ea; color: var(--ink);
  font: 13px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif; }
.sheet { background: var(--paper); max-width: 210mm; margin: 16px auto; padding: 14mm 12mm; border: 1px solid var(--line); }
h1 { font-size: 20px; margin: 0; letter-spacing: .02em; }
h2 { font-size: 14px; margin: 18px 0 6px; }
.muted { color: var(--muted); }
.mono, .num-doc { font-family: ui-monospace, "SFMono-Regular", Consolas, monospace; }
.num, td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.head { display: flex; justify-content: space-between; gap: 16px; border-bottom: 2px solid var(--ink); padding-bottom: 10px; }
.head .title { text-align: right; }
.head .title h1 { color: var(--accent); }
.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 24px; margin: 12px 0; }
.box { border: 1px solid var(--line); padding: 8px 10px; }
.box h3 { margin: 0 0 4px; font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); }
.kv { display: grid; grid-template-columns: auto 1fr; gap: 2px 10px; }
table { width: 100%; border-collapse: collapse; margin-top: 8px; }
th, td { border-bottom: 1px solid var(--line); padding: 5px 6px; vertical-align: top; }
th { text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); border-bottom: 1px solid var(--ink); }
tfoot td { border-bottom: none; }
.totals { margin-left: auto; width: min(100%, 320px); }
.totals td { border: none; padding: 3px 6px; }
.totals .grand td { border-top: 2px solid var(--ink); font-weight: 700; font-size: 15px; }
.words { margin-top: 8px; font-style: italic; }
.banner { border: 1px solid #b45309; background: #fef3c7; color: #78350f; padding: 8px 10px; margin: 10px 0; }
.note { border-left: 3px solid var(--accent); padding: 4px 10px; margin: 10px 0; }
.sign { margin-top: 36px; text-align: right; }
.sign .line { margin-top: 40px; border-top: 1px solid var(--ink); display: inline-block; padding-top: 4px; min-width: 200px; text-align: center; }
.footer { margin-top: 18px; font-size: 11px; color: var(--muted); }
.watermark { position: fixed; inset: 40% 0 auto; text-align: center; font-size: 96px; font-weight: 800; color: rgba(185,28,28,.14); transform: rotate(-20deg); pointer-events: none; }
.check { width: 18px; height: 18px; border: 1.5px solid var(--ink); display: inline-block; }
th.tick, td.tick { width: 30px; padding-right: 0; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.toolbar { max-width: 210mm; margin: 12px auto 0; display: flex; gap: 8px; justify-content: flex-end; }
.toolbar a { color: var(--accent); font-weight: 600; }
body.narrow .sheet { max-width: 80mm; padding: 4mm; font-size: 11px; }
body.narrow .grid { grid-template-columns: 1fr; }
body.narrow .head { flex-direction: column; }
body.narrow .head .title { text-align: left; }
body.narrow .wide-only { display: none; }
@media (max-width: 640px) { .sheet { margin: 0; border: none; padding: 16px; } .grid { grid-template-columns: 1fr; } .scroll { overflow-x: auto; } }
@page { size: A4; margin: 12mm; }
/* Thermal roll: a named page (@page can't be scoped by a body class). 80 mm wide; roll printers trim the blank length. */
@page thermal { size: 80mm 297mm; margin: 3mm; }
@media print {
  body.doc { background: #fff; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
  body.narrow { page: thermal; }
  .sheet, body.narrow .sheet { margin: 0; border: none; max-width: none; padding: 0; }
  .toolbar { display: none; }
  thead { display: table-header-group; }
  tr, .box, .totals, .sign, .head { break-inside: avoid; }
  h2 { break-after: avoid; }
  a { color: inherit; text-decoration: none; }
}
`;
