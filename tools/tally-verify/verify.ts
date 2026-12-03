/**
 * `npm run tally:verify -- …` — the Tally verification kit. See tools/tally-verify/README.md.
 *
 *   --write <dir>                          offline: write masters.xml + every voucher for manual import
 *   --url http://<tally-pc>:9000 --company "Demo Verify Co"
 *                                          import masters, post both conventions + samples to a TEST
 *                                          company, read back, print the verdict, save a report
 *   --inspect --url … --company "<real company>" --from 2025-04-01 [--to …] [--numbers A,B]
 *                                          READ-ONLY: show how Tally recorded existing vouchers
 *   --import-check --url … --company "<real company>" [--report <dir>]
 *                                          READ-ONLY: run the "Import from Tally" queries and save
 *                                          Tally's answers so the parsers can be checked
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { isIsoDate, type IsoDate } from "@tally/core";
import { REPO_ROOT } from "@tally/api";
import {
  buildMastersXml,
  checkImport,
  httpPost,
  inspectVouchers,
  looksLikeTestCompany,
  planVouchers,
  prepareSample,
  renderReport,
  runVerification,
} from "./kit.ts";

const { values: a } = parseArgs({
  options: {
    url: { type: "string" },
    company: { type: "string", default: "Demo Frozen Foods Verify" },
    date: { type: "string", default: "2026-03-31" },
    write: { type: "string" },
    inspect: { type: "boolean", default: false },
    "import-check": { type: "boolean", default: false },
    from: { type: "string" },
    to: { type: "string" },
    numbers: { type: "string" },
    "skip-masters": { type: "boolean", default: false },
    "skip-samples": { type: "boolean", default: false },
    "i-am-sure-this-is-a-test-company": { type: "boolean", default: false },
    report: { type: "string" },
  },
});

const fail = (msg: string): never => {
  console.error(msg);
  process.exit(2);
};
const date = (v: string | undefined, name: string): IsoDate => {
  if (!v || !isIsoDate(v)) fail(`--${name} must be YYYY-MM-DD`);
  return v as IsoDate;
};

const samplesDir = path.join(REPO_ROOT, "docs/tally-samples");
const samples = readdirSync(samplesDir)
  .filter((f) => /^(sales|receipt)-.*\.xml$/.test(f))
  .sort()
  .map((file) => ({ file, xml: readFileSync(path.join(samplesDir, file), "utf8") }));

const company = a.company!;
const voucherDate = date(a.date, "date");
const prefix = `TV${Date.now().toString(36).slice(-4).toUpperCase()}`;

if (a.write) {
  const dir = path.resolve(a.write);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "00-masters.xml"), buildMastersXml(company));
  const planned = planVouchers({ company, date: voucherDate, prefix });
  for (const [i, p] of planned.entries()) {
    const name = `${String(i + 1).padStart(2, "0")}-${p.convention}-${p.scenario.key}.xml`;
    writeFileSync(path.join(dir, name), p.xml);
  }
  for (const [i, s] of samples.entries()) {
    writeFileSync(
      path.join(dir, `sample-${s.file}`),
      prepareSample(s.xml, {
        company,
        date: voucherDate,
        number: `${prefix}-S${String(i + 1).padStart(2, "0")}`,
      }),
    );
  }
  console.log(
    `Wrote ${1 + planned.length + samples.length} files to ${dir} for company "${company}".`,
  );
  console.log(
    "Import 00-masters.xml first (Gateway of Tally → Import → Masters), then the vouchers (Import → Transactions).",
  );
  process.exit(0);
}

if (!a.url)
  fail(
    "Pass --url http://<tally-pc>:9000 (or --write <dir> to work offline). See tools/tally-verify/README.md.",
  );
const post = httpPost(a.url!);

if (a.inspect) {
  const from = date(a.from, "from");
  const to = a.to ? date(a.to, "to") : from;
  const numbers = (a.numbers ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  console.log(
    `Read-only: Day Book of "${company}" from ${from} to ${to}${numbers.length ? ` for ${numbers.join(", ")}` : ""}.`,
  );
  const vouchers = await inspectVouchers({ company, from, to, numbers, post });
  if (vouchers.length === 0)
    console.log(
      "No matching vouchers. Check the company name and the dates (EDU vouchers were dated 2025-04-01 by the legacy app).",
    );
  for (const v of vouchers) {
    console.log(`\n${v.number} · ${v.type} · party ${v.party}`);
    for (const e of v.entries)
      console.log(
        `  ${e.side.padEnd(2)}  ${Math.abs(e.amount).toFixed(2).padStart(12)}  ${e.ledger}`,
      );
    const p = v.entries.find((e) => e.ledger === v.party);
    if (p)
      console.log(
        `  → the customer is on the ${p.side === "Dr" ? "DEBIT side (correct for a sale)" : p.side === "Cr" ? "CREDIT side (inverted for a sale)" : "? side"}`,
      );
  }
  process.exit(0);
}

if (a["import-check"]) {
  console.log(
    `Read-only: reading stock items and Sundry Debtors of "${company}" like Import from Tally does.`,
  );
  const check = await checkImport({ company, post });
  for (const line of check.summary) console.log(`  ${line}`);
  const dir = path.resolve(a.report ?? `tally-import-check-${prefix}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "stock-items.xml"), check.rawStock);
  writeFileSync(path.join(dir, "debtors.xml"), check.rawDebtors);
  writeFileSync(path.join(dir, "stock-groups.xml"), check.rawGroups);
  writeFileSync(
    path.join(dir, "parsed.json"),
    JSON.stringify({ stockItems: check.stockItems, debtors: check.debtors }, null, 2),
  );
  console.log(`\nSaved Tally's answers and what we read from them to ${dir}.`);
  console.log(
    "Compare a few rows of parsed.json with Tally. The folder holds your business data: keep it private.",
  );
  // Not process.exit(): on Windows that can abort while fetch's sockets are closing.
  process.exitCode = check.stockItems && check.debtors ? 0 : 1;
} else {
  if (!looksLikeTestCompany(company) && !a["i-am-sure-this-is-a-test-company"]) {
    fail(
      `Refusing to post to "${company}": the name doesn't look like a test company.\n` +
        `Create a separate company in Tally (e.g. "Demo Frozen Foods Verify") and pass --company with its exact name.\n` +
        `Use --inspect for read-only checks on your real company.`,
    );
  }

  console.log(
    `Tally verification kit → ${a.url}, company "${company}", voucher date ${voucherDate}, run ${prefix}`,
  );
  const report = await runVerification({
    company,
    date: voucherDate,
    prefix,
    post,
    importMasters: !a["skip-masters"],
    samples: a["skip-samples"] ? [] : samples,
    log: (l) => console.log(l),
  });
  const md = renderReport(report, {
    url: a.url!,
    company,
    date: voucherDate,
    at: new Date().toISOString(),
  });
  const out = path.resolve(a.report ?? `tally-verify-report-${prefix}.md`);
  writeFileSync(out, md);
  console.log(`\nVERDICT: ${report.verdict.message}`);
  for (const r of report.results)
    console.log(
      `  ${r.convention.padEnd(12)} trial balance: ${r.trialBalance.padEnd(9)} day book: ${r.dayBook}`,
    );
  console.log(`\nFull report: ${out}`);
  process.exitCode = report.verdict.kind === "one" || report.verdict.kind === "both" ? 0 : 1;
}
