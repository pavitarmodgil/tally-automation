/**
 * Tally verification kit, against scripted stand-ins (never a real Tally).
 * The stand-in follows Tally's documented semantics: ISDEEMEDPOSITIVE=Yes is a debit,
 * and the Trial Balance shows debits in the Dr column.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { startFakeTally } from "@tally/fake-tally";
import { childText, findAll, parseXml, type XmlElement } from "@tally/tally";
import {
  MASTERS,
  VERIFY_LEDGERS,
  buildMastersXml,
  checkImport,
  judge,
  looksLikeTestCompany,
  parseDayBook,
  parseTrialBalance,
  planVouchers,
  prepareSample,
  renderReport,
  runVerification,
  type Post,
} from "../tally-verify/kit.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DATE = "2026-03-31";
const COMPANY = "Demo Frozen Foods Verify";

interface Stored {
  number: string;
  type: string;
  party: string;
  entries: Array<{ ledger: string; dr: boolean; amount: number }>;
}

/** A scripted Tally: stores vouchers as given ("as-given") or with sale signs normalised. */
function standIn(
  mode: "as-given" | "normalise",
  opts: { listLedgersInTrialBalance?: boolean } = {},
) {
  const stored: Stored[] = [];
  const post: Post = async (xml) => {
    if (xml.includes("<TALLYREQUEST>Import Data</TALLYREQUEST>")) {
      const root = parseXml(xml);
      const vouchers = findAll(root, "VOUCHER");
      if (vouchers.length === 0) {
        const n = findAll(root, "TALLYMESSAGE").length;
        return `<RESPONSE><CREATED>${n}</CREATED><ALTERED>0</ALTERED><ERRORS>0</ERRORS></RESPONSE>`;
      }
      for (const v of vouchers) {
        const entries: Stored["entries"] = [];
        const take = (e: XmlElement) => {
          const ledger = childText(e, "LEDGERNAME");
          if (!ledger) return;
          entries.push({
            ledger,
            dr: childText(e, "ISDEEMEDPOSITIVE") === "Yes",
            amount: Math.abs(Number(childText(e, "AMOUNT"))),
          });
        };
        for (const c of v.children) {
          if (c.name === "LEDGERENTRIES.LIST") take(c);
          if (c.name === "ALLINVENTORYENTRIES.LIST")
            findAll(c, "ACCOUNTINGALLOCATIONS.LIST").forEach(take);
        }
        const party = childText(v, "PARTYLEDGERNAME") ?? "";
        const type = childText(v, "VOUCHERTYPENAME") ?? "";
        if (mode === "normalise") {
          for (const e of entries)
            e.dr = type === "Sales" ? e.ledger === party : e.ledger !== party;
        }
        stored.push({ number: childText(v, "VOUCHERNUMBER") ?? "", type, party, entries });
      }
      return `<RESPONSE><CREATED>1</CREATED><ALTERED>0</ALTERED><ERRORS>0</ERRORS><LASTVCHID>${stored.length}</LASTVCHID></RESPONSE>`;
    }
    if (xml.includes("<ID>Day Book</ID>")) {
      const vouchers = stored
        .map(
          (v) =>
            `<TALLYMESSAGE><VOUCHER VCHTYPE="${v.type}"><VOUCHERNUMBER>${v.number}</VOUCHERNUMBER><VOUCHERTYPENAME>${v.type}</VOUCHERTYPENAME><PARTYLEDGERNAME>${v.party}</PARTYLEDGERNAME>` +
            v.entries
              .map(
                (e) =>
                  `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${e.ledger.replace(/&/g, "&amp;")}</LEDGERNAME><ISDEEMEDPOSITIVE>${e.dr ? "Yes" : "No"}</ISDEEMEDPOSITIVE><AMOUNT>${e.dr ? -e.amount : e.amount}</AMOUNT></ALLLEDGERENTRIES.LIST>`,
              )
              .join("") +
            `</VOUCHER></TALLYMESSAGE>`,
        )
        .join("");
      return `<ENVELOPE><BODY><DATA>${vouchers}</DATA></BODY></ENVELOPE>`;
    }
    if (xml.includes("<ID>Trial Balance</ID>")) {
      if (opts.listLedgersInTrialBalance === false) return "<ENVELOPE></ENVELOPE>";
      const net = new Map<string, number>();
      for (const v of stored)
        for (const e of v.entries)
          net.set(e.ledger, (net.get(e.ledger) ?? 0) + (e.dr ? e.amount : -e.amount));
      const rows = [...net]
        .map(
          ([name, n]) =>
            `<DSPACCNAME><DSPDISPNAME>${name.replace(/&/g, "&amp;")}</DSPDISPNAME></DSPACCNAME><DSPACCINFO><DSPCLDRAMT><DSPCLDRAMTA>${n > 0 ? (-n).toFixed(2) : ""}</DSPCLDRAMTA></DSPCLDRAMT><DSPCLCRAMT><DSPCLCRAMTA>${n < 0 ? (-n).toFixed(2) : ""}</DSPCLCRAMTA></DSPCLCRAMT></DSPACCINFO>`,
        )
        .join("");
      return `<ENVELOPE>${rows}</ENVELOPE>`;
    }
    return "<ENVELOPE/>";
  };
  return { post, stored };
}

const run = (post: Post, extra: Partial<Parameters<typeof runVerification>[0]> = {}) =>
  runVerification({
    company: COMPANY,
    date: DATE,
    prefix: "TVTEST",
    post,
    importMasters: true,
    samples: [],
    log: () => {},
    ...extra,
  });

/** Run a node script without blocking this process (an in-process fake Tally must answer). */
function runNode(
  args: string[],
): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { stdio: "pipe" });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (b: Buffer) => (stdout += b.toString()));
    child.stderr.on("data", (b: Buffer) => (stderr += b.toString()));
    child.on("exit", (status) => resolve({ status, stdout, stderr }));
  });
}

describe("Tally verification kit", () => {
  it("ships masters.xml generated from the code", () => {
    const committed = readFileSync(
      path.join(ROOT, "tools/tally-verify/masters.xml"),
      "utf8",
    ).replace(/\r\n/g, "\n");
    assert.equal(committed, buildMastersXml(COMPANY) + "\n");
    const xml = buildMastersXml(COMPANY);
    assert.ok(
      xml.indexOf("<UNIT") < xml.indexOf("<LEDGER") &&
        xml.indexOf("<LEDGER") < xml.indexOf("<STOCKITEM"),
    );
    assert.match(
      xml,
      /R&amp;S Bakers &apos;Main&apos; &quot;Shop&quot;|R&amp;S Bakers 'Main' "Shop"/,
    );
  });

  it("plans the same scenarios in both conventions, and fake Tally accepts them all", async () => {
    const planned = planVouchers({ company: COMPANY, date: DATE, prefix: "TVA" });
    assert.equal(planned.length, 12);
    assert.equal(new Set(planned.map((p) => p.number)).size, 12, "unique numbers");
    const tally = await startFakeTally({
      masters: {
        company: COMPANY,
        ledgers: [...MASTERS.ledgers.map((l) => l.name), "Cash"],
        stockItems: MASTERS.stockItems.map((s) => ({ name: s.name, baseUnits: s.unit })),
        units: MASTERS.units.map((u) => u.name),
        voucherTypes: ["Sales", "Receipt"],
      },
    });
    try {
      for (const p of planned) {
        const res = await fetch(tally.url, { method: "POST", body: p.xml }).then((r) => r.text());
        assert.match(
          res,
          /<CREATED>1<\/CREATED>/,
          `${p.number} ${p.scenario.key} ${p.convention}: ${res}`,
        );
      }
      assert.equal(
        tally.vouchers.length,
        12,
        "debit = credit in every voucher (fake Tally checks)",
      );
    } finally {
      await tally.close();
    }
  });

  it("if Tally stores signs as given, only tally-export puts the party on Dr", async () => {
    const r = await run(standIn("as-given").post);
    assert.equal(r.verdict.kind, "one");
    assert.equal(r.verdict.kind === "one" && r.verdict.convention, "tally-export");
    assert.deepEqual(
      r.results.map((x) => [x.convention, x.trialBalance, x.dayBook]),
      [
        ["legacy", "inverted", "inverted"],
        ["tally-export", "correct", "correct"],
      ],
    );
    assert.equal(r.masters?.status, "created");
    assert.equal(r.posted.length, 12);
    assert.ok(r.posted.every((p) => p.result.status === "created"));
  });

  it("if Tally normalises signs on import, both conventions are correct", async () => {
    const r = await run(standIn("normalise").post);
    assert.equal(r.verdict.kind, "both");
  });

  it("falls back to the Day Book when the Trial Balance doesn't list the ledgers", async () => {
    const r = await run(standIn("as-given", { listLedgersInTrialBalance: false }).post);
    assert.deepEqual(
      r.results.map((x) => x.trialBalance),
      ["missing", "missing"],
    );
    assert.equal(r.verdict.kind === "one" && r.verdict.convention, "tally-export");
  });

  it("says so when nothing can be read back", () => {
    const planned = planVouchers({ company: COMPANY, date: DATE, prefix: "TVB" });
    assert.equal(judge(planned, [], []).verdict.kind, "inconclusive");
  });

  it("parses Day Book entries (incl. inventory allocations) and Trial Balance columns", () => {
    const vouchers = parseDayBook(`<ENVELOPE><BODY><DATA><TALLYMESSAGE>
      <VOUCHER VCHTYPE="Sales"><VOUCHERNUMBER>TA-3915C3</VOUCHERNUMBER><PARTYLEDGERNAME>Customer A</PARTYLEDGERNAME>
        <ALLINVENTORYENTRIES.LIST><STOCKITEMNAME>Kulfi</STOCKITEMNAME>
          <ACCOUNTINGALLOCATIONS.LIST><LEDGERNAME>Sales</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>1,000.00</AMOUNT></ACCOUNTINGALLOCATIONS.LIST>
        </ALLINVENTORYENTRIES.LIST>
        <LEDGERENTRIES.LIST><LEDGERNAME>Customer A</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-1050.00</AMOUNT></LEDGERENTRIES.LIST>
      </VOUCHER></TALLYMESSAGE></DATA></BODY></ENVELOPE>`);
    assert.equal(vouchers.length, 1);
    assert.equal(vouchers[0]!.type, "Sales", "falls back to the VCHTYPE attribute");
    assert.deepEqual(
      vouchers[0]!.entries.map((e) => [e.ledger, e.side, e.amount]),
      [
        ["Sales", "Cr", 1000],
        ["Customer A", "Dr", -1050],
      ],
    );
    const rows = parseTrialBalance(
      `<ENVELOPE><DSPACCNAME><DSPDISPNAME>Customer A</DSPDISPNAME></DSPACCNAME><DSPACCINFO><DSPCLDRAMT><DSPCLDRAMTA>-1050.00</DSPCLDRAMTA></DSPCLDRAMT><DSPCLCRAMT><DSPCLCRAMTA></DSPCLCRAMTA></DSPCLCRAMT></DSPACCINFO></ENVELOPE>`,
    );
    assert.deepEqual(rows, [{ name: "Customer A", dr: 1050, cr: 0 }]);
  });

  it("prepares docs/tally-samples files with a unique number, the company and the date", () => {
    const dir = path.join(ROOT, "docs/tally-samples");
    const files = readdirSync(dir).filter((f) => /^(sales|receipt)-.*\.xml$/.test(f));
    assert.ok(files.length >= 14);
    const xml = prepareSample(readFileSync(path.join(dir, "sales-single-line.xml"), "utf8"), {
      company: "Verify & Co Test",
      date: "2026-04-01",
      number: "TVX-S01",
    });
    assert.match(xml, /<SVCURRENTCOMPANY>Verify &amp; Co Test<\/SVCURRENTCOMPANY>/);
    assert.match(xml, /<DATE>20260401<\/DATE>/);
    assert.match(xml, /<VOUCHERNUMBER>TVX-S01<\/VOUCHERNUMBER>/);
  });

  it("writes a report the owner can keep", async () => {
    const r = await run(standIn("as-given").post);
    const md = renderReport(r, {
      url: "http://tally:9000",
      company: COMPANY,
      date: DATE,
      at: "2026-11-23T10:00:00Z",
    });
    assert.match(md, /Convention "tally-export" is correct/);
    assert.match(
      md,
      new RegExp(`\\| ${VERIFY_LEDGERS.party["tally-export"]} \\| \\d+\\.\\d{2} \\|  \\|`),
    );
  });

  it("refuses to post to a company that doesn't look like a test company", () => {
    assert.equal(looksLikeTestCompany("Demo Frozen Foods Verify"), true);
    assert.equal(looksLikeTestCompany("Sharma Distributors Test"), true);
    assert.equal(looksLikeTestCompany("Sharma Distributors"), false);
    const cli = spawnSync(
      process.execPath,
      [
        path.join(ROOT, "tools/tally-verify/verify.ts"),
        "--url",
        "http://127.0.0.1:9",
        "--company",
        "Sharma Distributors",
      ],
      { encoding: "utf8" },
    );
    assert.equal(cli.status, 2);
    assert.match(cli.stderr, /Refusing to post to "Sharma Distributors"/);
  });

  it("import check (read-only): counts the fields Import from Tally reads, and saves the answers", async () => {
    const tally = await startFakeTally({
      masters: {
        company: "Sharma Distributors",
        ledgers: ["Sales", "Sunrise Bakery"],
        stockItems: [
          {
            name: "Kulfi_Punjabi_60ml",
            baseUnits: "pcs",
            group: "Kulfi",
            hsn: "2105",
            gstRateBp: 500,
          },
          // No HSN or rate of its own: Tally takes them from the parent of its group.
          { name: "Loose_Ice", baseUnits: "pcs", group: "Ice" },
        ],
        units: ["pcs"],
        voucherTypes: ["Sales"],
        debtors: [{ name: "Sunrise Bakery", gstin: "27AAPFU0939F1ZV", state: "Maharashtra" }],
        stockGroups: [
          { name: "Ice", parent: "Frozen" },
          { name: "Frozen", hsn: "2201", gstRateBp: 1800 },
        ],
      },
    });
    const dir = mkdtempSync(path.join(tmpdir(), "tally-import-check-"));
    try {
      // Allowed on a real-looking company name: nothing is posted.
      // Async: the fake Tally runs in this process and must keep answering.
      const cli = await runNode([
        path.join(ROOT, "tools/tally-verify/verify.ts"),
        "--import-check",
        "--url",
        tally.url,
        "--company",
        "Sharma Distributors",
        "--report",
        dir,
      ]);
      assert.equal(cli.status, 0, cli.stderr);
      assert.match(
        cli.stdout,
        /Stock items: 2 · unit 2\/2 · HSN 2\/2 \(1\/2 from a stock group\) · GST rate 2\/2 \(1\/2 from a stock group\) · group 2\/2/,
      );
      assert.match(
        cli.stdout,
        /Sundry Debtors: 1 · GSTIN 1\/1 · state 1\/1 · address 0\/1 · mobile 0\/1/,
      );
      for (const f of ["stock-items.xml", "debtors.xml", "stock-groups.xml", "parsed.json"])
        assert.ok(existsSync(path.join(dir, f)), f);
      assert.equal(tally.vouchers.length, 0, "nothing posted");
      assert.ok(tally.requests.every((r) => r.includes("<TALLYREQUEST>Export</TALLYREQUEST>")));
    } finally {
      rmSync(dir, { recursive: true, force: true });
      await tally.close();
    }
    const broken = await checkImport({
      company: "X",
      post: async () => "<RESPONSE>nope</RESPONSE>",
    });
    assert.deepEqual(broken.summary, [
      "Stock items: Tally's answer was not a list (see stock-items.xml).",
      "Sundry Debtors: Tally's answer was not a list (see debtors.xml).",
      "Stock groups: Tally's answer was not a list (see stock-groups.xml).",
    ]);
  });
});
