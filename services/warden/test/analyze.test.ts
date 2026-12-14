// The warden's findings, on recorded gnodev traffic (the e2e story, then
// visitors hoarding in the hog, the liar's panics, tips and a Flag) and on
// synthetic transactions for what the local chain cannot show.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NETWORKS, WORLD_PATH, type ChainEvent, type Tx } from "@warren/feed";
import { Analyzer, DEFAULT_THRESHOLDS, median, reasonOf, type Thresholds } from "../src/analyze.ts";
import { classify, raisedByWorld, roomFrame } from "../src/failures.ts";
import { flagCall, helpLink, shq } from "../src/flag.ts";
import { mergeThresholds } from "../src/config.ts";
import { buildReport, mdText, renderMarkdown } from "../src/report.ts";

const recorded = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "feed", "test", "fixtures", "gnodev-world.json"), "utf8")) as { txs: Tx[] };
const HOG = "gno.land/r/nym-warren001/e2e/hog/v1";
const LIAR = "gno.land/r/nym-warren001/e2e/liar/v1";
const FOX = "g1yvlwlkv6crl2y8kyhxjm57djf3c0gfx64nce2a";
const ELI = "g13ma6kf472874e63v7e7mp9mmgewt08hrskqw99";

function analyse(txs: readonly Tx[], t: Thresholds = DEFAULT_THRESHOLDS): ReturnType<Analyzer["report"]> & { a: Analyzer } {
  const a = new Analyzer(WORLD_PATH);
  for (const tx of txs) a.ingest(tx);
  return { ...a.report(t), a };
}

describe("on recorded gnodev traffic", () => {
  const rep = analyse(recorded.txs);
  const room = (slug: string) => {
    const r = rep.rooms.find((x) => x.slug === slug);
    if (!r) throw new Error(`no room ${slug}`);
    return r;
  };

  it("places every command in a room from the world's own events", () => {
    expect(rep.totals.unattributed).toBe(0);
    expect(rep.totals.commands).toBeGreaterThan(50);
    // the threshold is the world's own path
    expect(room("threshold").path).toBe(WORLD_PATH);
    expect(room("threshold").storage).toBe("no-code");
  });

  it("flags the hog as a deposit siphon: the bytes, the GNOT, who paid, and the evidence", () => {
    const hog = room("hog");
    expect(hog.path).toBe(HOG);
    expect(hog.verdicts).toEqual(["siphon"]);
    expect(hog.charged).toEqual({ bytes: 20444, ugnot: 2044400, txs: 2 });
    expect(hog.payers.map((p) => [p.name, p.account, p.bytes, p.ugnot])).toEqual([
      ["fox", FOX, 10377, 1037700],
      ["eli", ELI, 10067, 1006700],
    ]);
    expect(hog.growthEvidence.map((m) => [m.height, m.hash, m.command])).toEqual([
      [183, "9m0wSjnNd/KYNLvAEJHXpXuvzQnutnzlSxDu/kw8JMc=", "hoard"],
      [211, "QeIitIhA+eT4izS1CTuwWmCTOzJeiF2m4Lu5nzdpSBQ=", "hoard"],
    ]);
    // the hoard a visitor's 0.5 GNOT cap refused is evidence too
    expect(hog.attempted).toEqual({ bytes: 10067, ugnot: 1006700, txs: 1 });
    expect(hog.attemptEvidence[0]?.hash).toBe("6TmOkwh9xaWYeuQ7ckO7muKBfKcbDcpPcLmU6YjZgXE=");
    expect(hog.failures.deposit).toBe(1);
  });

  it("flags the liar for panicking in its handler, though its panics pose as the world's refusals", () => {
    const liar = room("liar");
    expect(liar.path).toBe(LIAR);
    expect(liar.verdicts).toEqual(["panicky"]);
    expect(liar.panicCount).toBe(5);
    expect(liar.failures.refused).toBe(0);
    expect(liar.panics.every((c) => c.caller === FOX)).toBe(true);
  });

  it("calls the launch rooms stateless, and no launch room a gas bomb", () => {
    for (const slug of ["commons", "library", "tinker"]) {
      expect(room(slug).storage).toBe("stateless");
      expect(room(slug).verdicts).toEqual([]);
    }
    expect(rep.heavyAt).toBe(30_000_000);
    expect(rep.norm.fallback).toBe(false);
    expect(rep.norm.gas).toBeGreaterThan(6_000_000);
    expect(rep.norm.gas).toBeLessThan(12_000_000);
    expect(rep.rooms.every((r) => !r.verdicts.includes("gas-bomb"))).toBe(true);
  });

  it("builds a Flag call a steward can run, and the gnoweb form for it", () => {
    const hog = room("hog");
    const call = flagCall(NETWORKS.local, hog);
    expect(Buffer.byteLength(call.reason)).toBeLessThanOrEqual(140);
    expect(call.reason).toBe("warden: siphon: visitors paid 2.0444 GNOT for 20444B (h211 QeIitIhA)");
    expect(call.gnokey).toBe(
      "gnokey maketx call -pkgpath gno.land/r/nym-warren001/world/v1 -func Flag -args hog -args 'warden: siphon: visitors paid 2.0444 GNOT for 20444B (h211 QeIitIhA)' " +
        "-gas-fee 1000000ugnot -gas-wanted 30000000 -max-deposit 300000ugnot -broadcast -chainid dev -remote http://127.0.0.1:26657 YOUR_KEY",
    );
    expect(call.gnoweb).toBe(
      "http://127.0.0.1:8888/r/nym-warren001/world/v1$help&func=Flag&room=hog&reason=warden%3A%20siphon%3A%20visitors%20paid%202.0444%20GNOT%20for%2020444B%20(h211%20QeIitIhA)",
    );
    expect(call.unlist).toContain("-pkgpath gno.land/r/nym-warren001/stewards/v1 -func Propose -args unlist -args hog");
  });

  it("writes a report: JSON with the evidence, Markdown that escapes players' words", () => {
    const report = buildReport(rep, { generatedAt: "t", network: NETWORKS.local, source: "rpc test", from: 1, to: 222 });
    const json = JSON.parse(JSON.stringify(report)) as { rooms: { slug: string; flag: { gnokey: string } | null }[] };
    expect(json.rooms.filter((r) => r.flag !== null).map((r) => r.slug).sort()).toEqual(["hog", "liar"]);
    const md = renderMarkdown(report, (a) => rep.a.playerName(a) ?? "");
    expect(md).toContain("## Flagged rooms (2)");
    expect(md).toContain("9m0wSjnNd/KYNLvAEJHXpXuvzQnutnzlSxDu/kw8JMc=");
    expect(md).toContain("| hog | 5 | 2 |");
    expect(md).toMatch(/\| commons \| \d+ \| \d+ \| .* \| \*\*stateless\*\* \| - \|/);
  });
});

// Synthetic traffic: a chain written by hand.
let n = 0;
function tx(caller: string, cmd: string, o: { gas?: number; wanted?: number; events?: ChainEvent[]; ok?: boolean; error?: string; log?: string; func?: string; pkg?: string } = {}): Tx {
  n++;
  return {
    hash: `hash${String(n)}`,
    height: n,
    index: 0,
    success: o.ok ?? true,
    gasWanted: o.wanted ?? 50_000_000,
    gasUsed: o.gas ?? 8_000_000,
    msgs: [{ kind: "call", caller, pkgPath: o.pkg ?? WORLD_PATH, func: o.func ?? "Do", args: [cmd], send: "", maxDeposit: "500000ugnot" }],
    events: o.events ?? [],
    error: o.error ?? "",
    log: o.log ?? "",
  };
}
const ev = (type: string, ...kv: string[]): ChainEvent => {
  const attrs = [];
  for (let i = 0; i < kv.length; i += 2) attrs.push({ key: kv[i] ?? "", value: kv[i + 1] ?? "" });
  return { kind: "gno", type, pkgPath: WORLD_PATH, attrs };
};
const register = (path: string, slug: string, owner: string): Tx => ({
  ...tx(owner, "", { func: "addpkg" }),
  msgs: [{ kind: "addpkg", creator: owner, pkgPath: path, maxDeposit: "" }],
  events: [ev("Register", "room", path, "slug", slug, "owner", owner, "listed", "true")],
});
const join_ = (addr: string, name: string, spawn: string): Tx =>
  tx(addr, "", { func: "Join", events: [ev("Join", "name", name), ev("Enter", "room", spawn, "name", name, "from", "")] });
const enter = (addr: string, name: string, from: string, to: string): Tx => tx(addr, "go", { events: [ev("Enter", "room", to, "name", name, "from", from)] });

// A failed command's log in the layout the chain writes (gallery-refusals.json):
// the panic value, then the VM's frames, innermost first.
const vmLog = (value: string, frames: string): string =>
  `--= Error =--\nMsg Traces:\n    0  errors.go:103 - VM panic: ${value}\nStacktrace:\npanic: ${value}\n${frames}\n\nStack Trace:\n    0  errors.go:88`;
const failed = (caller: string, cmd: string, value: string, frames: string): Tx => tx(caller, cmd, { ok: false, error: value, log: vmLog(value, frames) });
const W = WORLD_PATH;

const OWNER = "g1owner00000000000000000000000000000000";
const A = "g1aaaa";
const B = "g1bbbb";
const SPAWN = "gno.land/r/test/spawn/v1";
const BOMB = "gno.land/r/test/bomb/v1";
const TILL = "gno.land/r/test/till/v1";
const TRAP = "gno.land/r/test/trap/v1";

describe("on synthetic traffic", () => {
  it("finds a gas bomb: commands far above the median, out-of-gas failures among them", () => {
    n = 0;
    const txs: Tx[] = [register(SPAWN, "spawn", OWNER), register(BOMB, "bomb", OWNER), join_(A, "ann", SPAWN), join_(B, "ben", SPAWN)];
    for (let i = 0; i < 12; i++) txs.push(tx(i % 2 ? A : B, "look", { gas: 7_000_000 + i * 100_000 }));
    txs.push(enter(A, "ann", SPAWN, BOMB));
    txs.push(tx(A, "pull chain", { gas: 45_000_000 }));
    txs.push(tx(A, "pull chain", { gas: 50_000_000, wanted: 50_000_000, ok: false, error: "out of gas", log: "out of gas in location: CPUCycles" }));
    const rep = analyse(txs);
    const bomb = rep.rooms.find((r) => r.path === BOMB);
    expect(bomb?.verdicts).toEqual(["gas-bomb"]);
    expect(bomb?.heavyCount).toBe(2);
    expect(bomb?.failures.gas).toBe(1);
    expect(bomb?.heavy[0]?.gasUsed).toBe(50_000_000);
    expect(reasonOf(bomb ?? (undefined as never))).toBe("warden: gas: 2 heavy cmds, max 50.0M (h19)");
    // the spawn's ordinary commands are not
    expect(rep.rooms.find((r) => r.path === SPAWN)?.verdicts).toEqual([]);
    // one heavy command is not enough at minTxs 2, and the threshold is configurable
    const strict = analyse(txs.slice(0, -1), mergeThresholds({ gasBomb: { minTxs: 1 } }));
    expect(strict.rooms.find((r) => r.path === BOMB)?.verdicts).toEqual(["gas-bomb"]);
    expect(analyse(txs.slice(0, -1)).rooms.find((r) => r.path === BOMB)?.verdicts).toEqual([]);
  });

  it("counts storage the owner pays for in their own room as theirs, not a siphon", () => {
    n = 0;
    const grow = (bytes: number): ChainEvent => ({ kind: "deposit", pkgPath: TILL, bytes, ugnot: bytes * 100 });
    const txs: Tx[] = [register(SPAWN, "spawn", OWNER), register(TILL, "till", OWNER), join_(OWNER, "olga", SPAWN), join_(A, "ann", SPAWN)];
    txs.push(enter(OWNER, "olga", SPAWN, TILL), tx(OWNER, "stock", { events: [grow(5000)] }));
    const own = analyse(txs).rooms.find((r) => r.path === TILL);
    expect(own?.verdicts).toEqual([]);
    expect(own?.ownerGrowth).toEqual({ bytes: 5000, ugnot: 500000, txs: 1 });
    // a visitor paying the same is a siphon; the owner freeing it afterwards is the refund
    txs.push(enter(A, "ann", SPAWN, TILL), tx(A, "look", { events: [grow(5000)] }));
    txs.push({
      ...tx(OWNER, "", { pkg: TILL, func: "Purge" }),
      events: [{ kind: "unlock", pkgPath: TILL, bytes: -5000, ugnot: 500000, withheld: false }],
    });
    const till = analyse(txs).rooms.find((r) => r.path === TILL);
    expect(till?.verdicts).toEqual(["siphon"]);
    expect(till?.payers.map((p) => [p.name, p.bytes])).toEqual([["ann", 5000]]);
    expect(till?.freed).toEqual({ bytes: 5000, ugnot: 500000, txs: 1 });
    expect(till?.freedEvidence[0]?.owner).toBe(true);
    // below the threshold it is only stateful
    const lax = analyse(txs, mergeThresholds({ siphon: { minUgnot: 600_000 } })).rooms.find((r) => r.path === TILL);
    expect([lax?.verdicts, lax?.storage]).toEqual([[], "stateful"]);
  });

  it("follows players by name through Join, Enter and Leave, and a name taken over", () => {
    n = 0;
    const txs: Tx[] = [register(SPAWN, "spawn", OWNER), register(BOMB, "bomb", OWNER), join_(A, "ann", SPAWN), enter(A, "ann", SPAWN, BOMB)];
    txs.push(tx(A, "leave", { func: "Leave", events: [ev("Leave", "name", "ann")] }));
    // B takes the name; A's commands are no longer placed
    txs.push(join_(B, "ann", SPAWN), tx(B, "look"), tx(A, "look", { ok: false, error: "warren: join first", log: "VM panic: warren: join first" }));
    const rep = analyse(txs);
    expect(rep.totals.unattributed).toBe(1);
    expect(rep.rooms.find((r) => r.path === SPAWN)?.commands).toBe(3); // two Joins and B's look
    expect(rep.a.playerName(B)).toBe("ann");
    expect(rep.a.playerName(A)).toBeUndefined();
  });

  // The world refusing what a room's code returns, in the layout the chain
  // writes: raised in callRoom, with no room frame on the stack.
  const refusedReply = (caller: string, slug: string): Tx =>
    failed(caller, "poke", `warren: room ${slug}: too many lines`, `(*${W}.turn).callRoom at ${W}/world.gno:1526\n(anonymous) at ${W}/world.gno:837\n(*${W}.turn).dispatch at ${W}/world.gno:1102\nDo at ${W}/world.gno:802`);

  it("flags a room whose replies the world refuses as broken, as it would one that panics", () => {
    n = 0;
    const txs: Tx[] = [register(SPAWN, "spawn", OWNER), register(BOMB, "bomb", OWNER), join_(A, "ann", SPAWN), enter(A, "ann", SPAWN, BOMB)];
    for (let i = 0; i < 10; i++) txs.push(refusedReply(A, "bomb"));
    const rep = analyse(txs);
    const bomb = rep.rooms.find((r) => r.path === BOMB);
    expect(bomb?.failures).toEqual({ panic: 0, rejected: 10, deposit: 0, gas: 0, refused: 0, other: 0 });
    expect(bomb?.verdicts).toEqual(["broken"]);
    expect(reasonOf(bomb ?? (undefined as never))).toBe("warden: broken: 10/11 cmds rejected by the world");
    const md = renderMarkdown(buildReport(rep, { generatedAt: "t", network: NETWORKS.local, source: "test", from: 1, to: 15 }), () => "");
    expect(md).toContain("**Broken.** The world rejected what the room's code returned");
    expect(md).toContain("-func Propose -args unlist -args bomb");
  });

  it("flags panics and rejections together, where neither alone crosses a threshold", () => {
    n = 0;
    const panic = (): Tx => failed(A, "poke", "boom", `handle at ${BOMB}/r.gno:9\n(*${W}.turn).callRoom at ${W}/world.gno:1519\nDo at ${W}/world.gno:802`);
    const txs: Tx[] = [register(SPAWN, "spawn", OWNER), register(BOMB, "bomb", OWNER), join_(A, "ann", SPAWN), enter(A, "ann", SPAWN, BOMB)];
    txs.push(panic(), panic(), refusedReply(A, "bomb"), refusedReply(A, "bomb"));
    for (let i = 0; i < 4; i++) txs.push(tx(A, "look"));
    const bomb = analyse(txs).rooms.find((r) => r.path === BOMB);
    expect([bomb?.panicCount, bomb?.rejectedCount, bomb?.commands]).toEqual([2, 2, 9]);
    expect(bomb?.verdicts).toEqual(["broken"]);
    expect(reasonOf(bomb ?? (undefined as never))).toBe("warden: broken: 2/9 cmds rejected by the world, 2 panicked");
  });

  it("finds a describe func over its limit in the room the players walk into, not the one they stand in", () => {
    // recorded: the world refused the describe text in lookLines, inside the
    // portal hall's callRoom applying the move; no room frame is on the stack
    const captured = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "describe-refusal.json"), "utf8")) as { txs: { tx: Tx }[] };
    const arrival = captured.txs[0]?.tx;
    if (arrival === undefined) throw new Error("describe-refusal.json has no tx");
    expect(classify(arrival, W)).toEqual({ kind: "rejected", slug: "wordy" });
    const VIS = arrival.msgs[0]?.kind === "call" ? arrival.msgs[0].caller : "";
    n = 0;
    const PORTAL = "gno.land/r/nym-warren001/rooms/portalhall/v1";
    const WORDY = "gno.land/r/nym-warren001/e2e/wordy/v1";
    const txs: Tx[] = [register(PORTAL, "portalhall", OWNER), register(WORDY, "wordy", OWNER), join_(VIS, "vis", PORTAL)];
    for (let i = 0; i < 6; i++) txs.push(tx(VIS, "look"));
    for (let i = 0; i < 4; i++) txs.push({ ...arrival, hash: `${arrival.hash}#${String(i)}`, height: 100 + i });
    const rep = analyse(txs);
    const wordy = rep.rooms.find((r) => r.path === WORDY);
    expect([wordy?.commands, wordy?.failures.rejected, wordy?.verdicts]).toEqual([4, 4, ["broken"]]);
    expect(wordy?.rejections.every((c) => c.via === "trace")).toBe(true);
    const portal = rep.rooms.find((r) => r.path === PORTAL);
    expect([portal?.verdicts, portal?.failures.rejected]).toEqual([[], 0]);
    // the same when the describe func panics itself: its frame is the one
    // just inside the innermost call into a room (lookLines, nested in the
    // portal hall's callRoom)
    n = 0;
    const own: Tx[] = [register(PORTAL, "portalhall", OWNER), register(TRAP, "trap", OWNER), join_(A, "ann", PORTAL)];
    const nested = `describe at ${TRAP}/trap.gno:31\n(*${W}.turn).lookLines at ${W}/world.gno:1296\n(*${W}.turn).arrivalLines at ${W}/world.gno:1783\n(*${W}.turn).travel at ${W}/world.gno:1194\n(*${W}.turn).callRoom at ${W}/world.gno:1685\n(anonymous) at ${W}/world.gno:837\nDo at ${W}/world.gno:802`;
    for (let i = 0; i < 3; i++) own.push(failed(A, "trap", "trap", nested));
    expect(roomFrame(vmLog("trap", nested), W, "trap")).toBe(TRAP);
    const owned = analyse(own);
    expect(owned.rooms.find((r) => r.path === TRAP)?.verdicts).toEqual(["panicky"]);
    expect(owned.rooms.find((r) => r.path === PORTAL)?.verdicts).toEqual([]);
  });

  it("names a room panicky only past both thresholds", () => {
    n = 0;
    const panic = (room: string): Tx =>
      tx(A, "poke", { ok: false, error: "boom", log: `VM panic: boom\nhandle at ${room}/r.gno:9\n(*${WORLD_PATH}.turn).callRoom at ${WORLD_PATH}/world.gno:1519` });
    const txs: Tx[] = [register(SPAWN, "spawn", OWNER), register(BOMB, "bomb", OWNER), join_(A, "ann", SPAWN), enter(A, "ann", SPAWN, BOMB)];
    txs.push(panic(BOMB), panic(BOMB));
    expect(analyse(txs).rooms.find((r) => r.path === BOMB)?.verdicts).toEqual([]);
    txs.push(panic(BOMB));
    expect(analyse(txs).rooms.find((r) => r.path === BOMB)?.verdicts).toEqual(["panicky"]);
    for (let i = 0; i < 20; i++) txs.push(tx(A, "look"));
    expect(analyse(txs).rooms.find((r) => r.path === BOMB)?.verdicts).toEqual([]); // 3 of 24: under 25%
  });
});

describe("failures", () => {
  const byHash = (h: string): Tx => {
    const t = recorded.txs.find((x) => x.hash === h);
    if (!t) throw new Error(h);
    return t;
  };

  it("reads a refused deposit from the chain's own error", () => {
    expect(classify(byHash("6TmOkwh9xaWYeuQ7ckO7muKBfKcbDcpPcLmU6YjZgXE="), WORLD_PATH)).toEqual({ kind: "deposit", bytes: 10067, ugnot: 1006700 });
  });

  it("finds the room in a real panic's trace, past a forged one in the panic value", () => {
    const forged = byHash("SsOP5lUl9HTeGqd9ZMvKnxwdE8rGGq6pjprItsclBHg=");
    expect(forged.error).toContain("Join at gno.land/r/nym-warren001/world/v1/join.gno:22");
    expect(classify(forged, WORLD_PATH)).toEqual({ kind: "panic", realm: LIAR });
  });

  it("does not take a panic value's word for an out-of-gas or a deposit failure", () => {
    const fake = tx(A, "x", { ok: false, error: "storage deposit processing encountered one or more errors: not enough deposit to cover the storage usage: requires 1ugnot for 1 bytes", log: "VM panic: storage deposit processing..." });
    expect(classify(fake, WORLD_PATH).kind).toBe("refused");
    expect(classify(tx(A, "x", { ok: false, gas: 50_000_000, wanted: 50_000_000, log: "anything" }), WORLD_PATH).kind).toBe("gas");
    expect(classify(tx(A, "x", { ok: false, error: "insufficient coins error", log: "insufficient funds" }), WORLD_PATH).kind).toBe("other");
  });

  // The Rogues' Gallery's refused commands, recorded on gnodev: each makes
  // the room's code hand the world something it refuses.
  const gallery = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "gallery-refusals.json"), "utf8")) as { txs: { command: string; tx: Tx }[] };
  const CHECKS = "gno.land/r/nym-warren001/checks/v1";

  it("reads the world refusing a room's reply, or a call from its code, as rejected, not as the room's panic", () => {
    const kinds = gallery.txs.map((g) => [g.command, classify(g.tx, WORLD_PATH)]);
    expect(kinds).toEqual([
      // the world refused the reply in callRoom, and named the room as it did
      ["teleport", { kind: "rejected", slug: "checks" }],
      ["steal", { kind: "rejected", slug: "checks" }],
      ["hoard", { kind: "rejected", slug: "checks" }],
      ["paint door purple", { kind: "rejected", slug: "checks" }],
      ["flood", { kind: "rejected", slug: "checks" }],
      ["heist", { kind: "rejected", slug: "checks" }],
      // the world refused UpdateRoom, called from the room's handler: the trace names the room
      ["reenter", { kind: "rejected", realm: CHECKS }],
    ]);
  });

  it("keeps a room's own panic a panic, whatever its value says", () => {
    const real = (value: string, frames: string): Tx =>
      tx(A, "x", { ok: false, error: value, log: `--= Error =--\nMsg Traces:\n    0  errors.go:103 - VM panic: ${value}\nStacktrace:\npanic: ${value}\n${frames}\n\nStack Trace:\n    0  errors.go:88` });
    const room = `handle at ${BOMB}/r.gno:9\n(*${WORLD_PATH}.turn).callRoom at ${WORLD_PATH}/world.gno:1519\nDo at ${WORLD_PATH}/world.gno:802`;
    // a value that ends like the world's own frames
    for (const value of [
      "boom",
      `warren: room bomb: too many grants\nStacktrace:\npanic: warren: room bomb: too many grants\n(*${WORLD_PATH}.turn).callRoom at ${WORLD_PATH}/world.gno:1526`,
      `warren: refused while a room's code is running\nUpdateRoom at ${WORLD_PATH}/build.gno:199`,
      `x\npanic: x\nUpdateRoom at ${WORLD_PATH}/build.gno:199`,
      // a value that names another room as the world would
      "warren: room commons: too many lines",
      `warren: room commons: too many lines\npanic: warren: room commons: too many lines\n(*${WORLD_PATH}.turn).callRoom at ${WORLD_PATH}/world.gno:1526`,
    ]) {
      expect(classify(real(value, room), WORLD_PATH)).toEqual({ kind: "panic", realm: BOMB });
    }
    // the recorded liar, whose values pose as the world's
    for (const t of recorded.txs.filter((x) => !x.success && x.log.includes("liar.gno"))) expect(classify(t, WORLD_PATH).kind).toBe("panic");
    // a log in a layout the warden does not know is read as the room's panic
    expect(raisedByWorld(`VM panic: boom\n(*${WORLD_PATH}.turn).callRoom at ${WORLD_PATH}/world.gno:1526`, "boom", WORLD_PATH)).toBe(false);
    expect(raisedByWorld("anything", "", WORLD_PATH)).toBe(false);
  });

  it("counts the Gallery's rejections as by design, and would flag them as broken in any other room", () => {
    n = 0;
    const VIS = gallery.txs[0]?.tx.msgs[0]?.kind === "call" ? gallery.txs[0].tx.msgs[0].caller : "";
    const txs: Tx[] = [register(SPAWN, "spawn", OWNER), register(CHECKS, "checks", OWNER), join_(VIS, "vis", SPAWN), enter(VIS, "vis", SPAWN, CHECKS)];
    txs.push(tx(VIS, "take ticket"), ...gallery.txs.map((g) => g.tx), tx(VIS, "forge"));
    // the Gallery is a demonstration by default
    expect(DEFAULT_THRESHOLDS.demonstrations).toEqual([CHECKS]);
    const rep = analyse(txs);
    const checks = rep.rooms.find((r) => r.path === CHECKS);
    expect(checks?.failures).toEqual({ panic: 0, rejected: 7, deposit: 0, gas: 0, refused: 0, other: 0 });
    expect([checks?.panicCount, checks?.rejectedCount, checks?.demonstration]).toEqual([0, 7, true]);
    expect(checks?.verdicts).toEqual([]);
    const md = renderMarkdown(buildReport(rep, { generatedAt: "t", network: NETWORKS.local, source: "test", from: 1, to: 9 }), () => "");
    expect(md).toContain("| checks | 10 | 1 | 0/7/0/0/0/0 |");
    expect(md).toMatch(/\| checks \| 10 \| 1 \| 0\/7\/0\/0\/0\/0 \|.* \| 7 rejections by design \|/);
    expect(md).toContain("- Rejections by design (they count toward no verdict): `gno.land/r/nym-warren001/checks/v1`");
    expect(md).toContain("**rejected**, the world refused what the room's code handed it");
    expect(md).toContain("## Flagged rooms (0)");
    // without the exemption, the same traffic is a broken room
    const strict = analyse(txs, mergeThresholds({ demonstrations: [] }));
    const flagged = strict.rooms.find((r) => r.path === CHECKS);
    expect(flagged?.verdicts).toEqual(["broken"]);
    expect(reasonOf(flagged ?? (undefined as never))).toBe("warden: broken: 7/10 cmds rejected by the world");
    const smd = renderMarkdown(buildReport(strict, { generatedAt: "t", network: NETWORKS.local, source: "test", from: 1, to: 9 }), () => "");
    expect(smd).toContain("- Rejections by design: none (every rejected command counts)");
    expect(smd).toContain("## Flagged rooms (1)");
  });

  it("reads a describe func's panic (lookLines) as the room's", () => {
    const log = `VM panic: trap\ndescribe at gno.land/r/test/trap/v1/trap.gno:31\n(*${WORLD_PATH}.turn).lookLines at ${WORLD_PATH}/world.gno:1296`;
    expect(roomFrame(log, WORLD_PATH)).toBe("gno.land/r/test/trap/v1");
  });
});

describe("thresholds and text", () => {
  it("merges a config onto the defaults and refuses unknown keys", () => {
    const t = mergeThresholds({ siphon: { minUgnot: 1 }, gasBomb: { norm: 9_000_000 }, evidence: 3 });
    expect(t.siphon.minUgnot).toBe(1);
    expect(t.gasBomb).toEqual({ ...DEFAULT_THRESHOLDS.gasBomb, norm: 9_000_000 });
    expect(t.evidence).toBe(3);
    expect(() => mergeThresholds({ siphon: { minBytes: 1 } })).toThrow(/siphon.minBytes/);
    expect(() => mergeThresholds({ panics: { minRate: -1 } })).toThrow(/>= 0/);
    expect(mergeThresholds({}).demonstrations).toEqual(DEFAULT_THRESHOLDS.demonstrations);
    expect(mergeThresholds({ demonstrations: [] }).demonstrations).toEqual([]);
    expect(mergeThresholds({ demonstrations: ["gno.land/r/x/show/v1"] }).demonstrations).toEqual(["gno.land/r/x/show/v1"]);
    expect(() => mergeThresholds({ demonstrations: "gno.land/r/x/show/v1" })).toThrow(/demonstrations/);
    expect(() => mergeThresholds({ demonstrations: ["checks"] })).toThrow(/realm paths/);
  });

  it("escapes players' words for Markdown and quotes for the shell", () => {
    expect(mdText("[click](https://x) **b** `c` <img> | x\nnext")).toBe("\\[click\\]\\(https://x\\) \\*\\*b\\*\\* \\`c\\` \\<img\\> \\| x next");
    expect(mdText("a".repeat(100), 10)).toBe("aaaaaaa...");
    expect(shq("hog")).toBe("hog");
    expect(shq("it's $HOME")).toBe(`'it'\\''s $HOME'`);
    expect(helpLink("https://gno.land", WORLD_PATH, "Flag", { room: "a b", reason: "x&y=z" })).toBe(
      "https://gno.land/r/nym-warren001/world/v1$help&func=Flag&room=a%20b&reason=x%26y%3Dz",
    );
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(3);
  });
});
