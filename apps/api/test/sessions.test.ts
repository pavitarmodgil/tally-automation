import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { deviceLabel, maskIp } from "../src/services/devices.ts";
import { updateUser } from "../src/services/users.ts";
import {
  Client,
  PASSWORD,
  SYSTEM,
  seed,
  startTestServer,
  type Seed,
  type TestServer,
} from "./helpers.ts";

const WINDOWS_CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const ANDROID_CHROME =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
const OWNER_PHONE = "+919000000077";

/** A browser: its own cookie jar (device cookie included) and User-Agent. */
class Browser extends Client {
  constructor(url: string, ua: string) {
    super(url);
    this.extraHeaders["user-agent"] = ua;
  }
}

describe("staff sessions and new-device alerts (V-2.6)", () => {
  let t: TestServer;
  let s: Seed;
  before(async () => {
    t = await startTestServer();
    s = await seed(t.ctx);
    await updateUser(t.ctx, SYSTEM, s.users.owner._id, { phone: "90000 00077" });
  });
  after(() => t.close());

  const login = async (b: Browser, username = "staff") => {
    const r = await b.post("/api/admin/login", { username, password: PASSWORD });
    assert.equal(r.status, 200, r.text);
    await t.ctx.events.idle();
    return b;
  };
  const alerts = () => t.ctx.col.notifications.find({ event: "staff_new_device" }).toArray();

  it("labels sessions by device, lists them with 'this device', and revokes one or all others", async () => {
    const pc = await login(new Browser(t.url, WINDOWS_CHROME));
    const phone = await login(new Browser(t.url, ANDROID_CHROME));
    const list = (await pc.get("/api/admin/sessions")).body.sessions as Array<{
      id: string;
      device: string;
      current: boolean;
      ip: string | null;
    }>;
    assert.deepEqual(list.map((x) => [x.device, x.current]).sort(), [
      ["Chrome on Android", false],
      ["Chrome on Windows", true],
    ]);
    assert.match(list[0]!.ip ?? "", /^127\.0\.0\.x$|::x$/);
    assert.match(list[0]!.id, /^[0-9a-f]{16}$/);

    const mine = list.find((x) => x.current)!;
    const refused = await pc.post(`/api/admin/sessions/${mine.id}/revoke`);
    assert.equal(refused.status, 409, "use Sign out for this browser");
    const other = list.find((x) => !x.current)!;
    assert.equal((await pc.post(`/api/admin/sessions/${other.id}/revoke`)).status, 200);
    assert.equal((await phone.get("/api/admin/sessions")).status, 401, "the phone is signed out");
    assert.equal((await pc.post(`/api/admin/sessions/${other.id}/revoke`)).status, 404);
    assert.equal((await pc.post("/api/admin/sessions/zz/revoke")).status, 404);

    await login(phone);
    await login(new Browser(t.url, ANDROID_CHROME));
    const r = await pc.post("/api/admin/sessions/revoke-others");
    assert.equal(r.body.revoked, 2);
    assert.deepEqual(
      r.body.sessions.map((x: { current: boolean }) => x.current),
      [true],
    );
    assert.equal((await pc.get("/api/admin/sessions")).status, 200, "this browser stays signed in");
  });

  it("tells the owners about a new device, once, but not on an account's first sign-in", async () => {
    const before = (await alerts()).length;
    // "manager" has never signed in: the first device is just remembered.
    const first = await login(new Browser(t.url, WINDOWS_CHROME), "manager");
    assert.equal((await alerts()).length, before);
    await login(first, "manager"); // same browser again: known
    assert.equal((await alerts()).length, before);

    await login(new Browser(t.url, ANDROID_CHROME), "manager");
    const sent = await alerts();
    assert.equal(sent.length, before + 1);
    assert.equal(sent.at(-1)?.to, OWNER_PHONE, "the owner's phone, normalised");
    assert.match(
      sent.at(-1)?.summary ?? "",
      /^New sign-in: Test manager \(manager\) on Chrome on Android, /,
    );
    const audit = await t.ctx.col.auditLog.findOne({ action: "auth.new_device" });
    assert.equal(audit?.meta?.device, "Chrome on Android");
    const user = await t.ctx.col.users.findOne({ username: "manager" });
    assert.equal(user?.knownDevices?.length, 2);
  });

  it("the owner sees a user's sessions and signs them out everywhere; others cannot", async () => {
    const owner = await login(new Browser(t.url, WINDOWS_CHROME), "owner");
    const neha = await login(new Browser(t.url, ANDROID_CHROME), "staff");
    const theirs = await owner.get(`/api/admin/users/${s.users.staff._id}/sessions`);
    assert.ok(theirs.body.sessions.length >= 1);
    const out = await owner.post(`/api/admin/users/${s.users.staff._id}/sign-out`);
    assert.ok(out.body.revoked >= 1);
    assert.equal((await neha.get("/api/admin/sessions")).status, 401);
    const manager = await login(new Browser(t.url, WINDOWS_CHROME), "manager");
    assert.equal(
      (await manager.post(`/api/admin/users/${s.users.staff._id}/sign-out`)).status,
      403,
    );
  });

  it("device labels and masked addresses", () => {
    assert.equal(deviceLabel(WINDOWS_CHROME), "Chrome on Windows");
    assert.equal(deviceLabel(ANDROID_CHROME), "Chrome on Android");
    assert.equal(
      deviceLabel(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
      ),
      "Safari on iPhone",
    );
    assert.equal(deviceLabel(`${WINDOWS_CHROME} Edg/131.0`), "Edge on Windows");
    assert.equal(
      deviceLabel(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 14.5; rv:132.0) Gecko/20100101 Firefox/132.0",
      ),
      "Firefox on Mac",
    );
    assert.equal(deviceLabel("curl/8.4"), "Unknown browser");
    assert.equal(deviceLabel(undefined), "Unknown browser");
    assert.equal(maskIp("203.0.113.45"), "203.0.113.x");
    assert.equal(maskIp("::ffff:10.0.0.7"), "10.0.0.x");
    assert.equal(maskIp("2001:db8:85a3:0:0:8a2e:370:7334"), "2001:db8:85a3::x");
    assert.equal(maskIp(undefined), undefined);
  });
});
