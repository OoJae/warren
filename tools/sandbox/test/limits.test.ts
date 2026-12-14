import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Faucet, type FaucetOptions, PER_48 } from "../faucet.ts";
import { Buckets, clientKey, clientOf, prefix48 } from "../ratelimit.ts";
import { nextReset } from "../sandbox.ts";
import { misreadSuccess } from "../node.ts";
import { ALICE, BOB } from "./txs.ts";

const CAROL = "g1zpeqj2zvw2hhwexueqv96hyxa3ktj52k2rmadu";
const DAVE = "g1xdzm86c36dfg82n0jpvxkgh7yt57egvusnafmr";

describe("token buckets", () => {
  it("allow a burst, then the rate", () => {
    let t = 0;
    const b = new Buckets({ rate: 1, burst: 3 }, () => t);
    assert.equal(b.take("a"), 0);
    assert.equal(b.take("a"), 0);
    assert.equal(b.take("a"), 0);
    assert.equal(b.take("a"), 1);
    assert.equal(b.take("b"), 0, "another client has its own bucket");
    t += 1000;
    assert.equal(b.take("a"), 0);
    assert.ok(b.take("a", 5) > 0);
  });

  it("take back what is put back, up to the burst", () => {
    const b = new Buckets({ rate: 0.001, burst: 2 }, () => 0);
    assert.equal(b.take("a", 2), 0);
    assert.ok(b.take("a") > 0);
    b.put("a");
    assert.equal(b.take("a"), 0);
    b.put("a", 10);
    assert.equal(b.take("a", 2), 0);
    assert.ok(b.take("a") > 0);
  });
});

describe("client keys", () => {
  it("are IPv4 addresses, and IPv6 /64s", () => {
    assert.equal(clientKey("203.0.113.9"), "203.0.113.9");
    assert.equal(clientKey("::ffff:203.0.113.9"), "203.0.113.9");
    assert.equal(clientKey("2001:db8:1:2:3:4:5:6"), "2001:db8:1:2::/64");
    assert.equal(clientKey("2001:db8:1:2::9"), clientKey("2001:db8:1:2:ffff::1"));
    assert.notEqual(clientKey("2001:db8:1:2::9"), clientKey("2001:db8:1:3::9"));
    assert.equal(clientKey("nonsense"), "unknown");
  });

  it("trust X-Forwarded-For only from the local host, and only when told to", () => {
    assert.equal(clientOf("127.0.0.1", "198.51.100.1, 203.0.113.9", true), "203.0.113.9");
    assert.equal(clientOf("127.0.0.1", "203.0.113.9", false), "127.0.0.1");
    assert.equal(clientOf("198.51.100.7", "203.0.113.9", true), "198.51.100.7");
    assert.equal(clientOf("127.0.0.1", "not-an-ip", true), "127.0.0.1");
    assert.equal(clientOf("::1", "203.0.113.9", true), "203.0.113.9");
  });

  it("read a forwarded address written with a port", () => {
    assert.equal(clientOf("127.0.0.1", "203.0.113.9:4711", true), "203.0.113.9");
    assert.equal(clientOf("127.0.0.1", "[2001:db8:1:2::9]:443", true), "2001:db8:1:2::/64");
    assert.equal(clientOf("127.0.0.1", ["198.51.100.1", "203.0.113.9"], true), "203.0.113.9");
  });

  it("group IPv6 clients by /48 for the faucet", () => {
    assert.equal(prefix48(clientKey("2001:db8:1:2::9")), "2001:db8:1::/48");
    assert.equal(prefix48(clientKey("2001:db8:1:ffff::9")), "2001:db8:1::/48");
    assert.equal(prefix48("203.0.113.9"), "");
  });
});

function faucet(o: Partial<FaucetOptions> & { balances?: Map<string, bigint> } = {}): { f: Faucet; sent: string[]; clock: { t: number } } {
  const sent: string[] = [];
  const clock = { t: 1_000_000 };
  const balances = o.balances ?? new Map<string, bigint>();
  const f = new Faucet({
    dripUgnot: 5_000_000n,
    dripsPerAddress: 1,
    dripsPerClient: 3,
    dripGapSec: 60,
    dripsPerHour: 1000,
    reserved: new Set([CAROL]),
    balanceOf: (a) => Promise.resolve(balances.get(a) ?? 0n),
    send: (to) => {
      sent.push(to);
      return Promise.resolve({ ok: true, hash: `h${String(sent.length)}`, detail: "OK!" });
    },
    now: () => clock.t,
    ...o,
  });
  return { f, sent, clock };
}

describe("the faucet", () => {
  it("drips once to a fresh address", async () => {
    const { f, sent } = faucet();
    const r = await f.drip(ALICE, "1.1.1.1");
    assert.ok(r.ok);
    assert.equal(r.hash, "h1");
    assert.deepEqual(sent, [ALICE]);
    const again = await f.drip(ALICE, "2.2.2.2");
    assert.equal(again.status, 429);
    assert.equal(sent.length, 1);
    assert.equal(f.sent, 1);
    assert.equal(f.given, 5_000_000n);
  });

  it("refuses bad, mistyped and reserved addresses", async () => {
    const { f, sent } = faucet();
    assert.equal((await f.drip("hello", "1.1.1.1")).status, 400);
    assert.equal((await f.drip(ALICE.slice(0, -1) + "q", "1.1.1.1")).status, 400);
    assert.equal((await f.drip(CAROL, "1.1.1.1")).status, 403);
    assert.deepEqual(sent, []);
  });

  it("refuses an address that already holds a drip", async () => {
    const { f, sent } = faucet({ balances: new Map([[ALICE, 5_000_000n]]) });
    const r = await f.drip(ALICE, "1.1.1.1");
    assert.equal(r.status, 409);
    assert.deepEqual(sent, []);
    // the refusal did not use up the address's drip
    const { f: f2 } = faucet({ balances: new Map([[ALICE, 4_999_999n]]) });
    assert.ok((await f2.drip(ALICE, "1.1.1.1")).ok);
  });

  it("limits a client per reset and between drips", async () => {
    const { f, sent, clock } = faucet();
    assert.ok((await f.drip(ALICE, "9.9.9.9")).ok);
    const soon = await f.drip(BOB, "9.9.9.9");
    assert.equal(soon.status, 429);
    assert.ok((soon.retryAfterSec ?? 0) > 0);
    clock.t += 61_000;
    assert.ok((await f.drip(BOB, "9.9.9.9")).ok);
    clock.t += 61_000;
    assert.ok((await f.drip(DAVE, "9.9.9.9")).ok);
    clock.t += 61_000;
    const fourth = await f.drip("g1kksr2dsrgptdvrfwye6nxdl22jq7gtnyqrmngq", "9.9.9.9");
    assert.ok(!fourth.ok);
    assert.equal(sent.length, 3);
    f.clear();
    assert.ok((await f.drip(ALICE, "9.9.9.9")).ok, "the reset clears every count");
  });

  it("takes parallel requests for one address as one", async () => {
    const { f, sent } = faucet();
    const rs = await Promise.all([f.drip(ALICE, "1.1.1.1"), f.drip(ALICE, "2.2.2.2"), f.drip(ALICE, "3.3.3.3")]);
    assert.equal(rs.filter((r) => r.ok).length, 1);
    assert.deepEqual(sent, [ALICE]);
  });

  it("gives the drip back when the send fails, and says when the float is spent", async () => {
    let fail = "insufficient funds";
    const { f } = faucet({ send: () => Promise.resolve({ ok: false, hash: "", detail: fail }) });
    const r = await f.drip(ALICE, "1.1.1.1");
    assert.equal(r.status, 503);
    assert.match(r.message, /float is spent/u);
    fail = "timeout";
    const { f: f2, clock } = faucet({ send: () => Promise.resolve({ ok: false, hash: "", detail: fail }) });
    assert.equal((await f2.drip(ALICE, "1.1.1.1")).status, 502);
    clock.t += 61_000;
    assert.equal((await f2.drip(ALICE, "1.1.1.1")).status, 502, "not refused as already funded");
  });

  it("paces drips for everyone together, and gives the pace back when a send fails", async () => {
    let fail = false;
    const sent: string[] = [];
    const { f, clock } = faucet({
      dripsPerHour: 2,
      send: (to) => {
        if (fail) return Promise.resolve({ ok: false, hash: "", detail: "timeout" });
        sent.push(to);
        return Promise.resolve({ ok: true, hash: `h-${to}`, detail: "OK!" });
      },
    });
    assert.ok((await f.drip(ALICE, "1.1.1.1")).ok);
    assert.ok((await f.drip(BOB, "2.2.2.2")).ok);
    const third = await f.drip(DAVE, "3.3.3.3");
    assert.equal(third.status, 503);
    assert.match(third.message, /2 drips an hour/u);
    assert.ok((third.retryAfterSec ?? 0) > 0);
    clock.t += 1_800_000;
    fail = true;
    assert.equal((await f.drip(DAVE, "3.3.3.3")).status, 502);
    fail = false;
    clock.t += 61_000;
    assert.ok((await f.drip(DAVE, "3.3.3.3")).ok, "the failed send did not use up the hour's drip");
    assert.equal(sent.length, 3);
  });

  it(`limits an IPv6 /48 to ${String(PER_48)} clients' worth`, async () => {
    const { f } = faucet({ dripsPerClient: 1 });
    const addrs = [ALICE, BOB, DAVE, "g1kksr2dsrgptdvrfwye6nxdl22jq7gtnyqrmngq", CAROL];
    let ok = 0;
    for (let i = 0; i < PER_48 + 1; i++) {
      const a = addrs[i] ?? ALICE;
      if (a === CAROL) continue;
      const r = await f.drip(a, clientKey(`2001:db8:1:${String(i + 1)}::1`));
      if (r.ok) ok++;
      else assert.match(r.message, /network \(2001:db8:1::\/48\)/u);
    }
    assert.equal(ok, PER_48);
  });

  it("is closed while the chain is reset", async () => {
    const { f } = faucet();
    f.open = false;
    assert.equal((await f.drip(ALICE, "1.1.1.1")).status, 503);
  });
});

describe("the reset clock", () => {
  it("is the next HH:MM UTC", () => {
    assert.equal(nextReset("04:00", new Date("2026-12-14T03:59:00Z")).toISOString(), "2026-12-14T04:00:00.000Z");
    assert.equal(nextReset("04:00", new Date("2026-12-14T04:00:00Z")).toISOString(), "2026-12-15T04:00:00.000Z");
    assert.equal(nextReset("23:30", new Date("2026-12-31T23:45:00Z")).toISOString(), "2027-01-01T23:30:00.000Z");
  });
});

describe("the launch rerun", () => {
  it("runs again only when gnokey said OK! to the step the script stopped on", () => {
    assert.ok(misreadSuccess("== deploying x\n   addpkg x failed:\n\nOK!\nGAS WANTED: 1\n"));
    assert.ok(!misreadSuccess("   addpkg x failed:\n--= Error =--\nData: insufficient funds\n"));
    assert.ok(!misreadSuccess("   simulation of addpkg x failed:\n--= Error =--\n"));
  });
});
