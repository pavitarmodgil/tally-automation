/**
 * Tally verification kit (docs/NEXT_PLAN.md P0.2, ADR 0013).
 *
 * Proves, on a real TallyPrime **test company**, which amount sign convention puts the
 * party on the debit side and Sales on the credit side. It:
 *   1. imports masters (units, ledgers, stock items) so no hand setup is needed;
 *   2. posts the same vouchers in both conventions, each against its own party and
 *      sales ledger so the results can't mix;
 *   3. reads them back two ways: the Day Book export (ISDEEMEDPOSITIVE per entry) and
 *      the Trial Balance (explicit Dr / Cr columns, no sign assumptions);
 *   4. prints a verdict.
 *
 * Built and unit-tested against a scripted fake (tools/test/tally-verify.test.ts).
 * It has NOT been run against a real Tally: expect to adjust export details on first use.
 */
import { computeLineTax, computeTotals, toTallyDate, type IsoDate, type Paise } from "@tally/core";
import {
  buildReceiptVoucherXml,
  buildSalesVoucherXml,
  childText,
  debtorImportQuery,
  inheritFromGroups,
  parseDebtorImport,
  parseStockGroupImport,
  parseStockImport,
  stockGroupImportQuery,
  stockImportQuery,
  type TallyDebtor,
  type TallyStockItem,
  el,
  findAll,
  parseImportResponse,
  parseXml,
  serializeXml,
  type ImportResult,
  type SignConvention,
  type XmlElement,
  type XmlNode,
} from "@tally/tally";

export const CONVENTIONS: readonly SignConvention[] = ["legacy", "tally-export"];

/** Ledgers the verification vouchers use; one party and one sales ledger per convention. */
export const VERIFY_LEDGERS = {
  party: { legacy: "TV Party Legacy", "tally-export": "TV Party Export" },
  sales: { legacy: "TV Sales Legacy", "tally-export": "TV Sales Export" },
  cgst: "TV CGST",
  sgst: "TV SGST",
  igst: "TV IGST",
  roundOff: "TV Round Off",
  cash: "Cash",
  bank: "TV Bank",
} as const;

export interface UnitMaster {
  name: string;
}
export interface LedgerMaster {
  name: string;
  parent: string;
  billWise?: boolean;
  gstDutyHead?: "Central Tax" | "State Tax" | "Integrated Tax";
}
export interface StockItemMaster {
  name: string;
  unit: string;
}

/** Everything the kit's vouchers and the docs/tally-samples files refer to. */
export const MASTERS: {
  units: UnitMaster[];
  ledgers: LedgerMaster[];
  stockItems: StockItemMaster[];
} = {
  units: [{ name: "bx" }, { name: "pcs" }, { name: "PKT" }],
  ledgers: [
    // The kit's own verification ledgers.
    { name: VERIFY_LEDGERS.party.legacy, parent: "Sundry Debtors", billWise: true },
    { name: VERIFY_LEDGERS.party["tally-export"], parent: "Sundry Debtors", billWise: true },
    { name: VERIFY_LEDGERS.sales.legacy, parent: "Sales Accounts" },
    { name: VERIFY_LEDGERS.sales["tally-export"], parent: "Sales Accounts" },
    { name: VERIFY_LEDGERS.cgst, parent: "Duties & Taxes", gstDutyHead: "Central Tax" },
    { name: VERIFY_LEDGERS.sgst, parent: "Duties & Taxes", gstDutyHead: "State Tax" },
    { name: VERIFY_LEDGERS.igst, parent: "Duties & Taxes", gstDutyHead: "Integrated Tax" },
    { name: VERIFY_LEDGERS.roundOff, parent: "Indirect Expenses" },
    { name: VERIFY_LEDGERS.bank, parent: "Bank Accounts" },
    // Masters used by docs/tally-samples/*.xml ("Cash" exists in every new company).
    { name: "Sunrise Bakery", parent: "Sundry Debtors", billWise: true },
    { name: `R&S Bakers 'Main' "Shop"`, parent: "Sundry Debtors", billWise: true },
    { name: "Sales", parent: "Sales Accounts" },
    { name: "Sales @5%", parent: "Sales Accounts" },
    { name: "Sales @12%", parent: "Sales Accounts" },
    { name: "CGST", parent: "Duties & Taxes", gstDutyHead: "Central Tax" },
    { name: "SGST", parent: "Duties & Taxes", gstDutyHead: "State Tax" },
    { name: "IGST", parent: "Duties & Taxes", gstDutyHead: "Integrated Tax" },
    { name: "Round Off", parent: "Indirect Expenses" },
    { name: "HDFC Bank", parent: "Bank Accounts" },
  ],
  stockItems: [
    { name: "Kulfi_Punjabi_60ml", unit: "bx" },
    { name: "Vanilla_750ml_Combo", unit: "pcs" },
    { name: "FrenchFries_2.5Kg", unit: "PKT" },
    { name: `R&S <Special> "Kulfi" 'Box'`, unit: "pcs" },
  ],
};

function importEnvelope(company: string, reportName: string, messages: XmlNode[]): string {
  return serializeXml(
    el("ENVELOPE", [
      el("HEADER", [el("TALLYREQUEST", "Import Data")]),
      el("BODY", [
        el("IMPORTDATA", [
          el("REQUESTDESC", [
            el("REPORTNAME", reportName),
            el("STATICVARIABLES", [el("SVCURRENTCOMPANY", company)]),
          ]),
          el(
            "REQUESTDATA",
            messages.map((m) => el("TALLYMESSAGE", [m], { "xmlns:UDF": "TallyUDF" })),
          ),
        ]),
      ]),
    ]),
  );
}

/** One "All Masters" import: units first, then ledgers, then stock items. */
export function buildMastersXml(company: string, masters = MASTERS): string {
  const units = masters.units.map((u) =>
    el("UNIT", [el("NAME", u.name), el("ISSIMPLEUNIT", "Yes"), el("DECIMALPLACES", "0")], {
      NAME: u.name,
      ACTION: "Create",
    }),
  );
  const ledgers = masters.ledgers.map((l) =>
    el(
      "LEDGER",
      [
        el("NAME.LIST", [el("NAME", l.name)]),
        el("PARENT", l.parent),
        l.billWise ? el("ISBILLWISEON", "Yes") : null,
        l.gstDutyHead ? el("TAXTYPE", "GST") : null,
        l.gstDutyHead ? el("GSTDUTYHEAD", l.gstDutyHead) : null,
      ],
      { NAME: l.name, ACTION: "Create" },
    ),
  );
  const items = masters.stockItems.map((s) =>
    el(
      "STOCKITEM",
      [el("NAME.LIST", [el("NAME", s.name)]), el("PARENT", ""), el("BASEUNITS", s.unit)],
      { NAME: s.name, ACTION: "Create" },
    ),
  );
  return importEnvelope(company, "All Masters", [...units, ...ledgers, ...items]);
}

// ── Scenario vouchers ──────────────────────────────────────────────────────────

interface ScenarioLine {
  stockItem: string;
  unit: string;
  qty: number;
  ratePaise: Paise;
  discountBp: number;
  gstRateBp: number;
}
export interface Scenario {
  key: string;
  title: string;
  kind: "sales" | "receipt";
  interstate?: boolean;
  roundOff?: boolean;
  billWise?: boolean;
  lines?: ScenarioLine[];
  /** Receipt: a fraction of the matching sales scenario's total, allocated to it. */
  receiptOf?: string;
}

const kulfi = (qty: number, discountBp = 0): ScenarioLine => ({
  stockItem: "Kulfi_Punjabi_60ml",
  unit: "bx",
  qty,
  ratePaise: 28629,
  discountBp,
  gstRateBp: 500,
});
const fries = (qty: number): ScenarioLine => ({
  stockItem: "FrenchFries_2.5Kg",
  unit: "PKT",
  qty,
  ratePaise: 26500,
  discountBp: 0,
  gstRateBp: 1200,
});

/** What the run proves, per convention. "sign" is the decisive one. */
export const SCENARIOS: Scenario[] = [
  {
    key: "sign",
    title: "Sales, one line, CGST+SGST (decides the convention)",
    kind: "sales",
    lines: [kulfi(10)],
  },
  {
    key: "igst",
    title: "Sales, inter-state → IGST",
    kind: "sales",
    interstate: true,
    lines: [kulfi(4)],
  },
  {
    key: "roundoff",
    title: "Sales, two GST rates + round-off",
    kind: "sales",
    roundOff: true,
    lines: [kulfi(3), fries(2)],
  },
  { key: "discount", title: "Sales, line discount", kind: "sales", lines: [kulfi(5, 1000)] },
  {
    key: "billwise",
    title: "Sales, bill-wise New Ref",
    kind: "sales",
    billWise: true,
    lines: [kulfi(2)],
  },
  {
    key: "receipt",
    title: "Receipt, bill-wise Agst Ref to the bill-wise invoice",
    kind: "receipt",
    billWise: true,
    receiptOf: "billwise",
  },
];

export interface PlannedVoucher {
  scenario: Scenario;
  convention: SignConvention;
  number: string;
  type: "Sales" | "Receipt";
  party: string;
  totalPaise: Paise;
  xml: string;
}

export function planVouchers(opts: {
  company: string;
  date: IsoDate;
  prefix: string;
}): PlannedVoucher[] {
  const out: PlannedVoucher[] = [];
  for (const convention of CONVENTIONS) {
    const tag = convention === "legacy" ? "L" : "X";
    const party = VERIFY_LEDGERS.party[convention];
    const totals = new Map<string, { number: string; totalPaise: Paise }>();
    for (const [i, sc] of SCENARIOS.entries()) {
      const number = `${opts.prefix}-${tag}${String(i + 1).padStart(2, "0")}`;
      if (sc.kind === "sales") {
        const taxed = sc.lines!.map((l) => ({
          line: l,
          tax: computeLineTax({
            unitPricePaise: l.ratePaise,
            qty: l.qty,
            discountBp: l.discountBp,
            gstRateBp: l.gstRateBp,
            basis: "exclusive",
            interstate: Boolean(sc.interstate),
          }),
        }));
        const t = computeTotals(
          taxed.map((x) => x.tax),
          Boolean(sc.roundOff),
        );
        const xml = buildSalesVoucherXml({
          company: opts.company,
          voucherType: "Sales",
          voucherNumber: number,
          date: opts.date,
          partyLedger: party,
          narration: `Tally verification kit: ${sc.title} (${convention})`,
          lines: taxed.map(({ line, tax }) => ({
            stockItem: line.stockItem,
            unit: line.unit,
            qty: line.qty,
            ratePaise: line.ratePaise,
            discountBp: line.discountBp,
            amountPaise: tax.taxablePaise,
            gstRateBp: line.gstRateBp,
          })),
          cgstPaise: t.cgstPaise,
          sgstPaise: t.sgstPaise,
          igstPaise: t.igstPaise,
          roundOffPaise: t.roundOffPaise,
          totalPaise: t.grandTotalPaise,
          ledgers: {
            sales: VERIFY_LEDGERS.sales[convention],
            cgst: VERIFY_LEDGERS.cgst,
            sgst: VERIFY_LEDGERS.sgst,
            igst: VERIFY_LEDGERS.igst,
            roundOff: VERIFY_LEDGERS.roundOff,
          },
          billWise: Boolean(sc.billWise),
          signConvention: convention,
        });
        totals.set(sc.key, { number, totalPaise: t.grandTotalPaise });
        out.push({
          scenario: sc,
          convention,
          number,
          type: "Sales",
          party,
          totalPaise: t.grandTotalPaise,
          xml,
        });
      } else {
        const invoice = totals.get(sc.receiptOf!);
        if (!invoice) throw new Error(`receipt ${sc.key} needs ${sc.receiptOf} first`);
        const amount = Math.floor(invoice.totalPaise / 2);
        const xml = buildReceiptVoucherXml({
          company: opts.company,
          voucherType: "Receipt",
          voucherNumber: number,
          date: opts.date,
          partyLedger: party,
          cashBankLedger: VERIFY_LEDGERS.bank,
          amountPaise: amount,
          narration: `Tally verification kit: ${sc.title} (${convention})`,
          billWise: Boolean(sc.billWise),
          allocations: [{ invoiceNumber: invoice.number, amountPaise: amount }],
          signConvention: convention,
        });
        out.push({
          scenario: sc,
          convention,
          number,
          type: "Receipt",
          party,
          totalPaise: amount,
          xml,
        });
      }
    }
  }
  return out;
}

/** docs/tally-samples files, with a unique voucher number, the chosen company and date. */
export function prepareSample(
  xml: string,
  opts: { company: string; date: IsoDate; number: string },
): string {
  return xml
    .replace(
      /<SVCURRENTCOMPANY>[^<]*<\/SVCURRENTCOMPANY>/,
      `<SVCURRENTCOMPANY>${escape(opts.company)}</SVCURRENTCOMPANY>`,
    )
    .replace(/<DATE>\d{8}<\/DATE>/, `<DATE>${toTallyDate(opts.date)}</DATE>`)
    .replace(
      /<VOUCHERNUMBER>[^<]*<\/VOUCHERNUMBER>/,
      `<VOUCHERNUMBER>${escape(opts.number)}</VOUCHERNUMBER>`,
    );
}

function escape(v: string): string {
  return v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// ── Read-back exports ──────────────────────────────────────────────────────────

function reportExport(
  id: string,
  company: string,
  from: IsoDate,
  to: IsoDate,
  extra: XmlNode[] = [],
): string {
  return serializeXml(
    el("ENVELOPE", [
      el("HEADER", [
        el("VERSION", "1"),
        el("TALLYREQUEST", "Export"),
        el("TYPE", "Data"),
        el("ID", id),
      ]),
      el("BODY", [
        el("DESC", [
          el("STATICVARIABLES", [
            el("SVCURRENTCOMPANY", company),
            el("SVFROMDATE", toTallyDate(from)),
            el("SVTODATE", toTallyDate(to)),
            ...extra,
            el("SVEXPORTFORMAT", "$$SysName:XML"),
          ]),
        ]),
      ]),
    ]),
  );
}

/** Day Book for a date range: every voucher with its ledger entries. Read-only. */
export function dayBookExport(company: string, from: IsoDate, to: IsoDate): string {
  return reportExport("Day Book", company, from, to);
}

/** Trial Balance with ledgers exploded: explicit closing Dr / Cr columns. Read-only. */
export function trialBalanceExport(company: string, from: IsoDate, to: IsoDate): string {
  return reportExport("Trial Balance", company, from, to, [el("EXPLODEFLAG", "Yes")]);
}

export interface ReadEntry {
  ledger: string;
  /** Tally's own flag: "Yes" means the entry is a debit. */
  isDeemedPositive: boolean | null;
  amount: number;
  side: "Dr" | "Cr" | "?";
}
export interface ReadVoucher {
  number: string;
  type: string;
  party: string;
  entries: ReadEntry[];
}

function num(s: string | undefined): number {
  const n = Number((s ?? "").replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : 0;
}

function entry(e: XmlElement): ReadEntry | null {
  const ledger = childText(e, "LEDGERNAME");
  if (!ledger) return null;
  const flag = childText(e, "ISDEEMEDPOSITIVE");
  const isDeemedPositive = flag === "Yes" ? true : flag === "No" ? false : null;
  return {
    ledger,
    isDeemedPositive,
    amount: num(childText(e, "AMOUNT")),
    side: isDeemedPositive === null ? "?" : isDeemedPositive ? "Dr" : "Cr",
  };
}

/** Parse a Day Book export into vouchers with their ledger entries (incl. inventory allocations). */
export function parseDayBook(raw: string): ReadVoucher[] {
  const root = parseXml(raw);
  return findAll(root, "VOUCHER").map((v) => {
    const entries: ReadEntry[] = [];
    for (const c of v.children) {
      if (c.name === "LEDGERENTRIES.LIST" || c.name === "ALLLEDGERENTRIES.LIST") {
        const e = entry(c);
        if (e) entries.push(e);
      }
      if (c.name === "ALLINVENTORYENTRIES.LIST" || c.name === "INVENTORYENTRIES.LIST") {
        for (const a of findAll(c, "ACCOUNTINGALLOCATIONS.LIST")) {
          const e = entry(a);
          if (e) entries.push(e);
        }
      }
    }
    return {
      number: childText(v, "VOUCHERNUMBER") ?? "",
      type: childText(v, "VOUCHERTYPENAME") ?? v.attrs.VCHTYPE ?? "",
      party: childText(v, "PARTYLEDGERNAME") ?? "",
      entries,
    };
  });
}

export interface TrialRow {
  name: string;
  dr: number;
  cr: number;
}

/** Parse a Trial Balance export (DSPACCNAME followed by DSPACCINFO with Dr / Cr columns). */
export function parseTrialBalance(raw: string): TrialRow[] {
  const root = parseXml(raw);
  const rows: TrialRow[] = [];
  let pending: string | null = null;
  const walk = (e: XmlElement) => {
    for (const c of e.children) {
      if (c.name === "DSPACCNAME") pending = childText(c, "DSPDISPNAME") ?? null;
      else if (c.name === "DSPACCINFO" && pending !== null) {
        const dr = findAll(c, "DSPCLDRAMTA")[0]?.text;
        const cr = findAll(c, "DSPCLCRAMTA")[0]?.text;
        rows.push({ name: pending, dr: Math.abs(num(dr)), cr: Math.abs(num(cr)) });
        pending = null;
      } else walk(c);
    }
  };
  walk(root);
  return rows;
}

// ── Verdict ────────────────────────────────────────────────────────────────────

export interface ConventionResult {
  convention: SignConvention;
  /** From the Trial Balance's Dr/Cr columns (decisive when present). */
  trialBalance: "correct" | "inverted" | "missing";
  /** From the Day Book: is the party entry of the decisive voucher a debit? */
  dayBook: "correct" | "inverted" | "missing";
}

export type Verdict =
  | { kind: "one"; convention: SignConvention; message: string }
  | { kind: "both"; message: string }
  | { kind: "neither"; message: string }
  | { kind: "inconclusive"; message: string };

export function judge(
  planned: PlannedVoucher[],
  daybook: ReadVoucher[],
  trial: TrialRow[],
): { results: ConventionResult[]; verdict: Verdict } {
  const results = CONVENTIONS.map((convention): ConventionResult => {
    const party = VERIFY_LEDGERS.party[convention];
    const sales = VERIFY_LEDGERS.sales[convention];
    const tbParty = trial.find((r) => r.name === party);
    const tbSales = trial.find((r) => r.name === sales);
    const trialBalance =
      !tbParty || !tbSales
        ? "missing"
        : tbParty.dr > 0 && tbParty.cr === 0 && tbSales.cr > 0 && tbSales.dr === 0
          ? "correct"
          : "inverted";
    const decisive = planned.find((p) => p.convention === convention && p.scenario.key === "sign");
    const read = decisive && daybook.find((v) => v.number === decisive.number);
    const partyEntry = read?.entries.find((e) => e.ledger === party);
    const dayBook =
      !partyEntry || partyEntry.side === "?"
        ? "missing"
        : partyEntry.side === "Dr"
          ? "correct"
          : "inverted";
    return { convention, trialBalance, dayBook };
  });
  // The Trial Balance decides when Tally listed our ledgers; otherwise the Day Book flags.
  const ok = results.map((r) => (r.trialBalance !== "missing" ? r.trialBalance : r.dayBook));
  const correct = CONVENTIONS.filter((_, i) => ok[i] === "correct");
  let verdict: Verdict;
  if (ok.some((o) => o === "missing")) {
    verdict = {
      kind: "inconclusive",
      message:
        "Could not read back both conventions. Check Display → Day Book and Trial Balance by hand: the TV Party ledgers must show Dr, the TV Sales ledgers Cr.",
    };
  } else if (correct.length === 1) {
    const c = correct[0]!;
    verdict = {
      kind: "one",
      convention: c,
      message:
        c === "tally-export"
          ? `Convention "tally-export" is correct. It is the default since 2026-12-01 (ADR 0013); nothing to change.`
          : `Convention "legacy" is correct on this Tally, unlike the TallyPrime checked on 2026-12-01. Set Settings → Accounting → Amount sign convention to "legacy" and record the result in ADR 0013.`,
    };
  } else if (correct.length === 2) {
    verdict = {
      kind: "both",
      message:
        "Both conventions end up with the party on Dr and Sales on Cr (Tally normalised the signs on import). Either works; keep the default and record the result in ADR 0013.",
    };
  } else {
    verdict = {
      kind: "neither",
      message:
        "Neither convention reads back as party Dr / Sales Cr. Inspect the vouchers by hand before using the app with Tally.",
    };
  }
  return { results, verdict };
}

// ── Running against a Tally (HTTP) ─────────────────────────────────────────────

export type Post = (xml: string) => Promise<string>;

export function httpPost(url: string, timeoutMs = 15_000): Post {
  return async (xml) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "text/xml; charset=utf-8" },
      body: xml,
      signal: AbortSignal.timeout(timeoutMs),
    });
    return res.text();
  };
}

/** A company name that is plainly a test company. The kit refuses to post to anything else. */
export function looksLikeTestCompany(company: string): boolean {
  return /\b(test|verify|verification|demo|sandbox|trial)\b/i.test(company);
}

export interface RunOptions {
  company: string;
  date: IsoDate;
  prefix: string;
  post: Post;
  importMasters: boolean;
  samples: Array<{ file: string; xml: string }>;
  log: (line: string) => void;
}

export interface RunReport {
  masters?: ImportResult;
  posted: Array<{ label: string; number: string; result: ImportResult }>;
  daybook: ReadVoucher[];
  trial: TrialRow[];
  planned: PlannedVoucher[];
  results: ConventionResult[];
  verdict: Verdict;
}

export async function runVerification(o: RunOptions): Promise<RunReport> {
  const report: Partial<RunReport> & { posted: RunReport["posted"] } = { posted: [] };
  if (o.importMasters) {
    o.log("Importing masters (units, ledgers, stock items)…");
    report.masters = parseImportResponse(await o.post(buildMastersXml(o.company)));
    o.log(`  ${describe(report.masters)}`);
  }
  const planned = planVouchers({ company: o.company, date: o.date, prefix: o.prefix });
  for (const p of planned) {
    const result = parseImportResponse(await o.post(p.xml));
    report.posted.push({ label: `${p.convention}: ${p.scenario.title}`, number: p.number, result });
    o.log(`  ${p.number} ${p.convention.padEnd(12)} ${p.scenario.title}: ${describe(result)}`);
  }
  for (const [i, s] of o.samples.entries()) {
    const number = `${o.prefix}-S${String(i + 1).padStart(2, "0")}`;
    const result = parseImportResponse(
      await o.post(prepareSample(s.xml, { company: o.company, date: o.date, number })),
    );
    report.posted.push({ label: `sample ${s.file}`, number, result });
    o.log(`  ${number} sample ${s.file}: ${describe(result)}`);
  }
  o.log("Reading back the Day Book and Trial Balance…");
  const daybook = parseDayBook(await o.post(dayBookExport(o.company, o.date, o.date))).filter((v) =>
    v.number.startsWith(`${o.prefix}-`),
  );
  const trial = parseTrialBalance(await o.post(trialBalanceExport(o.company, o.date, o.date)));
  const { results, verdict } = judge(planned, daybook, trial);
  return { ...report, daybook, trial, planned, results, verdict } as RunReport;
}

function describe(r: ImportResult): string {
  if (r.status === "created") return "created";
  if (r.status === "rejected") return `REJECTED: ${r.lineErrors?.[0] ?? r.hint ?? "error"}`;
  return `unclear answer (created ${r.created}, errors ${r.errors}, exceptions ${r.exceptions})`;
}

const money = (n: number) => n.toFixed(2);

/** Markdown report for the owner to keep. */
export function renderReport(
  r: RunReport,
  meta: { url: string; company: string; date: IsoDate; at: string },
): string {
  const lines: string[] = [];
  lines.push(`# Tally verification report`, ``);
  lines.push(
    `- Tally: ${meta.url}`,
    `- Company: ${meta.company}`,
    `- Voucher date: ${meta.date}`,
    `- Run: ${meta.at}`,
    ``,
  );
  lines.push(`## Verdict`, ``, `**${r.verdict.message}**`, ``);
  lines.push(
    `| Convention | Trial Balance (Dr/Cr columns) | Day Book (party entry) |`,
    `|---|---|---|`,
  );
  for (const c of r.results) lines.push(`| ${c.convention} | ${c.trialBalance} | ${c.dayBook} |`);
  lines.push(``, `## Imports`, ``);
  if (r.masters) lines.push(`- Masters: ${describe(r.masters)}`);
  for (const p of r.posted) lines.push(`- ${p.number} · ${p.label}: ${describe(p.result)}`);
  lines.push(``, `## Vouchers as Tally reports them (Day Book)`, ``);
  for (const v of r.daybook) {
    lines.push(
      `### ${v.number} · ${v.type} · ${v.party}`,
      ``,
      `| Ledger | Side | Amount |`,
      `|---|---|---:|`,
    );
    for (const e of v.entries)
      lines.push(`| ${e.ledger} | ${e.side} | ${money(Math.abs(e.amount))} |`);
    lines.push(``);
  }
  const ours = r.trial.filter((t) => t.name.startsWith("TV "));
  lines.push(`## Closing balances (Trial Balance)`, ``);
  if (ours.length === 0)
    lines.push(`Tally did not list the TV ledgers. Check Display → Trial Balance by hand.`);
  else {
    lines.push(`| Ledger | Dr | Cr |`, `|---|---:|---:|`);
    for (const t of ours)
      lines.push(`| ${t.name} | ${t.dr ? money(t.dr) : ""} | ${t.cr ? money(t.cr) : ""} |`);
  }
  lines.push(
    ``,
    `Expected: TV Party ledgers on **Dr**, TV Sales ledgers on **Cr**, TV CGST/SGST/IGST on **Cr**.`,
  );
  return lines.join("\n") + "\n";
}

export interface ImportCheck {
  stockItems: TallyStockItem[] | null;
  debtors: TallyDebtor[] | null;
  rawStock: string;
  rawDebtors: string;
  rawGroups: string;
  /** One line per list: how many rows, and how many carry each field. */
  summary: string[];
}

/**
 * Read-only: run the two "Import from Tally" queries (V-1.15) and say how much of each
 * field came through. Safe on the real company; nothing is posted.
 */
export async function checkImport(o: { company: string; post: Post }): Promise<ImportCheck> {
  const rawStock = await o.post(stockImportQuery(o.company));
  const rawDebtors = await o.post(debtorImportQuery(o.company));
  const rawGroups = await o.post(stockGroupImportQuery(o.company));
  const groups = parseStockGroupImport(rawGroups);
  const ownItems = parseStockImport(rawStock);
  // Like the bridge: items "As per Company/Stock Group" take HSN and rate from their group.
  const stockItems = ownItems && groups ? inheritFromGroups(ownItems, groups) : ownItems;
  const debtors = parseDebtorImport(rawDebtors);
  const has = <T>(list: T[], pick: (t: T) => unknown) =>
    `${list.filter((t) => pick(t) !== undefined && pick(t) !== "").length}/${list.length}`;
  const summary = [
    stockItems
      ? `Stock items: ${stockItems.length} · unit ${has(stockItems, (s) => s.unit)} · HSN ${has(stockItems, (s) => s.hsn)} (${has(stockItems, (s) => s.hsnFrom)} from a stock group) · GST rate ${has(stockItems, (s) => s.gstRateBp)} (${has(stockItems, (s) => s.gstRateFrom)} from a stock group) · group ${has(stockItems, (s) => s.group)}`
      : "Stock items: Tally's answer was not a list (see stock-items.xml).",
    debtors
      ? `Sundry Debtors: ${debtors.length} · GSTIN ${has(debtors, (d) => d.gstin)} · state ${has(debtors, (d) => d.stateName)} · address ${has(debtors, (d) => d.address)} · mobile ${has(debtors, (d) => d.mobile)}`
      : "Sundry Debtors: Tally's answer was not a list (see debtors.xml).",
  ];
  if (!groups) summary.push("Stock groups: Tally's answer was not a list (see stock-groups.xml).");
  return { stockItems, debtors, rawStock, rawDebtors, rawGroups, summary };
}

/** Read-only: print how Tally recorded existing vouchers (e.g. the legacy app's three from 2026-03-29). */
export async function inspectVouchers(o: {
  company: string;
  from: IsoDate;
  to: IsoDate;
  numbers: string[];
  post: Post;
}): Promise<ReadVoucher[]> {
  const all = parseDayBook(await o.post(dayBookExport(o.company, o.from, o.to)));
  return o.numbers.length ? all.filter((v) => o.numbers.includes(v.number)) : all;
}
