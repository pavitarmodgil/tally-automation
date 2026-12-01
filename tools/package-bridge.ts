/**
 * `npm run package:bridge` — builds `dist/tally-bridge/`, a self-contained folder to copy
 * onto the Tally PC. Plain JavaScript (types stripped with Node's own
 * `module.stripTypeScriptTypes`), no node_modules, no third-party code: it needs only
 * Node.js (tested with 24). Install steps: docs/ACCOUNTING_INTEGRATION.md.
 */
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Source folders and where they land inside the package. */
const PARTS = [
  { from: "apps/bridge/src", to: "bridge" },
  { from: "packages/tally/src", to: "tally" },
  { from: "packages/core/src", to: "core" },
] as const;
const ALIASES: Record<string, string> = { "@tally/tally": "tally", "@tally/core": "core" };

export function packageBridge(outDir = path.join(ROOT, "dist/tally-bridge")): string[] {
  rmSync(outDir, { recursive: true, force: true });
  const written: string[] = [];
  for (const part of PARTS) {
    const src = path.join(ROOT, part.from);
    const dest = path.join(outDir, part.to);
    mkdirSync(dest, { recursive: true });
    for (const file of readdirSync(src).filter((f) => f.endsWith(".ts"))) {
      const code = stripTypeScriptTypes(readFileSync(path.join(src, file), "utf8"), {
        mode: "strip",
      });
      const js = code
        // "./agent.ts" → "./agent.js"
        .replace(/(from\s+|import\s*\(\s*)(["'])(\.{1,2}\/[^"']+)\.ts\2/g, "$1$2$3.js$2")
        // "@tally/core" → "../core/index.js"
        .replace(
          /(from\s+)(["'])(@tally\/[a-z-]+)\2/g,
          (m, kw: string, q: string, spec: string) => {
            const target = ALIASES[spec];
            if (!target) throw new Error(`${part.from}/${file}: unexpected import ${spec}`);
            return `${kw}${q}../${target}/index.js${q}`;
          },
        );
      const out = path.join(dest, file.replace(/\.ts$/, ".js"));
      writeFileSync(out, js);
      written.push(path.relative(outDir, out));
    }
  }
  const pkg = JSON.parse(readFileSync(path.join(ROOT, "apps/bridge/package.json"), "utf8")) as {
    version: string;
  };
  writeFileSync(
    path.join(outDir, "package.json"),
    JSON.stringify(
      {
        name: "tally-bridge",
        version: pkg.version,
        private: true,
        type: "module",
        description: "Tally Bridge: posts vouchers from the hosted app into TallyPrime on this PC.",
        engines: { node: ">=22.13" },
        scripts: { start: "node bridge/main.js" },
      },
      null,
      2,
    ) + "\n",
  );
  cpSync(path.join(ROOT, "apps/bridge/.env.example"), path.join(outDir, ".env.example"));
  cpSync(path.join(ROOT, "apps/bridge/scripts"), path.join(outDir, "scripts"), { recursive: true });
  writeFileSync(
    path.join(outDir, "start-bridge.cmd"),
    '@echo off\r\nREM Runs the Tally Bridge from this folder. Settings are read from .env here.\r\ncd /d "%~dp0"\r\nnode bridge\\main.js\r\n',
  );
  writeFileSync(
    path.join(outDir, "README.txt"),
    [
      "Tally Bridge",
      "",
      "1. Install Node.js 24 LTS from https://nodejs.org on this PC (tested with 24; 22+ should work).",
      "2. Copy .env.example to .env and fill in BRIDGE_API_URL and BRIDGE_KEY",
      "   (web app: Settings -> Tally bridge key -> Create new bridge key).",
      "3. In TallyPrime, enable the HTTP server on port 9000 (F1 Help -> Settings -> Connectivity).",
      "4. Check everything: open a command prompt here and run   node bridge\\main.js --check",
      "   It tests the app address, the key, Tally and the company, and says what to fix.",
      "5. Double-click start-bridge.cmd to try it. It prints one line per voucher.",
      "6. To start it with Windows, in PowerShell opened with 'Run as administrator':",
      "     powershell -ExecutionPolicy Bypass -File scripts\\install-service.ps1 -Nssm C:\\path\\nssm.exe",
      "   or, without NSSM:",
      "     powershell -ExecutionPolicy Bypass -File scripts\\install-task.ps1",
      "   (scripts\\uninstall-service.ps1 / uninstall-task.ps1 remove it again).",
      "",
    ].join("\r\n"),
  );
  return written;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = packageBridge();
  console.log(
    `Wrote dist/tally-bridge/ (${files.length} modules). Copy that folder to the Tally PC.`,
  );
}
