/**
 * `npm run dev` — API with `node --watch` plus the Vite dev server (which proxies /api).
 * Reads the repo-root .env (see .env.example). Set PUBLIC_BASE_URL=http://localhost:5173.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { REPO_ROOT } from "@tally/api";

const children: ChildProcess[] = [];

function run(name: string, command: string, args: string[], cwd: string): void {
  const child = spawn(command, args, {
    cwd,
    stdio: ["ignore", "pipe", "pipe"],
    shell: process.platform === "win32",
    env: process.env,
  });
  const prefix = `[${name}] `;
  const forward = (chunk: Buffer, out: NodeJS.WriteStream) => {
    for (const line of chunk.toString().split(/\r?\n/)) if (line) out.write(prefix + line + "\n");
  };
  child.stdout?.on("data", (c: Buffer) => forward(c, process.stdout));
  child.stderr?.on("data", (c: Buffer) => forward(c, process.stderr));
  child.on("exit", (code) => {
    console.log(`${prefix}exited with ${code}`);
    shutdown();
  });
  children.push(child);
}

function shutdown(): void {
  for (const c of children) if (!c.killed) c.kill();
  process.exit(0);
}

run("api", "node", ["--watch", "apps/api/src/main.ts"], REPO_ROOT);
run("web", "npm", ["run", "dev", "-w", "@tally/web"], REPO_ROOT);
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
