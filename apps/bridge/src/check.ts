/**
 * `node bridge/main.js --check` (V-2.5): one pass over everything the bridge needs, in plain
 * words, before installing it as a service. Exit code 0 when all is well.
 *   1. the hosted app answers (GET /health);
 *   2. the bridge key is accepted (one heartbeat; it counts as the bridge calling in);
 *   3. Tally's HTTP server answers;
 *   4. the company named in the app's Settings is open in Tally.
 */
import { mastersQuery, parseMastersResponse } from "@tally/tally";
import { AGENT_VERSION, isTallyReachable, postToTally } from "./agent.ts";
import { BridgeHttpError, HttpBridgeApi } from "./http-api.ts";

export interface CheckLine {
  ok: boolean;
  text: string;
}

export interface CheckOptions {
  apiUrl: string;
  key: string;
  tallyUrl: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export async function runCheck(o: CheckOptions): Promise<{ ok: boolean; lines: CheckLine[] }> {
  const lines: CheckLine[] = [];
  const say = (ok: boolean, text: string) => lines.push({ ok, text });
  const fetchImpl = o.fetchImpl ?? fetch;
  const timeoutMs = o.timeoutMs ?? 10_000;

  let apiUp = false;
  try {
    const res = await fetchImpl(new URL("/health", o.apiUrl), {
      signal: AbortSignal.timeout(timeoutMs),
    });
    apiUp = res.ok;
    say(
      res.ok,
      res.ok ? `App answers at ${o.apiUrl}` : `App at ${o.apiUrl} answered HTTP ${res.status}`,
    );
  } catch (err) {
    say(
      false,
      `Cannot reach the app at ${o.apiUrl} (${(err as Error).message}). Check the address and this PC's internet.`,
    );
  }

  const tallyUp = await isTallyReachable(o.tallyUrl, Math.min(timeoutMs, 5_000), fetchImpl);
  let company: string | undefined;
  if (apiUp) {
    try {
      const hb = await new HttpBridgeApi(o.apiUrl, o.key, { fetchImpl, timeoutMs }).heartbeat({
        agentVersion: AGENT_VERSION,
        tallyReachable: tallyUp,
      });
      company = hb.company;
      say(true, `Bridge key accepted (company in the app: "${hb.company}")`);
    } catch (err) {
      const status = err instanceof BridgeHttpError ? err.status : 0;
      say(
        false,
        status === 401
          ? "The app rejected the bridge key. Create a new one in Settings and put it in .env as BRIDGE_KEY."
          : `The app did not accept the heartbeat (${(err as Error).message}).`,
      );
    }
  }

  say(
    tallyUp,
    tallyUp
      ? `Tally answers at ${o.tallyUrl}`
      : `Tally does not answer at ${o.tallyUrl}. Open TallyPrime and turn on its HTTP server (port 9000).`,
  );
  if (tallyUp && company) {
    const r = await postToTally(o.tallyUrl, mastersQuery(company, "Unit"), timeoutMs, fetchImpl);
    // A company that isn't open answers with a LINEERROR instead of a list.
    const units =
      r.kind === "response" && !/<LINEERROR>/i.test(r.body)
        ? parseMastersResponse(r.body, "UNIT")
        : null;
    say(
      Boolean(units),
      units
        ? `Company "${company}" is open in Tally (${units.names.length} units)`
        : `Tally did not list company "${company}". Open that company in Tally, or fix the name in Settings → Accounting.`,
    );
  }
  return { ok: lines.every((l) => l.ok), lines };
}
