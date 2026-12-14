// Probes a running sandbox from outside, as a stranger would, and prints
// one line per check: the unsafe routes and everything else not served are
// refused in every form (JSON-RPC, batch, GET, other paths, websocket), a
// deploy under someone else's namespace is refused before the node sees it,
// an oversized body gets 413, another site's page cannot ask the faucet, and
// the reads a client needs are answered, under the chain id /health and the
// page name, which is this run's own (chainid.ts). With --node, it first shows that
// the node itself does serve an unsafe route (unsafe_flush_mempool, which
// only empties the mempool), so the refusals are the proxy's doing.
//
//   node tools/sandbox/smoke.ts http://127.0.0.1:8080 [--node http://127.0.0.1:26657]
//
// Exits 1 if any check fails. It sends two faucet requests, which give no
// drip (one from "another site", one for a reserved address) but count
// against this client's faucet limit; on a 429 it waits once and retries.

import { connect } from "node:net";
import { CHAIN_ID } from "./chainid.ts";
import { ALICE, addpkg, b64, tx } from "./test/txs.ts";

const args = process.argv.slice(2);
const base = (args[0] ?? "http://127.0.0.1:8080").replace(/\/$/u, "");
const nodeAt = args.indexOf("--node") >= 0 ? args[args.indexOf("--node") + 1] : undefined;
const TEST1 = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";

let failed = 0;
const check = (ok: boolean, what: string, got: string): void => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}: ${got}`);
};
const rpc = (method: string, params: Record<string, unknown> = {}, id: number | string = 1): string => JSON.stringify({ jsonrpc: "2.0", id, method, params });

async function post(path: string, body: string, headers: Record<string, string> = { "content-type": "application/json" }): Promise<{ status: number; text: string }> {
  const r = await fetch(`${base}${path}`, { method: "POST", headers, body });
  return { status: r.status, text: await r.text() };
}

/** A faucet request, waiting out this client's faucet limit once (a run sends two; runs in a row can pass it). */
async function faucet(body: string, headers: Record<string, string>): Promise<{ status: number; text: string }> {
  const r = await fetch(`${base}/faucet`, { method: "POST", headers, body });
  if (r.status !== 429 || !/Too many faucet requests/u.test(await r.clone().text())) return { status: r.status, text: await r.text() };
  await new Promise((ok) => setTimeout(ok, 1000 * Number(r.headers.get("retry-after") ?? "5")));
  return post("/faucet", body, headers);
}

/** A raw request line, so that paths are sent exactly as written. */
function raw(request: string): Promise<string> {
  const u = new URL(base);
  return new Promise((ok, fail) => {
    const s = connect(Number(u.port || "80"), u.hostname, () => { s.write(request); });
    let got = "";
    s.setTimeout(5_000, () => { s.destroy(); });
    s.on("data", (c: Buffer) => { got += c.toString(); });
    s.on("close", () => { ok(got); });
    s.on("error", fail);
  });
}
const statusOf = (response: string): string => /^HTTP\/1\.1 (\d{3})/u.exec(response)?.[1] ?? "none";

if (nodeAt !== undefined) {
  const r = await fetch(nodeAt, { method: "POST", headers: { "content-type": "application/json" }, body: rpc("unsafe_flush_mempool") });
  const text = await r.text();
  check(text.includes('"result"'), `the node itself serves unsafe_flush_mempool (${nodeAt})`, text.replace(/\s+/gu, " ").slice(0, 80));
}

const health = await fetch(`${base}/health`).then(async (r) => (await r.json()) as { phase?: string; height?: number; chainId?: string });
check(health.phase === "up", "GET /health", JSON.stringify(health).slice(0, 120));
const chainId = health.chainId ?? "";
check(CHAIN_ID.test(chainId) && /-\d{6}-\d{4}(?:-\d{1,2})?$/u.test(chainId), "/health names a run's chain id (<base>-yymmdd-hhmm)", chainId);
{
  const page = await fetch(`${base}/`).then((r) => r.text());
  check(page.includes(`<code>${chainId}</code>`) && page.includes(`-chainid ${chainId} `), "the page names the same chain id", chainId);
}

for (const m of ["unsafe_flush_mempool", "unsafe_start_cpu_profiler", "unsafe_stop_cpu_profiler", "unsafe_write_heap_profile", "genesis", "net_info", "validators", "dump_consensus_state", "consensus_state", "unconfirmed_txs", "num_unconfirmed_txs", "broadcast_tx_async", "abci_info", "commit", "subscribe"]) {
  const r = await post("/", rpc(m, m.includes("profile") ? { filename: "/tmp/sandbox-smoke" } : {}));
  check(r.status === 403, `POST / ${m}`, String(r.status));
}
{
  const r = await post("/", `[${rpc("status")},${rpc("unsafe_flush_mempool", {}, 2)}]`);
  check(r.status === 403 && r.text.includes("not served"), "a batch with an unsafe entry beside status", String(r.status));
  const d = await post("/", '{"jsonrpc":"2.0","id":1,"method":"status","method":"unsafe_flush_mempool","params":{}}');
  check(d.status === 403, "duplicate method keys", String(d.status));
  const n = await post("/", `[[${rpc("unsafe_flush_mempool")}]]`);
  check(n.status === 400, "a nested batch", String(n.status));
  const p = await post("/", JSON.stringify({ jsonrpc: "2.0", id: 1, method: "abci_query", params: { path: ".store/main/key", data: "" } }));
  check(p.status === 403, "abci_query on a store path", String(p.status));
}
for (const target of ["/unsafe_flush_mempool", "/unsafe_flush_mempool?x=1", "//unsafe_flush_mempool", "/./unsafe_flush_mempool", "/%75nsafe_flush_mempool", "/status", "/websocket", "/%2F", "http://127.0.0.1/unsafe_flush_mempool"]) {
  const g = await raw(`GET ${target} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
  const body = rpc("status");
  const p = await raw(`POST ${target} HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: ${String(body.length)}\r\nConnection: close\r\n\r\n${body}`);
  check(statusOf(g) === "404" && statusOf(p) === "404", `GET and POST ${target}`, `${statusOf(g)} ${statusOf(p)}`);
}
for (const m of ["PUT", "DELETE", "PATCH"]) {
  const r = await raw(`${m} / HTTP/1.1\r\nHost: x\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}`);
  check(statusOf(r) === "404", `${m} /`, statusOf(r));
}
{
  const ws = await raw("GET /websocket HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n");
  check(statusOf(ws) === "400", "a websocket upgrade", statusOf(ws));
}
{
  const t = b64(tx([addpkg(ALICE, "gno.land/r/nym-warren001/world/v2")], 1_000_000n));
  const r = await post("/", rpc("broadcast_tx_commit", { tx: t }));
  check(r.status === 200 && r.text.includes("under its deployer's address"), "a deploy under the Warren's namespace", r.text.slice(0, 100));
}
{
  const r = await post("/", rpc("status", { heightGte: "1".repeat(3_000_000) }));
  check(r.status === 413, "a 3 MB body", String(r.status));
}
{
  const r = await faucet(`address=${TEST1}`, { "content-type": "application/x-www-form-urlencoded", origin: "https://another-site.example" });
  check(r.status === 403, "a faucet form posted from another site's page", String(r.status));
}
{
  const r = await faucet(JSON.stringify({ address: TEST1 }), { "content-type": "application/json" });
  check(r.status === 403 && r.text.includes("not funded"), "a drip to gnodev's public test1", r.text.slice(0, 80));
}
{
  const s = await post("/", rpc("status"));
  const network = s.status === 200 ? (JSON.parse(s.text) as { result?: { node_info?: { network?: string } } }).result?.node_info?.network : undefined;
  check(network === chainId, "POST / status: the node runs under that chain id", `${String(s.status)} ${String(network)}`);
  const q = await post("/", JSON.stringify({ jsonrpc: "2.0", id: 2, method: "abci_query", params: { path: "vm/qeval", data: b64(Buffer.from("gno.land/r/nym-warren001/world/v1.WorldJSON()")) } }));
  check(q.status === 200 && q.text.includes("ResponseBase"), "abci_query vm/qeval WorldJSON()", String(q.status));
  const b = await post("/", JSON.stringify({ jsonrpc: "2.0", id: 3, method: "abci_query", params: { path: `bank/balances/${TEST1}`, data: "" } }));
  const data = /"Data":\s*"([^"]*)"/u.exec(b.text)?.[1] ?? "";
  check(Buffer.from(data, "base64").toString() === '"1ugnot"', "test1's balance", Buffer.from(data, "base64").toString());
}

console.log(failed === 0 ? "all checks passed" : `${String(failed)} check(s) failed`);
// not process.exit(), which can cut off output still on its way down a pipe
process.exitCode = failed === 0 ? 0 : 1;
