// The sandbox's only public listener. It serves:
//
//   POST /         JSON-RPC, filtered (rpcfilter.ts), to the node on 127.0.0.1
//   POST /faucet   a drip (faucet.ts): JSON {"address"} or a form's address=
//   GET  /         the sandbox's page (page.ts)
//   GET  /health   JSON: phase, height, next reset
//   OPTIONS        CORS preflight for POST / and POST /faucet
//
// and refuses everything else, including the node's GET routes
// (/status, /unsafe_flush_mempool?...), POST to any other path, and
// websocket upgrades. Limits per client (ratelimit.ts): a token bucket for
// reads, a smaller one for transactions (broadcasts and simulations), one
// for the faucet, and a cap on requests in flight, per client and in all.

import { Agent, type IncomingMessage, type Server, type ServerResponse, createServer, request } from "node:http";
import { Buckets, type BucketSpec, clientOf } from "./ratelimit.ts";
import { type FilterOptions, errorBody, filterBody } from "./rpcfilter.ts";
import type { DripResult } from "./faucet.ts";

export type Phase = "starting" | "up" | "resetting" | "failed";

export interface ProxyLimits {
  readonly reads: BucketSpec;
  readonly writes: BucketSpec;
  readonly faucet: BucketSpec;
  readonly inflightPerClient: number;
  readonly inflightTotal: number;
}

export const DEFAULT_LIMITS: ProxyLimits = {
  reads: { rate: 20, burst: 60 },
  writes: { rate: 0.5, burst: 10 },
  faucet: { rate: 0.2, burst: 3 },
  inflightPerClient: 8,
  inflightTotal: 256,
};

export interface ProxyOptions {
  readonly upstreamPort: number;
  readonly filter: FilterOptions;
  readonly limits: ProxyLimits;
  readonly maxBodyBytes: number;
  readonly trustProxy: boolean;
  readonly corsOrigin: string;
  readonly phase: () => Phase;
  /** the page, given the URL the visitor reached and an optional faucet notice */
  readonly page: (publicUrl: string, notice?: { ok: boolean; text: string }) => Promise<string>;
  readonly health: () => Promise<Record<string, unknown>>;
  readonly drip: (address: string, client: string) => Promise<DripResult>;
  readonly log: (line: string) => void;
  /** request timeouts in ms */
  readonly commitTimeoutMs?: number;
  readonly readTimeoutMs?: number;
}

const HTML_CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

class TooLarge extends Error {}

function readBody(req: IncomingMessage, max: number): Promise<string> {
  return new Promise((ok, fail) => {
    const declared = Number(req.headers["content-length"] ?? "0");
    if (declared > max) {
      fail(new TooLarge());
      return;
    }
    const chunks: Buffer[] = [];
    let n = 0;
    req.on("data", (c: Buffer) => {
      n += c.length;
      if (n > max) {
        fail(new TooLarge());
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => { ok(Buffer.concat(chunks).toString("utf8")); });
    req.on("error", fail);
  });
}

export function createProxy(o: ProxyOptions): Server {
  const reads = new Buckets(o.limits.reads);
  const writes = new Buckets(o.limits.writes);
  const faucetBuckets = new Buckets(o.limits.faucet);
  const inflight = new Map<string, number>();
  let total = 0;
  const agent = new Agent({ keepAlive: true, maxSockets: 64 });

  const cors = (res: ServerResponse): void => {
    res.setHeader("Access-Control-Allow-Origin", o.corsOrigin);
    res.setHeader("Vary", "Origin");
  };
  const send = (res: ServerResponse, status: number, type: string, body: string, extra: Record<string, string> = {}): void => {
    res.writeHead(status, { "content-type": type, "x-content-type-options": "nosniff", "cache-control": "no-store", ...extra });
    res.end(body);
  };
  const rpcError = (res: ServerResponse, status: number, id: string | number | null, code: number, message: string, extra: Record<string, string> = {}): void => {
    cors(res);
    send(res, status, "application/json", errorBody(id, code, message), extra);
  };
  const publicUrl = (req: IncomingMessage): string => {
    const host = req.headers.host ?? "";
    const okHost = /^[A-Za-z0-9.:[\]-]{1,255}$/u.test(host) ? host : "localhost";
    const peer = req.socket.remoteAddress ?? "";
    const local = peer === "127.0.0.1" || peer === "::1" || peer === "::ffff:127.0.0.1";
    const fp = req.headers["x-forwarded-proto"];
    const proto = o.trustProxy && local && (fp === "https" || fp === "http") ? fp : "http";
    return `${proto}://${okHost}`;
  };

  async function rpc(req: IncomingMessage, res: ServerResponse, client: string): Promise<void> {
    if (o.phase() !== "up") {
      rpcError(res, 503, null, -32000, "The sandbox is being reset or is starting; try again in a few minutes.", { "retry-after": "120" });
      return;
    }
    let body: string;
    try {
      body = await readBody(req, o.maxBodyBytes);
    } catch (e) {
      if (e instanceof TooLarge) rpcError(res, 413, null, -32600, `a request is at most ${String(o.maxBodyBytes)} bytes here`);
      else rpcError(res, 400, null, -32600, "could not read the request");
      return;
    }
    const v = filterBody(body, o.filter);
    if (!v.ok) {
      rpcError(res, v.status, v.id, v.code, v.message);
      return;
    }
    const nReads = v.kinds.filter((k) => k === "read").length;
    const nWrites = v.kinds.length - nReads;
    const waitR = nReads > 0 ? reads.take(client, nReads) : 0;
    const waitW = waitR === 0 && nWrites > 0 ? writes.take(client, nWrites) : 0;
    if (waitR > 0 || waitW > 0) {
      const wait = Math.max(waitR, waitW);
      rpcError(res, 429, null, -32000, `too many ${waitW > 0 ? "transactions" : "requests"}; try again in ${String(wait)} s`, { "retry-after": String(wait) });
      return;
    }
    const mine = inflight.get(client) ?? 0;
    if (mine >= o.limits.inflightPerClient || total >= o.limits.inflightTotal) {
      rpcError(res, 429, null, -32000, "too many requests in flight; try again shortly", { "retry-after": "2" });
      return;
    }
    inflight.set(client, mine + 1);
    total++;
    const done = (): void => {
      const m = (inflight.get(client) ?? 1) - 1;
      if (m <= 0) inflight.delete(client);
      else inflight.set(client, m);
      total--;
    };
    const slow = v.methods.includes("broadcast_tx_commit");
    await new Promise<void>((finish) => {
      let finished = false;
      const end = (): void => {
        if (finished) return;
        finished = true;
        done();
        finish();
      };
      const up = request({
        host: "127.0.0.1", port: o.upstreamPort, method: "POST", path: "/", agent,
        headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(v.body)) },
        timeout: slow ? (o.commitTimeoutMs ?? 40_000) : (o.readTimeoutMs ?? 20_000),
      }, (ur) => {
        cors(res);
        res.writeHead(ur.statusCode ?? 502, { "content-type": ur.headers["content-type"] ?? "application/json", "x-content-type-options": "nosniff", "cache-control": "no-store" });
        ur.pipe(res);
        ur.on("end", end);
        ur.on("error", () => { res.destroy(); end(); });
      });
      up.on("timeout", () => { up.destroy(new Error("timeout")); });
      up.on("error", (e) => {
        if (!res.headersSent) rpcError(res, 502, null, -32000, `the node did not answer (${e.message})`);
        else res.destroy();
        end();
      });
      // a client that hangs up does not keep the node's request open
      res.on("close", () => {
        if (!res.writableFinished) up.destroy();
        end();
      });
      up.end(v.body);
    });
  }

  async function faucet(req: IncomingMessage, res: ServerResponse, client: string): Promise<void> {
    const wantsJson = (req.headers["content-type"] ?? "").includes("application/json") || (req.headers.accept ?? "").includes("application/json");
    const answer = async (r: DripResult): Promise<void> => {
      cors(res);
      const extra: Record<string, string> = r.retryAfterSec !== undefined ? { "retry-after": String(r.retryAfterSec) } : {};
      if (wantsJson) {
        send(res, r.status, "application/json", JSON.stringify({ ok: r.ok, message: r.message, ...(r.hash ? { hash: r.hash } : {}), ...(r.ugnot ? { ugnot: r.ugnot } : {}) }), extra);
      } else {
        const text = r.ok ? `${r.message} Transaction ${r.hash ?? ""}.` : r.message;
        send(res, r.status, "text/html; charset=utf-8", await o.page(publicUrl(req), { ok: r.ok, text }), { "content-security-policy": HTML_CSP, ...extra });
      }
    };
    const wait = faucetBuckets.take(client);
    if (wait > 0) {
      await answer({ ok: false, status: 429, message: `Too many faucet requests; try again in ${String(wait)} s.`, retryAfterSec: wait });
      return;
    }
    let body: string;
    try {
      body = await readBody(req, 2048);
    } catch {
      await answer({ ok: false, status: 413, message: "The request is too large." });
      return;
    }
    let address = "";
    if (wantsJson && (req.headers["content-type"] ?? "").includes("application/json")) {
      try {
        const j: unknown = JSON.parse(body);
        if (typeof j === "object" && j !== null && typeof (j as Record<string, unknown>)["address"] === "string") address = (j as Record<string, string>)["address"] ?? "";
      } catch {
        // answered below as a bad address
      }
    } else {
      address = new URLSearchParams(body).get("address") ?? "";
    }
    const r = await o.drip(address, client);
    o.log(`faucet: ${client} -> ${address.slice(0, 64)}: ${String(r.status)} ${r.ok ? r.hash ?? "" : r.message}`);
    await answer(r);
  }

  const server = createServer((req, res) => {
    const client = clientOf(req.socket.remoteAddress, req.headers["x-forwarded-for"], o.trustProxy);
    const url = req.url ?? "";
    const path = url.split("?")[0] ?? "";
    const method = req.method ?? "";
    const handle = async (): Promise<void> => {
      if (method === "OPTIONS" && (url === "/" || url === "/faucet")) {
        cors(res);
        res.writeHead(204, {
          "access-control-allow-methods": "POST, OPTIONS",
          "access-control-allow-headers": "content-type",
          "access-control-max-age": "600",
        });
        res.end();
        return;
      }
      if (method === "POST" && url === "/") return rpc(req, res, client);
      if (method === "POST" && url === "/faucet") return faucet(req, res, client);
      if ((method === "GET" || method === "HEAD") && (path === "/" || path === "/health")) {
        const wait = reads.take(client);
        if (wait > 0) {
          send(res, 429, "text/plain; charset=utf-8", "Too many requests.\n", { "retry-after": String(wait) });
          return;
        }
        if (path === "/health") {
          cors(res);
          send(res, 200, "application/json", JSON.stringify(await o.health()));
          return;
        }
        send(res, 200, "text/html; charset=utf-8", await o.page(publicUrl(req)), { "content-security-policy": HTML_CSP });
        return;
      }
      // the node's GET routes (/status, /unsafe_*?...), POST to any other path, anything else
      send(res, 404, "text/plain; charset=utf-8", "Not served by this sandbox. JSON-RPC is POST / only.\n");
    };
    handle().catch((e: unknown) => {
      o.log(`proxy: ${method} ${url.slice(0, 80)}: ${String(e).slice(0, 300)}`);
      if (!res.headersSent) send(res, 500, "text/plain; charset=utf-8", "Something went wrong.\n");
      else res.destroy();
    });
  });
  // no websockets: the node's /websocket would carry any method, unsafe ones included
  server.on("upgrade", (_req, socket) => {
    socket.end("HTTP/1.1 400 Bad Request\r\ncontent-type: text/plain\r\nconnection: close\r\n\r\nNo websockets here.\n");
  });
  server.headersTimeout = 15_000;
  server.requestTimeout = 60_000;
  server.keepAliveTimeout = 5_000;
  server.maxHeadersCount = 50;
  server.on("close", () => { agent.destroy(); });
  return server;
}
