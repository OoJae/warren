// The dispenser's HTTP API (node:http, no framework):
//
//   POST /v1/pass    {"pub": "<base64 of a 33-byte secp256k1 public key>"}
//                    201 {"pass": Pass, "returnToken": "..."}: the pool granted that key a session.
//                    The browser made the key and keeps it; this service never sees a guest's secret.
//   POST /v1/return  {"id": "...", "token": "..."}: end a pass early. 200 {"returned": true}
//   GET  /v1/status  the float, the burn and how many passes are out (public numbers)
//   GET  /v1/pool    the public list of pool addresses, to subtract from usage counts
//
// Refusals are JSON {"error": code, "message": text} with 400, 403, 404,
// 409, 429 (with Retry-After) or 503. Logs name the route, the status and a
// prefix of the client's HMAC id; never an address, a body or a token.
//
// A pass costs the team money and its accounts are not users: this service
// is for the Onyx test network (config.ts refuses mainnet's chain id).

import { createServer, type IncomingMessage, type Server } from "node:http";
import { clientId } from "./limits.ts";
import { PoolError, type Log, type Pool } from "./pool.ts";

export interface ServerOptions {
  readonly allowOrigin: string;
  readonly trustHeader: string;
  readonly salt: string;
}

const MAX_BODY = 2048;

const STATUS: Readonly<Record<PoolError["code"], number>> = {
  "bad-key": 400, "key-used": 409, "rate-limited": 429, "has-pass": 429, banned: 403, "daily-limit": 503, "below-floor": 503,
  "pool-empty": 503, "not-found": 404, "bad-token": 403, busy: 503, chain: 503,
};

class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((ok, fail) => {
    if (Number(req.headers["content-length"] ?? "0") > MAX_BODY) {
      fail(new HttpError(413, "too-large", "The request body is too large."));
      req.resume();
      return;
    }
    let size = 0;
    const parts: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      // Past the limit the rest is read and dropped, so the answer still reaches the client.
      if (size <= MAX_BODY) parts.push(c);
    });
    req.on("end", () => {
      if (size > MAX_BODY) {
        fail(new HttpError(413, "too-large", "The request body is too large."));
        return;
      }
      try {
        ok(JSON.parse(Buffer.concat(parts).toString("utf8")));
      } catch {
        fail(new HttpError(400, "bad-json", "The body must be JSON."));
      }
    });
    req.on("error", fail);
  });
}

const str = (o: unknown, k: string): string => {
  const v = typeof o === "object" && o !== null ? (o as Record<string, unknown>)[k] : undefined;
  return typeof v === "string" ? v : "";
};

/**
 * The client's address: the trusted header's value when one is configured,
 * else the socket's. Of a list (x-forwarded-for, or a header sent twice) the
 * last entry is taken: the one the nearest proxy wrote. Earlier entries are
 * whatever the client sent, and would let one client pose as many.
 */
export function clientAddress(req: IncomingMessage, trustHeader: string): string {
  if (trustHeader !== "") {
    const h = req.headers[trustHeader];
    const v = (Array.isArray(h) ? h.join(",") : h) ?? "";
    const last = v.split(",").map((x) => x.trim()).filter((x) => x !== "").at(-1) ?? "";
    if (last !== "") return last;
  }
  return req.socket.remoteAddress ?? "unknown";
}

/** How long one answer to GET /v1/status is reused: it costs about two RPC reads per account. */
export const STATUS_REUSE_MS = 10_000;

export function dispenser(pool: Pool, o: ServerOptions, log: Log): Server {
  let status: { at: number; body: Promise<unknown> } | null = null;
  const publicStatus = async (): Promise<unknown> => {
    const r = await pool.report();
    return {
      chainId: r.chainId, world: r.world, kind: r.kind, start: r.start, capUgnot: r.capUgnot, ttlSec: r.ttlSec, floorUgnot: r.floorUgnot,
      floatUgnot: r.floatUgnot, belowFloor: r.belowFloor, drawnUgnot: r.drawnUgnot, burn: r.burn, passes: r.passes, watch: r.watch,
    };
  };

  async function route(req: IncomingMessage, client: string): Promise<{ status: number; body: unknown; headers?: Record<string, string> }> {
    const path = (req.url ?? "/").split("?")[0] ?? "/";
    if (req.method === "POST" && path === "/v1/pass") {
      if (!(req.headers["content-type"] ?? "").startsWith("application/json")) throw new HttpError(415, "bad-type", "Send JSON.");
      const pubB64 = str(await readBody(req), "pub");
      const pub = /^[A-Za-z0-9+/_-]{44}$/u.test(pubB64) ? Uint8Array.from(Buffer.from(pubB64, "base64")) : new Uint8Array();
      const issued = await pool.issue({ pub, client, source: "dispenser" });
      return { status: 201, body: issued };
    }
    if (req.method === "POST" && path === "/v1/return") {
      if (!(req.headers["content-type"] ?? "").startsWith("application/json")) throw new HttpError(415, "bad-type", "Send JSON.");
      const b = await readBody(req);
      const closed = await pool.giveBack(str(b, "id"), str(b, "token"));
      return { status: 200, body: { returned: true, burnUgnot: closed?.burn ?? "" } };
    }
    if (req.method === "GET" && path === "/v1/status") {
      // Many callers share one report, so the endpoint cannot be used to flood the RPC.
      const now = Date.now();
      if (status === null || now - status.at >= STATUS_REUSE_MS) {
        const body = publicStatus();
        status = { at: now, body };
        body.catch(() => { if (status?.body === body) status = null; });
      }
      return { status: 200, body: await status.body };
    }
    if (req.method === "GET" && path === "/v1/pool") return { status: 200, body: pool.publicList() };
    throw new HttpError(404, "not-found", "No such route.");
  }

  return createServer((req, res) => {
    const client = clientId(o.salt, clientAddress(req, o.trustHeader));
    const headers: Record<string, string> = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" };
    if (o.allowOrigin !== "") {
      headers["access-control-allow-origin"] = o.allowOrigin;
      headers["vary"] = "Origin";
    }
    if (req.method === "OPTIONS") {
      res.writeHead(204, { ...headers, "access-control-allow-methods": "GET, POST", "access-control-allow-headers": "content-type", "access-control-max-age": "600" });
      res.end();
      return;
    }
    const send = (status: number, body: unknown, extra: Record<string, string> = {}): void => {
      res.writeHead(status, { ...headers, ...extra });
      res.end(JSON.stringify(body));
      log(`${req.method ?? "?"} ${(req.url ?? "").split("?")[0] ?? ""} ${String(status)} client ${client.slice(0, 8)}`);
    };
    route(req, client).then(
      (r) => { send(r.status, r.body, r.headers); },
      (e: unknown) => {
        if (e instanceof PoolError) {
          send(STATUS[e.code], { error: e.code, message: e.message }, e.retryAfterSec > 0 ? { "retry-after": String(e.retryAfterSec) } : {});
        } else if (e instanceof HttpError) {
          send(e.status, { error: e.code, message: e.message });
        } else {
          log(`error: ${e instanceof Error ? e.message : String(e)}`);
          send(500, { error: "internal", message: "Something went wrong." });
        }
      },
    );
  });
}
