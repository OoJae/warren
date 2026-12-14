import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addressNamespace, isAddress } from "../address.ts";
import { DEFAULT_FILTER, abciProblem, filterBody, txProblem } from "../rpcfilter.ts";
import { DecodeError, decodeTx } from "../txdecode.ts";
import { ALICE, BOB, addpkg, b64, call, raw, tx } from "./txs.ts";

const req = (method: string, params?: unknown, id: unknown = 1): string => JSON.stringify({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) });

describe("decodeTx", () => {
  it("reads what tm2-js-client and gno-js-client encode", () => {
    const d = decodeTx(tx([addpkg(ALICE, `gno.land/r/${ALICE}/cellar/v1`), call(BOB, "gno.land/r/nym-warren001/world/v1", "Do", ["look"])], 123_456_789n));
    assert.equal(d.gasWanted, 123_456_789n);
    assert.equal(d.msgs.length, 2);
    assert.deepEqual(d.msgs[0], { typeUrl: "/vm.m_addpkg", creator: ALICE, pkgPath: `gno.land/r/${ALICE}/cellar/v1` });
    assert.equal(d.msgs[1]?.typeUrl, "/vm.m_call");
  });

  it("refuses truncated and malformed bytes", () => {
    const good = tx([call(BOB, "gno.land/r/x/y", "F")], 1n);
    assert.throws(() => decodeTx(good.subarray(0, good.length - 3)), DecodeError);
    assert.throws(() => decodeTx(new Uint8Array([0x0a, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01])), DecodeError);
    assert.throws(() => decodeTx(new Uint8Array([0x0f])), DecodeError);
  });
});

describe("addresses", () => {
  it("checks the bech32 checksum", () => {
    assert.ok(isAddress(ALICE));
    assert.ok(isAddress(BOB));
    assert.ok(!isAddress(ALICE.slice(0, -1) + (ALICE.endsWith("5") ? "6" : "5")));
    assert.ok(!isAddress("g1short"));
    assert.equal(addressNamespace(`gno.land/r/${ALICE}/room/v1`), ALICE);
    assert.equal(addressNamespace("gno.land/r/nym-warren001/world/v1"), "");
  });
});

describe("transactions", () => {
  it("lets a deploy under the signer's own address through", () => {
    assert.equal(txProblem(tx([addpkg(ALICE, `gno.land/r/${ALICE}/cellar/v1`)], 50_000_000n), DEFAULT_FILTER), "");
    assert.equal(txProblem(tx([addpkg(ALICE, `gno.land/p/${ALICE}/lib/v1`)], 50_000_000n), DEFAULT_FILTER), "");
  });

  it("refuses a deploy under the Warren's namespace, another address or a name", () => {
    for (const path of ["gno.land/r/nym-warren001/world/v2", "gno.land/p/nym-warren001/kit/v1", `gno.land/r/${BOB}/room/v1`, "gno.land/r/demo/x", "gno.land/r/sys/names"]) {
      assert.match(txProblem(tx([addpkg(ALICE, path)], 1_000_000n), DEFAULT_FILTER), /under its deployer's address/u, path);
    }
  });

  it("refuses too much gas, too many messages, no messages and other message types", () => {
    assert.match(txProblem(tx([call(ALICE, "gno.land/r/x/y", "F")], 500_000_001n), DEFAULT_FILTER), /at most 500000000 gas/u);
    assert.match(txProblem(tx(Array.from({ length: 11 }, () => call(ALICE, "gno.land/r/x/y", "F")), 1n), DEFAULT_FILTER), /at most 10 messages/u);
    assert.match(txProblem(tx([], 1n), DEFAULT_FILTER), /no messages/u);
    for (const t of ["/vm.m_enable_pkg", "/vm.m_reject_pkg", "/x.anything", ""]) {
      assert.match(txProblem(tx([raw(t)], 1n), DEFAULT_FILTER), /not accepted here/u, t);
    }
    for (const t of ["/vm.m_call", "/vm.m_run", "/bank.MsgSend", "/auth.m_create_session", "/auth.m_revoke_session", "/auth.m_revoke_all_sessions"]) {
      assert.equal(txProblem(tx([t === "/vm.m_call" ? call(ALICE, "gno.land/r/x/y", "F") : raw(t)], 1n), DEFAULT_FILTER), "", t);
    }
    assert.match(txProblem(new Uint8Array([1, 2, 3]), DEFAULT_FILTER), /does not decode/u);
  });
});

describe("abci_query paths", () => {
  it("serves what the web client and gnokey ask", () => {
    for (const p of [
      "vm/qeval", "vm/qeval_json", "vm/qrender", "vm/qfile", "vm/qfuncs", "vm/qdoc", "vm/qpaths", "vm/qpkgmeta_json", "vm/qstorage",
      "auth/gasprice", `auth/accounts/${ALICE}`, `auth/accounts/${ALICE}/sessions`, `auth/accounts/${ALICE}/session/${BOB}`,
      `bank/balances/${ALICE}`, "params/vm:p:code_submission_policy",
    ]) assert.equal(abciProblem(p, "", DEFAULT_FILTER), "", p);
  });

  it("refuses store, p2p and other paths", () => {
    for (const p of [".store/main/key", ".p2p/filter/addr/x", ".app/version", "custom/x", "vm/qobject_binary", "vm/qpkg_json", "vm/qinertpaths", "auth/accounts/nobody", "bank/balances/", "vm/qrender?x", ""]) {
      assert.notEqual(abciProblem(p, "", DEFAULT_FILTER), "", p);
    }
  });

  it("checks a simulated transaction like a broadcast one", () => {
    assert.equal(abciProblem(".app/simulate", b64(tx([call(ALICE, "gno.land/r/x/y", "F")], 1n)), DEFAULT_FILTER), "");
    assert.match(abciProblem(".app/simulate", b64(tx([addpkg(ALICE, "gno.land/r/nym-warren001/x/v1")], 1n)), DEFAULT_FILTER), /deployer's address/u);
  });
});

describe("filterBody", () => {
  it("rebuilds an allowed request from its checked values", () => {
    const v = filterBody(JSON.stringify({ jsonrpc: "2.0", id: "a", method: "abci_query", params: { path: "vm/qrender", data: "", height: "0", prove: false } }));
    assert.ok(v.ok);
    assert.deepEqual(JSON.parse(v.body), { jsonrpc: "2.0", id: "a", method: "abci_query", params: { path: "vm/qrender", data: "", height: "0", prove: false } });
    assert.deepEqual(v.kinds, ["read"]);
    const s = filterBody(req("abci_query", { path: ".app/simulate", data: b64(tx([call(ALICE, "gno.land/r/x/y", "F")], 1n)) }));
    assert.ok(s.ok);
    assert.deepEqual(s.kinds, ["write"]);
  });

  it("refuses every unsafe route and every method it does not name", () => {
    for (const m of [
      "unsafe_flush_mempool", "unsafe_start_cpu_profiler", "unsafe_stop_cpu_profiler", "unsafe_write_heap_profile",
      "genesis", "net_info", "commit", "validators", "dump_consensus_state", "consensus_state",
      "unconfirmed_txs", "num_unconfirmed_txs", "broadcast_tx_async", "abci_info", "subscribe", "tx_search",
      "Status", "status ", "__proto__", "constructor", "toString", "hasOwnProperty",
    ]) {
      const v = filterBody(req(m, m === "unsafe_start_cpu_profiler" ? { filename: "/tmp/x" } : {}));
      assert.ok(!v.ok, m);
      assert.equal(v.status, 403, m);
    }
  });

  it("lets the last of two duplicate method keys be the one checked and sent", () => {
    const v = filterBody('{"jsonrpc":"2.0","id":1,"method":"status","method":"unsafe_flush_mempool","params":{}}');
    assert.ok(!v.ok);
    const w = filterBody('{"jsonrpc":"2.0","id":1,"method":"unsafe_flush_mempool","method":"status","params":{}}');
    assert.ok(w.ok);
    assert.ok(!w.body.includes("unsafe"));
  });

  it("refuses a batch holding one refused request, an empty batch and a long one", () => {
    assert.ok(!filterBody(`[${req("status", {})},${req("unsafe_flush_mempool", {}, 2)}]`).ok);
    assert.ok(!filterBody("[]").ok);
    assert.ok(!filterBody(`[${Array.from({ length: 11 }, (_, i) => req("status", {}, i)).join(",")}]`).ok);
    const ok = filterBody(`[${req("status", {})},${req("health", {}, 2)}]`);
    assert.ok(ok.ok);
    assert.deepEqual(ok.methods, ["status", "health"]);
  });

  it("passes the block reads services/feed makes, with heights only", () => {
    for (const [m, p] of [["blockchain", { minHeight: "1", maxHeight: "20" }], ["block", { height: "7" }], ["block_results", { height: "7" }]] as const) {
      const v = filterBody(req(m, p));
      assert.ok(v.ok, m);
      assert.deepEqual((JSON.parse(v.body) as { params: unknown }).params, p);
    }
    assert.ok(!filterBody(req("blockchain", { minHeight: "x" })).ok);
    assert.ok(!filterBody(req("blockchain", { minHeight: "1", limit: "9" })).ok);
  });

  it("refuses positional params, unknown params, extra fields and bad values", () => {
    const bad = [
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "status", params: ["x"] }),
      req("status", { heightGte: "1", extra: 1 }),
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "status", params: {}, extra: true }),
      JSON.stringify({ jsonrpc: "1.0", id: 1, method: "status" }),
      JSON.stringify({ jsonrpc: "2.0", id: { a: 1 }, method: "status" }),
      req("abci_query", { path: "vm/qrender", data: "", height: "5" }),
      req("abci_query", { path: "vm/qrender", data: "", prove: true }),
      req("abci_query", { path: "vm/qrender", data: "%%%" }),
      req("abci_query", { data: "" }),
      req("tx", { hash: "abc" }),
      req("broadcast_tx_commit", { tx: 5 }),
      req("broadcast_tx_commit", {}),
      req("status", { heightGte: { x: 1 } }),
      "not json",
      "null",
      "5",
    ];
    for (const b of bad) assert.ok(!filterBody(b).ok, b);
  });

  it("answers a refused transaction with a JSON-RPC error and HTTP 200, so wallets show why", () => {
    const v = filterBody(req("broadcast_tx_commit", { tx: b64(tx([addpkg(ALICE, "gno.land/r/nym-warren001/world/v1")], 1n)) }));
    assert.ok(!v.ok);
    assert.equal(v.status, 200);
    assert.match(v.message, /deployer's address/u);
  });
});
