// A tiny, dependency-free JSON-RPC reader (docs/design-web.md §3.4): enough
// for ghosts, who never load the chain libraries.

export class ReadError extends Error {
  override readonly name = "ReadError";
  /** The ABCI error's @type, e.g. "/vm.InvalidPkgPathError"; "" for transport failures. */
  readonly type: string;
  readonly log: string;
  readonly transport: boolean;
  constructor(message: string, type: string, log: string, transport: boolean) {
    super(message);
    this.type = type;
    this.log = log;
    this.transport = transport;
  }
  /** The world realm is not on this network (package not found). */
  get notDeployed(): boolean {
    return this.type === "/vm.InvalidPkgPathError" || this.log.includes("package not found");
  }
}

export interface AbciResult {
  readonly data: Uint8Array;
  readonly height: number;
}

export interface RpcOptions {
  readonly timeoutMs?: number;
  readonly fetch?: typeof fetch;
  /** Backoffs between retries of a transport failure, in ms. */
  readonly retries?: readonly number[];
  readonly sleep?: (ms: number) => Promise<void>;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function b64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function unb64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export interface Rpc {
  abciQuery(path: string, data: Uint8Array): Promise<AbciResult>;
}

let nextId = 1;

export function createRpc(url: string, opts: RpcOptions = {}): Rpc {
  // A dead node is said within seconds (A4): two quick retries, a 6 s timeout each.
  const timeoutMs = opts.timeoutMs ?? 6_000;
  const doFetch = opts.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const retries = opts.retries ?? [400, 1200];
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  async function once(path: string, data: Uint8Array): Promise<AbciResult> {
    const ctl = new AbortController();
    const timer = setTimeout(() => { ctl.abort(); }, timeoutMs);
    let body: unknown;
    try {
      const res = await doFetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method: "abci_query", params: { path, data: b64(data) } }),
        signal: ctl.signal,
      });
      if (!res.ok) throw new ReadError(`HTTP ${String(res.status)}`, "", "", true);
      body = await res.json();
    } catch (e) {
      if (e instanceof ReadError) throw e;
      throw new ReadError(e instanceof Error ? e.message : "network error", "", "", true);
    } finally {
      clearTimeout(timer);
    }
    const result = isRecord(body) ? body["result"] : undefined;
    const response = isRecord(result) ? result["response"] : undefined;
    const base = isRecord(response) ? response["ResponseBase"] : undefined;
    if (!isRecord(base)) {
      const err = isRecord(body) ? body["error"] : undefined;
      throw new ReadError(`bad RPC response${err ? `: ${JSON.stringify(err).slice(0, 200)}` : ""}`, "", "", false);
    }
    const log = typeof base["Log"] === "string" ? base["Log"] : "";
    if (base["Error"] !== null && base["Error"] !== undefined) {
      const t = isRecord(base["Error"]) && typeof base["Error"]["@type"] === "string" ? base["Error"]["@type"] : "";
      throw new ReadError(`query failed${t ? ` (${t})` : ""}`, t, log, false);
    }
    const dataB64 = typeof base["Data"] === "string" ? base["Data"] : "";
    const h = isRecord(response) ? response["Height"] : undefined;
    const height = typeof h === "number" ? h : typeof h === "string" && /^\d+$/.test(h) ? Number(h) : 0;
    return { data: unb64(dataB64), height };
  }

  return {
    async abciQuery(path, data) {
      for (let attempt = 0; ; attempt++) {
        try {
          return await once(path, data);
        } catch (e) {
          const wait = retries.at(attempt);
          if (!(e instanceof ReadError) || !e.transport || wait === undefined) throw e;
          await sleep(wait);
        }
      }
    },
  };
}
