// Decoding what the two sources return, from recorded responses: a local
// gnodev's JSON-RPC (gnodev-rpc.json) and Onyx's tx-indexer
// (onyx-indexer.json, captured read-only on 13 December 2026).

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  WORLD_EVENTS,
  WORLD_PATH,
  decodeTx,
  eventFromRpc,
  gnot,
  inScope,
  txFromIndexer,
  txFromRpc,
  ugnotOf,
  worldEvents,
  type IndexerTx,
  type RpcTxResult,
  type Tx,
} from "../src/index.ts";

const fx = (f: string): unknown => JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", f), "utf8"));

interface RpcFixture {
  blocks: Record<string, { block: { block: { data: { txs: string[] } } }; block_results: { results: { deliver_tx: RpcTxResult[] } } }>;
}
const rpcFx = fx("gnodev-rpc.json") as RpcFixture;

/** The first transaction of a recorded block. */
function rpcTx(h: number): Tx {
  const b = rpcFx.blocks[String(h)];
  if (!b) throw new Error(`no block ${String(h)} in the fixture`);
  const t = b.block.block.data.txs[0];
  const r = b.block_results.results.deliver_tx[0];
  if (t === undefined || r === undefined) throw new Error("empty block");
  return txFromRpc(h, 0, t, r);
}

const onyx = fx("onyx-indexer.json") as { spikeTxs: IndexerTx[]; gameTxs: IndexerTx[]; addpkgs: IndexerTx[]; worldCalls: IndexerTx[] };

describe("RPC transactions (gnodev)", () => {
  it("decodes a MsgCall from the tx bytes and hashes it as gnokey does", () => {
    const tx = rpcTx(183);
    // gnokey printed this hash when it broadcast the call
    expect(tx.hash).toBe("9m0wSjnNd/KYNLvAEJHXpXuvzQnutnzlSxDu/kw8JMc=");
    expect(tx.msgs).toEqual([
      {
        kind: "call",
        caller: "g1yvlwlkv6crl2y8kyhxjm57djf3c0gfx64nce2a",
        send: "",
        maxDeposit: "2000000ugnot",
        pkgPath: WORLD_PATH,
        func: "Do",
        args: ["hoard"],
      },
    ]);
    expect(tx.success).toBe(true);
    expect(tx.gasUsed).toBe(9126770);
  });

  it("reads the storage deposit a room's realm took from its visitor", () => {
    expect(rpcTx(183).events).toEqual([{ kind: "deposit", pkgPath: "gno.land/r/nym-warren001/e2e/hog/v1", bytes: 10377, ugnot: 1037700 }]);
  });

  it("decodes a deploy, a bank send and a tip's attached coins", () => {
    const add = rpcTx(63);
    expect(add.msgs[0]).toMatchObject({ kind: "addpkg", pkgPath: "gno.land/r/nym-warren001/e2e/hog/v1" });
    expect(add.events.filter((e) => e.kind === "deposit").map((e) => e.pkgPath)).toEqual(["gno.land/r/nym-warren001/e2e/hog/v1", WORLD_PATH]);
    const send = rpcTx(87);
    expect(send.msgs[0]).toMatchObject({ kind: "send", from: "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5", amount: "50000000ugnot" });
    expect(send.events[0]).toMatchObject({ kind: "transfer", coins: "50000000ugnot" });
    expect(rpcTx(201).msgs[0]).toMatchObject({ kind: "call", func: "Tip", args: ["library"], send: "2000000ugnot" });
  });

  it("keeps a failed transaction's error and log, and no events", () => {
    const cap = rpcTx(185);
    expect(cap.success).toBe(false);
    expect(cap.events).toEqual([]);
    expect(cap.error).toMatch(/^storage deposit processing encountered one or more errors: not enough deposit .* for 10067 bytes$/);
    const panic = rpcTx(191);
    expect(panic.success).toBe(false);
    // the panic value: the room's own words (a forged trace)
    expect(panic.error.startsWith("warren: join first\nStacktrace:")).toBe(true);
    expect(panic.log).toContain("handle at gno.land/r/nym-warren001/e2e/liar/v1/liar.gno:33");
  });

  it("reads the decoded message back from the raw bytes alone", () => {
    const b = rpcFx.blocks["89"]?.block.block.data.txs[0] ?? "";
    const { msgs } = decodeTx(Buffer.from(b, "base64"));
    expect(msgs[0]).toMatchObject({ kind: "call", func: "Join", args: ["ada"] });
  });

  it("decodes RPC event shapes: strings for numbers, coins as text", () => {
    expect(eventFromRpc({ "@type": "/tm.StorageUnlockEvent", bytes_delta: "-70", fee_refund: "7000ugnot", pkg_path: "gno.land/r/x", refund_withheld: true })).toEqual({
      kind: "unlock",
      pkgPath: "gno.land/r/x",
      bytes: -70,
      ugnot: 7000,
      withheld: true,
    });
    expect(eventFromRpc({ "@type": "/vm.Something" }).kind).toBe("unknown");
  });
});

describe("indexer transactions (Onyx)", () => {
  it("decodes the spike world's calls and the storage its test room took", () => {
    const txs = onyx.spikeTxs.map(txFromIndexer);
    expect(txs).toHaveLength(3);
    const pull = txs[0];
    expect(pull?.hash).toBe("Bu5VwlnKYMI0g+LCYqqKpsf9iC1dYcCIwgHkRoDadG0=");
    expect(pull?.msgs[0]).toMatchObject({
      kind: "call",
      pkgPath: "gno.land/r/nym-warren001/spike/world/v1",
      func: "Do",
      args: ["gno.land/r/nym-warren001/spike/trapdoor/v1", "pull"],
    });
    expect(pull?.events).toEqual([
      { kind: "deposit", pkgPath: "gno.land/r/nym-warren001/spike/trapdoor/v1", bytes: 5, ugnot: 500 },
      { kind: "deposit", pkgPath: "gno.land/r/nym-warren001/spike/world/v1", bytes: 431, ugnot: 43100 },
    ]);
  });

  it("decodes gno events with attributes, session messages and failures", () => {
    const txs = onyx.gameTxs.map(txFromIndexer);
    const phase = txs.find((t) => t.events.some((e) => e.kind === "gno"));
    const ev = phase?.events.find((e) => e.kind === "gno");
    expect(ev).toMatchObject({ kind: "gno", type: "Phase", pkgPath: "gno.land/r/g1pz0jmxzathsvfgkykscuugcz3vjq7xg5s9p7rw/foulbrew" });
    expect(ev?.kind === "gno" ? ev.attrs.map((a) => a.key) : []).toEqual(["table", "phase", "round", "deadline"]);
    const failed = txs.find((t) => !t.success);
    expect(failed?.error).toBe("insufficient coins error");
    expect(failed?.events).toEqual([]);
    // an auth session grant decodes as "other", the call after it as a call
    expect(failed?.msgs.map((m) => m.kind)).toEqual(["other", "call"]);
    const transfer = txs.flatMap((t) => t.events).find((e) => e.kind === "transfer");
    expect(transfer).toMatchObject({ kind: "transfer", coins: "500000ugnot" });
  });

  it("decodes Warren's own deploy on Onyx", () => {
    const t = txFromIndexer(onyx.addpkgs[0] as IndexerTx);
    expect(t.msgs[0]).toEqual({ kind: "addpkg", creator: "g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s", pkgPath: WORLD_PATH, maxDeposit: "65496800ugnot" });
    // inert: deployed, not enabled, so it emitted nothing and nobody has called it
    expect(t.events).toEqual([]);
    expect(onyx.worldCalls).toEqual([]);
  });

  it("scopes transactions to the world", () => {
    const spike = { world: "gno.land/r/nym-warren001/spike/world/v1" };
    expect(onyx.spikeTxs.map(txFromIndexer).every((t) => inScope(t, spike))).toBe(true);
    expect(onyx.gameTxs.map(txFromIndexer).some((t) => inScope(t, spike))).toBe(false);
    const refund: Tx = {
      hash: "x", height: 1, index: 0, success: true, gasWanted: 1, gasUsed: 1, error: "", log: "",
      msgs: [{ kind: "call", caller: "g1a", pkgPath: "gno.land/r/a/room", func: "Purge", args: [], send: "", maxDeposit: "" }],
      events: [{ kind: "unlock", pkgPath: "gno.land/r/a/room", bytes: -100, ugnot: 10000, withheld: false }],
    };
    expect(inScope(refund, { world: WORLD_PATH })).toBe(false);
    expect(inScope(refund, { world: WORLD_PATH, realms: ["gno.land/r/a/room"] })).toBe(true);
  });
});

describe("world events", () => {
  it("types the world's events and ids them by tx and position", () => {
    const evs = worldEvents(rpcTx(118), WORLD_PATH);
    expect(evs.map((e) => e.type)).toEqual(["Grant", "Solved"]);
    const solved = evs[1];
    if (solved?.type !== "Solved") throw new Error("expected Solved");
    expect(solved.attrs).toEqual({ room: "gno.land/r/nym-warren001/rooms/library/v1", name: "dot" });
    expect(solved.caller).toBe("g1y20pqnxaajcx3t6r4eucmhcw8fnr7pvps0eydq");
    expect(solved.id).toBe(`${solved.txHash}#1`);
    const join = worldEvents(rpcTx(89), WORLD_PATH);
    expect(join.map((e) => [e.type, e.attrs])).toEqual([
      ["Join", { name: "ada" }],
      ["Enter", { room: "gno.land/r/nym-warren001/rooms/commons/v1", name: "ada", from: "" }],
    ]);
    const tip = worldEvents(rpcTx(201), WORLD_PATH)[0];
    expect(tip?.type === "Tip" ? ugnotOf(tip.attrs.amount) : 0).toBe(2_000_000);
    const flag = worldEvents(rpcTx(221), WORLD_PATH)[0];
    expect(flag).toMatchObject({ type: "Flag", attrs: { room: "gno.land/r/nym-warren001/e2e/hog/v1", name: "ada" } });
  });

  it("ignores events a room emits in the world's name, and events of the wrong shape", () => {
    const base = rpcTx(118);
    const forged: Tx = {
      ...base,
      events: [
        { kind: "gno", type: "Solved", pkgPath: "gno.land/r/mallory/room", attrs: [{ key: "room", value: "gno.land/r/nym-warren001/rooms/library/v1" }, { key: "name", value: "mallory" }] },
        { kind: "gno", type: "Solved", pkgPath: WORLD_PATH, attrs: [{ key: "room", value: "x" }] },
        { kind: "gno", type: "Teleported", pkgPath: WORLD_PATH, attrs: [] },
      ],
    };
    expect(worldEvents(forged, WORLD_PATH)).toEqual([]);
  });

  it("knows every event the frozen world emits, with the same attributes", () => {
    // Read the world's own source: every wd.event("Type", "key", value, ...) call.
    const dir = join(import.meta.dirname, "../../../gno/r/nym-warren001/world/v1");
    const found = new Map<string, string[]>();
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".gno") && !n.endsWith("_test.gno"))) {
      for (const m of readFileSync(join(dir, f), "utf8").matchAll(/wd\.event\("(\w+)"((?:, [^\n]*?)?)\)\n/g)) {
        const keys = [...(m[2] ?? "").matchAll(/, "(\w+)", /g)].map((k) => k[1] ?? "");
        found.set(m[1] ?? "", keys);
      }
    }
    expect(found.size).toBe(24);
    for (const [type, keys] of found) expect([type, [...(WORLD_EVENTS as Record<string, readonly string[]>)[type] ?? []]]).toEqual([type, keys]);
    expect(Object.keys(WORLD_EVENTS).sort()).toEqual([...found.keys()].sort());
  });
});

describe("amounts", () => {
  it("reads coins in every shape and prints GNOT", () => {
    expect(ugnotOf("1037700ugnot")).toBe(1037700);
    expect(ugnotOf({ amount: 500, denom: "ugnot" })).toBe(500);
    expect(ugnotOf("5foo")).toBe(0);
    expect(gnot(1037700)).toBe("1.0377 GNOT");
    expect(gnot(2_000_000)).toBe("2 GNOT");
    expect(gnot(500)).toBe("0.0005 GNOT");
  });
});
