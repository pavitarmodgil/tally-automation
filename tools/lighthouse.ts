/**
 * `npm run lighthouse -- <customer link>` — Lighthouse (accessibility, performance,
 * best practices; mobile) on the customer shop, orders and account pages of a running
 * `npm run demo`. Pass the "Customer link" the demo prints; this exchanges it for a
 * customer session and audits with that cookie.
 *
 * Needs Google Chrome installed. Runs `npx lighthouse@13.6.0` (downloaded on first use,
 * not a project dependency). Reports are written to `.data/lighthouse/`.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "@tally/api";

const linkArg = process.argv[2];
if (!linkArg?.includes("/o/")) {
  console.error("Usage: npm run lighthouse -- http://localhost:4000/o/<token>");
  process.exit(1);
}
const link = new URL(linkArg);
const base = link.origin;
const out = path.join(REPO_ROOT, ".data/lighthouse");
mkdirSync(out, { recursive: true });

const exchange = await fetch(`${base}/api/c/session`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-requested-with": "tally-app", origin: base },
  body: JSON.stringify({ token: link.pathname.split("/o/")[1] }),
});
if (!exchange.ok) {
  console.error(`The link was refused (${exchange.status}). Links work once; restart the demo.`);
  process.exit(1);
}
const cookie = exchange.headers.get("set-cookie")!.split(";")[0]!;
const headersFile = path.join(out, "headers.json");
writeFileSync(headersFile, JSON.stringify({ Cookie: cookie }));

interface Report {
  categories: Record<string, { score: number; auditRefs: Array<{ id: string; weight: number }> }>;
  audits: Record<
    string,
    { id: string; title: string; score: number | null; numericValue?: number }
  >;
}
const rows: string[] = [];
for (const page of ["shop", "orders", "account"]) {
  const file = path.join(out, `${page}.json`);
  execFileSync(
    "npx",
    [
      "--yes",
      "lighthouse@13.6.0",
      `${base}/${page}`,
      "--quiet",
      "--only-categories=accessibility,performance,best-practices",
      "--form-factor=mobile",
      "--chrome-flags=--headless=new",
      `--extra-headers=${headersFile}`,
      "--output=json",
      `--output-path=${file}`,
    ],
    { stdio: "inherit", shell: process.platform === "win32" },
  );
  const r = JSON.parse(readFileSync(file, "utf8")) as Report;
  const score = (k: string) => Math.round(r.categories[k]!.score * 100);
  const a11yFails = r.categories
    .accessibility!.auditRefs.filter((ref) => ref.weight > 0 && (r.audits[ref.id]?.score ?? 1) < 1)
    .map((ref) => ref.id);
  rows.push(
    `| /${page} | ${score("accessibility")} | ${score("performance")} | ${score("best-practices")} | ${Math.round(r.audits["largest-contentful-paint"]!.numericValue!)} ms | ${Math.round(r.audits["total-blocking-time"]!.numericValue!)} ms | ${r.audits["cumulative-layout-shift"]!.numericValue!.toFixed(3)} | ${a11yFails.join(", ") || "none"} |`,
  );
}
console.log(`
Lighthouse 13.6.0, mobile emulation (simulated slow 4G + 4x CPU slowdown), ${base}

| Page | Accessibility | Performance | Best practices | LCP | TBT | CLS | Failed a11y audits |
|---|---:|---:|---:|---:|---:|---:|---|
${rows.join("\n")}
`);
