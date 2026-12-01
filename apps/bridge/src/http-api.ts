/**
 * The bridge's HTTPS client for /api/bridge/*. Authenticated with the bridge API key
 * (generated and rotated in Settings → Accounting; stored hashed on the server).
 */
import type {
  BridgeApi,
  ClaimedJob,
  HeartbeatReply,
  ImportReport,
  JobReport,
  MastersReport,
} from "./agent.ts";

export class BridgeHttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "BridgeHttpError";
    this.status = status;
  }
}

export class HttpBridgeApi implements BridgeApi {
  readonly #base: string;
  readonly #key: string;
  readonly #fetch: typeof fetch;
  readonly #timeoutMs: number;

  constructor(
    baseUrl: string,
    key: string,
    options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
  ) {
    this.#base = baseUrl.replace(/\/$/, "");
    this.#key = key;
    this.#fetch = options.fetchImpl ?? fetch;
    this.#timeoutMs = options.timeoutMs ?? 20_000;
  }

  async #post<T>(path: string, body: unknown): Promise<T> {
    const res = await this.#fetch(`${this.#base}/api/bridge/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.#key}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.#timeoutMs),
    });
    const text = await res.text();
    if (!res.ok) {
      let message = `HTTP ${res.status}`;
      try {
        message = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? message;
      } catch {
        // keep the status text
      }
      throw new BridgeHttpError(res.status, message);
    }
    return (text ? JSON.parse(text) : {}) as T;
  }

  heartbeat(input: { agentVersion: string; tallyReachable: boolean }): Promise<HeartbeatReply> {
    return this.#post("heartbeat", input);
  }

  async claim(max: number): Promise<ClaimedJob[]> {
    return (await this.#post<{ jobs: ClaimedJob[] }>("claim", { max })).jobs;
  }

  async report(report: JobReport): Promise<void> {
    await this.#post("report", report);
  }

  async masters(report: MastersReport): Promise<void> {
    await this.#post("masters", report);
  }

  async importSnapshot(report: ImportReport): Promise<void> {
    await this.#post("import", report);
  }
}
