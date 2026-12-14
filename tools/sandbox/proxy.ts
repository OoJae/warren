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
// for the faucet, a cap on requests in flight (bodies being read included),
// per client and in all, and a smaller one on requests that run code on the
// node (vm/qeval, vm/qeval_json, vm/qrender, .app/simulate), over which a
// client's further ones wait for its earlier ones. A request is charged one
// read and takes its slot before its body is read.
//
// The faucet takes requests from the sandbox's own page, from programs
// (no Origin header) and from the origins in faucetOrigins, and refuses a
// request another site's page makes a visitor's browser send: such a page
// could otherwise take every drip its visitors' addresses are allowed.

import { Agent, type IncomingMessage, type Server, type ServerResponse, createServer, request } from "node:http";
import { Buckets, type BucketSpec, clientOf, isLoopback } from "./ratelimit.ts";
import { type FilterOptions, errorBody, filterBody } from "./rpcfilter.ts";
import type { DripResult } from "./faucet.ts";

export type Phase = "starting" | "up" | "resetting" | "failed";

export interface ProxyLimits {
  readonly reads: BucketSpec;
  readonly writes: BucketSpec;
  readonly faucet: BucketSpec;
  readonly inflightPerClient: number;
  readonly inflightTotal: number;
  /** requests holding a code-running query, at the node at once; a client's further ones wait their turn */
  readonly heavyPerClient: number;
  readonly heavyTotal: number;
}

export const DEFAULT_LIMITS: ProxyLimits = {
  reads: { rate: 20, burst: 60 },
  writes: { rate: 0.5, burst: 10 },
  faucet: { rate: 0.2, burst: 3 },
  inflightPerClient: 8,
  inflightTotal: 256,
  heavyPerClient: 2,
  heavyTotal: 32,
};

export interface ProxyOptions {
  readonly upstreamPort: number;
  readonly filter: FilterOptions;
  readonly limits: ProxyLimits;
  readonly maxBodyBytes: number;
  readonly trustProxy: boolean;
  /** Access-Control-Allow-Origin for the RPC */
  readonly corsOrigin: string;
  /** other sites' origins whose pages may call the faucet (the web client's) */
  readonly faucetOrigins: readonly string[];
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

/** Reads a body of at most `max` bytes; past that it keeps nothing more that arrives and fails with TooLarge. */
function readBody(req: IncomingMessage, max: number): Promise<string> {
  return new Promise((ok, fail) => {
    const declared = Number(req.headers["content-length"] ?? "0");
    if (declared > max) {
      fail(new TooLarge());
      return;
    }
    const chunks: Buffer[] = [];
    let n = 0;
    let over = false;
    req.on("data", (c: Buffer) => {
      if (over) return;
      n += c.length;
      if (n > max) {
        over = true;
        chunks.length = 0;
        fail(new TooLarge());
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => { ok(Buffer.concat(chunks).toString("utf8")); });
    req.on("error", fail);
  });
}

/**
 * Slots per key, where a request over its key's share waits for one of its
 * key's own slots, in order, instead of being refused; refused only when
 * every slot is taken. For code-running queries: a page that loads five
 * reads at once gets all five answered a few milliseconds apart, and a
 * client sending expensive queries gets only its share of the cores.
 */
class Turns {
  private readonly held = new Map<string, number>();
  private readonly waiting = new Map<string, (() => void)[]>();
  private readonly perKey: number;
  private readonly all: number;
  private total = 0;

  constructor(perKey: number, all: number) {
    this.perKey = perKey;
    this.all = all;
  }

  /** True once `key` holds a slot; false at once when every slot is taken. */
  async take(key: string): Promise<boolean> {
    const m = this.held.get(key) ?? 0;
    if (m < this.perKey) {
      if (this.total >= this.all) return false;
      this.held.set(key, m + 1);
      this.total++;
      return true;
    }
    await new Promise<void>((ok) => {
      const q = this.waiting.get(key) ?? [];
      q.push(ok);
      this.waiting.set(key, q);
    });
    // give() handed over a slot its key held
    return true;
  }

  give(key: string): void {
    const q = this.waiting.get(key);
    const next = q?.shift();
    if (q?.length === 0) this.waiting.delete(key);
    if (next !== undefined) {
      next();
      return;
    }
    const m = (this.held.get(key) ?? 1) - 1;
    if (m <= 0) this.held.delete(key);
    else this.held.set(key, m);
    this.total--;
  }
}

/** Counts per key, for requests in flight. */
class Slots {
  private readonly held = new Map<string, number>();
  total = 0;

  mine(key: string): number {
    return this.held.get(key) ?? 0;
  }

  take(key: string, perKey: number, all: number): boolean {
    const m = this.mine(key);
    if (m >= perKey || this.total >= all) return false;
    this.held.set(key, m + 1);
    this.total++;
    return true;
  }

  give(key: string): void {
    const m = this.mine(key) - 1;
    if (m <= 0) this.held.delete(key);
    else this.held.set(key, m);
    this.total--;
  }
}

export function createProxy(o: ProxyOptions): Server {
  const reads = new Buckets(o.limits.reads);
  const writes = new Buckets(o.limits.writes);
  const faucetBuckets = new Buckets(o.limits.faucet);
  const inflight = new Slots();
  const heavy = new Turns(o.limits.heavyPerClient, o.limits.heavyTotal);
  const agent = new Agent({ keepAlive: true, maxSockets: 64 });
  let warnedNoXff = false;

  const cors = (res: ServerResponse, origin = o.corsOrigin): void => {
    res.setHeader("Access-Control-Allow-Origin", origin);
    // a page on another origin can read Retry-After (a 429's or a 503's wait) only if it is exposed
    res.setHeader("Access-Control-Expose-Headers", "Retry-After");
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
  /**
   * Answers a body over the limit. The rest of the body is read and thrown
   * away (closing at once would reset the connection under a client still
   * sending, and it would never see the 413), for at most 10 s after the
   * answer; then the connection is dropped.
   */
  const tooLarge = (req: IncomingMessage, res: ServerResponse, answer: (extra: Record<string, string>) => void): void => {
    res.on("finish", () => {
      if (req.complete) return;
      req.resume();
      const t = setTimeout(() => { req.destroy(); }, 10_000);
      t.unref();
      req.on("end", () => { clearTimeout(t); });
      req.on("close", () => { clearTimeout(t); });
    });
    answer({});
  };
  const hostOf = (req: IncomingMessage): string => {
    const host = (req.headers.host ?? "").toLowerCase();
    return /^[a-z0-9.:[\]-]{1,255}$/u.test(host) ? host : "localhost";
  };
  const publicUrl = (req: IncomingMessage): string => {
    const fp = req.headers["x-forwarded-proto"];
    const proto = o.trustProxy && isLoopback(req.socket.remoteAddress) && (fp === "https" || fp === "http") ? fp : "http";
    return `${proto}://${hostOf(req)}`;
  };
  /**
   * Who may ask the faucet: "" for the sandbox's own page and for programs
   * (no CORS header needed), an origin from faucetOrigins (echoed in the
   * CORS header), or null for another site's page.
   */
  const faucetOrigin = (req: IncomingMessage): string | null => {
    const origin = req.headers.origin;
    const site = req.headers["sec-fetch-site"];
    // a browser sends Origin with every cross-site POST; Sec-Fetch-Site, where it is sent, says the same
    if (origin === undefined) return site === undefined || site === "same-origin" || site === "none" ? "" : null;
    let host: string;
    try {
      host = new URL(origin).host;
    } catch {
      return null;
    }
    // the scheme is left out: behind a TLS terminator the page is https and this listener is not
    if (host === hostOf(req)) return "";
    return o.faucetOrigins.includes(origin) ? origin : null;
  };

  async function forward(res: ServerResponse, body: string, slow: boolean): Promise<void> {
    await new Promise<void>((finish) => {
      let finished = false;
      const end = (): void => {
        if (finished) return;
        finished = true;
        finish();
      };
      const up = request({
        host: "127.0.0.1", port: o.upstreamPort, method: "POST", path: "/", agent,
        headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(body)) },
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
      up.end(body);
    });
  }

  async function rpc(req: IncomingMessage, res: ServerResponse, client: string): Promise<void> {
    if (o.phase() !== "up") {
      rpcError(res, 503, null, -32000, "The sandbox is being reset or is starting; try again in a few minutes.", { "retry-after": "120" });
      return;
    }
    // one read and a slot before the body is read: reading bodies costs too
    const wait0 = reads.take(client);
    if (wait0 > 0) {
      rpcError(res, 429, null, -32000, `too many requests; try again in ${String(wait0)} s`, { "retry-after": String(wait0) });
      return;
    }
    if (!inflight.take(client, o.limits.inflightPerClient, o.limits.inflightTotal)) {
      rpcError(res, 429, null, -32000, "too many requests in flight; try again shortly", { "retry-after": "2" });
      return;
    }
    let heavySlot = false;
    try {
      let body: string;
      try {
        body = await readBody(req, o.maxBodyBytes);
      } catch (e) {
        if (e instanceof TooLarge) tooLarge(req, res, (extra) => { rpcError(res, 413, null, -32600, `a request is at most ${String(o.maxBodyBytes)} bytes here`, extra); });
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
      // the first read was charged above
      const waitR = nReads > 1 ? reads.take(client, nReads - 1) : 0;
      const waitW = waitR === 0 && nWrites > 0 ? writes.take(client, nWrites) : 0;
      if (waitR > 0 || waitW > 0) {
        const wait = Math.max(waitR, waitW);
        rpcError(res, 429, null, -32000, `too many ${waitW > 0 ? "transactions" : "requests"}; try again in ${String(wait)} s`, { "retry-after": String(wait) });
        return;
      }
      if (v.heavy > 0) {
        // over its share, a client waits for its own earlier queries; refused only when the node has all it takes
        if (!(await heavy.take(client))) {
          rpcError(res, 429, null, -32000, "the sandbox is running as many code-running queries (vm/qeval, vm/qrender, .app/simulate) as it takes; try again shortly", { "retry-after": "2" });
          return;
        }
        heavySlot = true;
        if (req.socket.destroyed) return;
      }
      await forward(res, v.body, v.methods.includes("broadcast_tx_commit"));
    } finally {
      inflight.give(client);
      if (heavySlot) heavy.give(client);
    }
  }

  async function faucet(req: IncomingMessage, res: ServerResponse, client: string): Promise<void> {
    const wantsJson = (req.headers["content-type"] ?? "").includes("application/json") || (req.headers.accept ?? "").includes("application/json");
    const origin = faucetOrigin(req);
    const answer = async (r: DripResult, extraHeaders: Record<string, string> = {}): Promise<void> => {
      if (origin !== null && origin !== "") cors(res, origin);
      const extra: Record<string, string> = { ...(r.retryAfterSec !== undefined ? { "retry-after": String(r.retryAfterSec) } : {}), ...extraHeaders };
      if (wantsJson) {
        send(res, r.status, "application/json", JSON.stringify({ ok: r.ok, message: r.message, ...(r.hash ? { hash: r.hash } : {}), ...(r.ugnot ? { ugnot: r.ugnot } : {}) }), extra);
      } else {
        const text = r.ok ? `${r.message} Transaction ${r.hash ?? ""}.` : r.message;
        send(res, r.status, "text/html; charset=utf-8", await o.page(publicUrl(req), { ok: r.ok, text }), { "content-security-policy": HTML_CSP, ...extra });
      }
    };
    // charged first: every answer here may render the page, which reads the node
    const wait = faucetBuckets.take(client);
    if (wait > 0) {
      await answer({ ok: false, status: 429, message: `Too many faucet requests; try again in ${String(wait)} s.`, retryAfterSec: wait });
      return;
    }
    if (origin === null) {
      await answer({ ok: false, status: 403, message: "The faucet answers this sandbox's own page and programs, not a page on another site." });
      return;
    }
    if (!inflight.take(client, o.limits.inflightPerClient, o.limits.inflightTotal)) {
      await answer({ ok: false, status: 429, message: "Too many requests in flight; try again shortly.", retryAfterSec: 2 });
      return;
    }
    try {
      let body: string;
      try {
        body = await readBody(req, 2048);
      } catch (e) {
        if (e instanceof TooLarge) tooLarge(req, res, (extra) => { void answer({ ok: false, status: 413, message: "The request is too large." }, extra); });
        else await answer({ ok: false, status: 400, message: "Could not read the request." });
        return;
      }
      let address = "";
      if ((req.headers["content-type"] ?? "").includes("application/json")) {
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
    } finally {
      inflight.give(client);
    }
  }

  const server = createServer((req, res) => {
    const peer = req.socket.remoteAddress;
    if (o.trustProxy && !warnedNoXff && isLoopback(peer) && req.headers["x-forwarded-for"] === undefined) {
      warnedNoXff = true;
      o.log("proxy: SANDBOX_TRUST_PROXY is on but a local request came without X-Forwarded-For; such requests share one client's limits");
    }
    const client = clientOf(peer, req.headers["x-forwarded-for"], o.trustProxy);
    const url = req.url ?? "";
    const path = url.split("?")[0] ?? "";
    const method = req.method ?? "";
    const handle = async (): Promise<void> => {
      if (method === "OPTIONS" && (url === "/" || url === "/faucet")) {
        const preflight = { "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type", "access-control-max-age": "600" };
        if (url === "/") {
          cors(res);
          res.writeHead(204, preflight);
        } else {
          // only the listed origins are told they may call the faucet
          const origin = req.headers.origin;
          if (origin !== undefined && o.faucetOrigins.includes(origin)) {
            cors(res, origin);
            res.writeHead(204, preflight);
          } else {
            res.writeHead(204, { vary: "Origin" });
          }
        }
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
  // below the unit's LimitNOFILE, so the node's sockets and the log still open when it is full
  server.maxConnections = 4096;
  server.on("close", () => { agent.destroy(); });
  return server;
}
