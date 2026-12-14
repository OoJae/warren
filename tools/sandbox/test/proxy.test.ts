// The proxy in front of a stand-in node that records every request it
// gets: the unsafe routes, and everything else not served, never reach it,
// in any of the forms tm2's RPC server accepts (JSON-RPC POST, batch, the
// GET URI form, POST to a route's path, websocket).

import assert from "node:assert/strict";
import { type IncomingMessage, type Server, createServer, request } from "node:http";
import { connect } from "node:net";
import { after, before, describe, it } from "node:test";
import { DEFAULT_LIMITS, type Phase, createProxy } from "../proxy.ts";
import { DEFAULT_FILTER } from "../rpcfilter.ts";
import { ALICE, addpkg, b64, call, tx } from "./txs.ts";

interface Got { method: string; url: string; body: string }

let upstream: Server;
let proxy: Server;
let upPort = 0;
let port = 0;
const got: Got[] = [];
let phase: Phase = "up";
let running = 0;
let maxRunning = 0;
const drips: string[] = [];

function listen(s: Server): Promise<number> {
  return new Promise((ok) => {
    s.listen(0, "127.0.0.1", () => {
      const a = s.address();
      ok(typeof a === "object" && a !== null ? a.port : 0);
    });
  });
}

function body(req: IncomingMessage): Promise<string> {
  return new Promise((ok) => {
    let s = "";
    req.on("data", (c: Buffer) => { s += c.toString(); });
    req.on("end", () => { ok(s); });
  });
}

interface Res { status: number; headers: Record<string, string | string[] | undefined>; text: string }

function http(method: string, path: string, data?: string, headers: Record<string, string> = {}): Promise<Res> {
  return new Promise((ok, fail) => {
    const r = request({ host: "127.0.0.1", port, method, path, headers: { ...(data !== undefined ? { "content-type": "application/json" } : {}), ...headers } }, (res) => {
      let s = "";
      res.on("data", (c: Buffer) => { s += c.toString(); });
      res.on("end", () => { ok({ status: res.statusCode ?? 0, headers: res.headers, text: s }); });
    });
    r.on("error", fail);
    r.end(data);
  });
}

const rpcBody = (method: string, params: Record<string, unknown> = {}, id: number | string = 1): string => JSON.stringify({ jsonrpc: "2.0", id, method, params });
const qevalPath = "vm/qeval";
const qeval = (id: number): string => rpcBody("abci_query", { path: qevalPath, data: b64(Buffer.from("gno.land/r/x.F()")) }, id);

before(async () => {
  upstream = createServer((req, res) => {
    void body(req).then(async (b) => {
      got.push({ method: req.method ?? "", url: req.url ?? "", body: b });
      // a query that runs code takes a while on a real node
      if (b.includes(qevalPath)) {
        running++;
        maxRunning = Math.max(maxRunning, running);
        await new Promise((r) => setTimeout(r, 300));
        running--;
      }
      res.writeHead(200, { "content-type": "application/json" });
      let id: unknown = null;
      try {
        id = (JSON.parse(b) as { id?: unknown }).id ?? null;
      } catch {
        // a batch, or not JSON
      }
      res.end(JSON.stringify({ jsonrpc: "2.0", id, result: { upstream: true } }));
    });
  });
  upPort = await listen(upstream);
  proxy = createProxy({
    upstreamPort: upPort,
    filter: DEFAULT_FILTER,
    limits: { ...DEFAULT_LIMITS, reads: { rate: 1000, burst: 1000 }, writes: { rate: 0.001, burst: 3 }, faucet: { rate: 1000, burst: 1000 } },
    maxBodyBytes: 4096,
    trustProxy: false,
    corsOrigin: "*",
    faucetOrigins: ["https://web.example"],
    phase: () => phase,
    page: (url, notice) => Promise.resolve(`<p>page ${url} ${notice?.text ?? ""}</p>`),
    health: () => Promise.resolve({ phase }),
    drip: (address) => {
      drips.push(address);
      return Promise.resolve({ ok: true, status: 200, message: "Sent.", hash: "h" });
    },
    log: () => undefined,
  });
  port = await listen(proxy);
});

after(() => {
  proxy.close();
  upstream.close();
});

describe("the proxy refuses the unsafe routes", () => {
  const unsafe = ["unsafe_flush_mempool", "unsafe_start_cpu_profiler", "unsafe_stop_cpu_profiler", "unsafe_write_heap_profile"];

  it("as JSON-RPC POST bodies", async () => {
    const before = got.length;
    for (const m of unsafe) {
      const r = await http("POST", "/", rpcBody(m, m === "unsafe_start_cpu_profiler" || m === "unsafe_write_heap_profile" ? { filename: "/tmp/pwned" } : {}));
      assert.equal(r.status, 403, m);
      assert.match(r.text, /not served by this sandbox/u);
      assert.equal(r.headers["access-control-allow-origin"], "*");
    }
    assert.equal(got.length, before);
  });

  it("in a batch next to an allowed request", async () => {
    const before = got.length;
    const r = await http("POST", "/", `[${rpcBody("status")},${rpcBody("unsafe_flush_mempool", {}, 2)}]`);
    assert.equal(r.status, 403);
    assert.equal(got.length, before);
  });

  it("in the GET URI form, as POST to the route's path, and to the routes' index", async () => {
    const before = got.length;
    for (const path of ["/unsafe_flush_mempool", "/unsafe_start_cpu_profiler?filename=%22/tmp/x%22", "/unsafe_write_heap_profile?filename=x", "/status", "/genesis", "/"]) {
      const g = await http("GET", path);
      // GET / is the sandbox's own page, never the node's route index
      if (path === "/") assert.match(g.text, /^<p>page /u);
      else assert.equal(g.status, 404, path);
      if (path !== "/") {
        const p = await http("POST", path, rpcBody("status"));
        assert.equal(p.status, 404, `POST ${path}`);
      }
    }
    assert.equal(got.length, before);
  });

  it("with the method spelled to slip past a list", async () => {
    const before = got.length;
    for (const raw of [
      '{"jsonrpc":"2.0","id":1,"method":"status","method":"unsafe_flush_mempool","params":{}}',
      rpcBody("Unsafe_Flush_Mempool"), rpcBody("unsafe_flush_mempool "), rpcBody(" unsafe_flush_mempool"),
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: ["unsafe_flush_mempool"] }),
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "status", params: ["unsafe_flush_mempool"] }),
    ]) {
      const r = await http("POST", "/", raw);
      assert.ok(r.status === 403 || r.status === 400, raw);
    }
    assert.equal(got.length, before);
  });

  it("over a websocket upgrade", async () => {
    const before = got.length;
    const answer = await new Promise<string>((ok) => {
      const s = connect(port, "127.0.0.1", () => {
        s.write("GET /websocket HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n");
      });
      let s2 = "";
      s.on("data", (c) => { s2 += c.toString(); });
      s.on("end", () => { ok(s2); });
      s.on("close", () => { ok(s2); });
    });
    assert.match(answer, /^HTTP\/1\.1 400/u);
    assert.equal(got.length, before);
  });

  it("and the other routes the node serves but clients do not need", async () => {
    const before = got.length;
    for (const m of ["genesis", "net_info", "dump_consensus_state", "consensus_state", "unconfirmed_txs", "broadcast_tx_async", "validators", "commit"]) {
      assert.equal((await http("POST", "/", rpcBody(m))).status, 403, m);
    }
    assert.equal(got.length, before);
  });
});

describe("the proxy passes what clients need", () => {
  it("forwards an allowed request, rebuilt", async () => {
    const r = await http("POST", "/", JSON.stringify({ jsonrpc: "2.0", id: 7, method: "abci_query", params: { path: "vm/qrender", data: b64(Buffer.from("gno.land/r/x:")) } }));
    assert.equal(r.status, 200);
    assert.deepEqual(JSON.parse(r.text), { jsonrpc: "2.0", id: 7, result: { upstream: true } });
    const last = got.at(-1);
    assert.ok(last);
    assert.equal(last.method, "POST");
    assert.equal(last.url, "/");
    assert.deepEqual(JSON.parse(last.body), { jsonrpc: "2.0", id: 7, method: "abci_query", params: { path: "vm/qrender", data: b64(Buffer.from("gno.land/r/x:")) } });
  });

  it("refuses a deploy under the Warren's namespace before it reaches the node, and passes one under the signer's address", async () => {
    const before = got.length;
    const bad = await http("POST", "/", rpcBody("broadcast_tx_commit", { tx: b64(tx([addpkg(ALICE, "gno.land/r/nym-warren001/world/v2")], 1_000_000n)) }));
    assert.equal(bad.status, 200);
    assert.match(bad.text, /under its deployer's address/u);
    assert.equal(got.length, before);
    const good = await http("POST", "/", rpcBody("broadcast_tx_commit", { tx: b64(tx([addpkg(ALICE, `gno.land/r/${ALICE}/room/v1`)], 1_000_000n)) }));
    assert.equal(good.status, 200);
    assert.equal(got.length, before + 1);
  });

  it("limits transactions per client", async () => {
    const t = b64(tx([call(ALICE, "gno.land/r/nym-warren001/world/v1", "Do", ["look"])], 1_000_000n));
    let limited: Res | null = null;
    for (let i = 0; i < 6 && limited === null; i++) {
      const r = await http("POST", "/", rpcBody("broadcast_tx_sync", { tx: t }));
      if (r.status === 429) limited = r;
    }
    assert.ok(limited, "a client sending transactions without pause is limited");
    assert.ok(Number(limited.headers["retry-after"]) >= 1);
  });

  it("refuses a body over the limit", async () => {
    const r = await http("POST", "/", rpcBody("status", { heightGte: "1".repeat(5000) }));
    assert.equal(r.status, 413);
  });

  it("answers CORS preflights for the RPC and the faucet only", async () => {
    const r = await http("OPTIONS", "/");
    assert.equal(r.status, 204);
    assert.equal(r.headers["access-control-allow-origin"], "*");
    assert.equal(r.headers["access-control-expose-headers"], "Retry-After");
    assert.equal((await http("OPTIONS", "/unsafe_flush_mempool")).status, 404);
  });

  it("answers 503 to RPC while the chain is reset, and serves the page", async () => {
    phase = "resetting";
    const before = got.length;
    const r = await http("POST", "/", rpcBody("status"));
    assert.equal(r.status, 503);
    assert.equal(got.length, before);
    assert.equal((await http("GET", "/")).status, 200);
    phase = "up";
  });

  it("takes a faucet request as JSON or as a form", async () => {
    const j = await http("POST", "/faucet", JSON.stringify({ address: ALICE }), { accept: "application/json" });
    assert.equal(j.status, 200);
    assert.equal((JSON.parse(j.text) as { ok: boolean }).ok, true);
    const f = await http("POST", "/faucet", `address=${ALICE}`, { "content-type": "application/x-www-form-urlencoded" });
    assert.equal(f.status, 200);
    assert.match(f.text, /Sent\./u);
    assert.match(String(f.headers["content-security-policy"]), /default-src 'none'/u);
    assert.deepEqual(drips.slice(-2), [ALICE, ALICE]);
  });
});

describe("the proxy's limits", () => {
  it("runs at most two of a client's code-running queries at once, queues the rest, and passes other reads meanwhile", async () => {
    const before = got.length;
    maxRunning = 0;
    const started = Date.now();
    const rs = await Promise.all([1, 2, 3, 4, 5].map(async (i) => http("POST", "/", qeval(i))));
    assert.deepEqual(rs.map((r) => r.status), [200, 200, 200, 200, 200]);
    assert.equal(maxRunning, 2);
    assert.ok(Date.now() - started >= 900, "three rounds of two");
    assert.equal(got.length, before + 5);
    const [q, s] = await Promise.all([http("POST", "/", qeval(6)), http("POST", "/", rpcBody("status"))]);
    assert.equal(q.status, 200);
    assert.equal(s.status, 200);
  });

  it("refuses a batch of more than four code-running queries", async () => {
    const before = got.length;
    const r = await http("POST", "/", `[${[1, 2, 3, 4, 5].map((i) => qeval(i)).join(",")}]`);
    assert.equal(r.status, 400);
    assert.match(r.text, /at most 4 code-running/u);
    assert.equal(got.length, before);
  });

  it("counts a request whose body is still arriving as in flight", async () => {
    const held = Array.from({ length: DEFAULT_LIMITS.inflightPerClient }, () => {
      const r = request({ host: "127.0.0.1", port, method: "POST", path: "/", headers: { "content-type": "application/json", "content-length": "100" } });
      r.on("error", () => undefined);
      r.flushHeaders();
      return r;
    });
    await new Promise((r) => setTimeout(r, 100));
    const r = await http("POST", "/", rpcBody("status"));
    assert.equal(r.status, 429);
    assert.match(r.text, /in flight/u);
    for (const h of held) h.destroy();
    await new Promise((r) => setTimeout(r, 100));
    assert.equal((await http("POST", "/", rpcBody("status"))).status, 200);
  });

  it("answers 413 to a chunked body over the limit, and keeps none of it", async () => {
    const before = got.length;
    const status = await new Promise<number>((ok, fail) => {
      const r = request({ host: "127.0.0.1", port, method: "POST", path: "/", headers: { "content-type": "application/json" } }, (res) => {
        res.resume();
        ok(res.statusCode ?? 0);
        r.destroy();
      });
      r.on("error", fail);
      r.write(`{"jsonrpc":"2.0","id":1,"method":"status","params":{"heightGte":"${"1".repeat(3000)}`);
      setTimeout(() => { r.write("1".repeat(3000)); }, 20);
    });
    assert.equal(status, 413);
    assert.equal(got.length, before);
  });
});

describe("the faucet's callers", () => {
  it("refuses a form another site's page posts", async () => {
    const before = drips.length;
    for (const headers of [
      { origin: "https://evil.example", "content-type": "application/x-www-form-urlencoded" },
      { origin: "null", "content-type": "application/x-www-form-urlencoded" },
      { "sec-fetch-site": "cross-site", "content-type": "application/x-www-form-urlencoded" },
    ]) {
      const r = await http("POST", "/faucet", `address=${ALICE}`, headers);
      assert.equal(r.status, 403, JSON.stringify(headers));
      assert.equal(r.headers["access-control-allow-origin"], undefined);
    }
    const j = await http("POST", "/faucet", JSON.stringify({ address: ALICE }), { origin: "https://evil.example" });
    assert.equal(j.status, 403);
    assert.equal(drips.length, before);
  });

  it("takes the sandbox's own page, programs and the listed origins", async () => {
    const before = drips.length;
    const own = await http("POST", "/faucet", `address=${ALICE}`, { origin: `https://127.0.0.1:${String(port)}`, "content-type": "application/x-www-form-urlencoded", "sec-fetch-site": "same-origin" });
    assert.equal(own.status, 200);
    const web = await http("POST", "/faucet", JSON.stringify({ address: ALICE }), { origin: "https://web.example" });
    assert.equal(web.status, 200);
    assert.equal(web.headers["access-control-allow-origin"], "https://web.example");
    // the web client reads a 429's Retry-After across origins
    assert.equal(web.headers["access-control-expose-headers"], "Retry-After");
    const program = await http("POST", "/faucet", JSON.stringify({ address: ALICE }));
    assert.equal(program.status, 200);
    assert.equal(drips.length, before + 3);
  });

  it("answers a faucet preflight only for a listed origin", async () => {
    const listed = await http("OPTIONS", "/faucet", undefined, { origin: "https://web.example" });
    assert.equal(listed.headers["access-control-allow-origin"], "https://web.example");
    const other = await http("OPTIONS", "/faucet", undefined, { origin: "https://evil.example" });
    assert.equal(other.headers["access-control-allow-origin"], undefined);
  });
});
