/**
 * The bridge's log file (V-2.5): BRIDGE_LOG_FILE=logs\bridge.log keeps a few MB of recent
 * history on the Tally PC. When the file passes `maxBytes` it becomes bridge.log.1 (older
 * ones shift to .2, .3 …) and only `keep` old files stay, so it never fills the disk.
 */
import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";

export interface FileLogOptions {
  maxBytes?: number;
  keep?: number;
}

export function rotate(file: string, keep: number): void {
  rmSync(`${file}.${keep}`, { force: true });
  for (let i = keep - 1; i >= 1; i--) {
    if (existsSync(`${file}.${i}`)) renameSync(`${file}.${i}`, `${file}.${i + 1}`);
  }
  if (existsSync(file)) renameSync(file, `${file}.1`);
}

/** A line writer that appends to `file` and rotates it. Never throws: logging must not stop the bridge. */
export function fileLogger(file: string, o: FileLogOptions = {}): (line: string) => void {
  const maxBytes = o.maxBytes ?? 5 * 1024 * 1024;
  const keep = Math.max(1, o.keep ?? 3);
  mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  return (line: string) => {
    try {
      if (existsSync(file) && statSync(file).size >= maxBytes) rotate(file, keep);
      appendFileSync(file, line.endsWith("\n") ? line : `${line}\n`);
    } catch {
      // A locked or full disk must not crash the bridge; the console still has the line.
    }
  };
}
