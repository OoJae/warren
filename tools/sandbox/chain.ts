// The sandbox's own hands on its node: read-only JSON-RPC, and gnokey for
// the admin and faucet keys, always against the node on the local host
// (never through the public proxy). Keys live in the sandbox's state
// directory, each with the password in a 0600 file beside it; nothing here
// prints a password or a mnemonic.

import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";

export const WORLD = "gno.land/r/nym-warren001/world/v1";
export const STEWARDS = "gno.land/r/nym-warren001/stewards/v1";
/** gnodev's public test1 address, whose mnemonic is published: it must hold nothing and govern nothing here. */
export const TEST1 = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";

export interface RunResult {
  readonly code: number;
  readonly out: string;
}

export function run(cmd: string, args: readonly string[], stdin: string, timeoutMs = 120_000, env?: NodeJS.ProcessEnv): Promise<RunResult> {
  return new Promise((ok) => {
    const child = execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 16 << 20, ...(env ? { env } : {}) }, (err, stdout, stderr) => {
      const code = err ? (typeof err.code === "number" ? err.code : 1) : 0;
      ok({ code, out: `${stdout}${stderr}` });
    });
    child.stdin?.end(stdin);
  });
}

export async function rpcCall<T>(rpc: string, method: string, params: Record<string, unknown>, timeoutMs = 15_000): Promise<T> {
  const r = await fetch(rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const j = (await r.json()) as { result?: T; error?: unknown };
  if (j.error !== undefined || j.result === undefined) throw new Error(`rpc ${method}: ${JSON.stringify(j.error)}`);
  return j.result;
}

interface AbciResult { response: { ResponseBase: { Error: unknown; Data: string | null; Log: string } } }

/** The raw bytes an abci_query answers, or an error with the node's log. */
export async function abci(rpc: string, path: string, data = ""): Promise<string> {
  const r = await rpcCall<AbciResult>(rpc, "abci_query", { path, data: Buffer.from(data).toString("base64") });
  const rb = r.response.ResponseBase;
  if (rb.Error) throw new Error(rb.Log.slice(0, 300));
  return Buffer.from(rb.Data ?? "", "base64").toString();
}

/** The string a world read returns (vm/qeval_json). */
export async function qeval(rpc: string, expr: string, pkg = WORLD): Promise<string> {
  const j = JSON.parse(await abci(rpc, "vm/qeval_json", `${pkg}.${expr}`)) as { results: { V?: { value?: string } }[] };
  return j.results[0]?.V?.value ?? "";
}

/** An account's ugnot (0 when it has none). */
export async function balance(rpc: string, address: string): Promise<bigint> {
  const raw = await abci(rpc, `bank/balances/${address}`);
  const m = /"?(\d+)ugnot"?/u.exec(raw);
  return BigInt(m?.[1] ?? "0");
}

/** Waits until the node answers status. */
export async function waitForNode(rpc: string, timeoutMs = 120_000): Promise<number> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    try {
      const s = await rpcCall<{ sync_info: { latest_block_height: string } }>(rpc, "status", {}, 2_000);
      return Number(s.sync_info.latest_block_height);
    } catch {
      // not up yet
    }
    if (Date.now() > until) throw new Error(`no node answers at ${rpc}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

export interface TxResult {
  readonly ok: boolean;
  readonly hash: string;
  readonly height: number;
  readonly gasUsed: number;
  readonly out: string;
}

function parseTx(r: RunResult): TxResult {
  const ok = r.code === 0 && /^OK!/mu.test(r.out) && !r.out.includes("--= Error =--");
  return {
    ok,
    hash: /TX HASH:\s+(\S*)/u.exec(r.out)?.[1] ?? "",
    height: Number(/HEIGHT:\s+(\d+)/u.exec(r.out)?.[1] ?? "0"),
    gasUsed: Number(/GAS USED:\s+(\d+)/u.exec(r.out)?.[1] ?? "0"),
    out: r.out.replace(/^Enter password\.\n?/gmu, ""),
  };
}

/** gnokey with one key home, one chain and the node on the local host. */
export class Gnokey {
  readonly bin: string;
  readonly home: string;
  readonly chainId: string;
  readonly rpc: string;
  readonly passFile: string;

  constructor(o: { bin: string; home: string; chainId: string; rpc: string; passFile: string }) {
    this.bin = o.bin;
    this.home = o.home;
    this.chainId = o.chainId;
    this.rpc = o.rpc;
    this.passFile = o.passFile;
  }

  private async password(): Promise<string> {
    return (await readFile(this.passFile, "utf8")).trim();
  }

  /** name -> address of every key in the home. */
  async keys(): Promise<Map<string, string>> {
    const r = await run(this.bin, ["list", "-home", this.home], "");
    const out = new Map<string, string>();
    for (const m of r.out.matchAll(/^\d+\. (\S+) \([a-z]+\) - addr: (g1[a-z0-9]{38}) /gmu)) {
      if (m[1] !== undefined && m[2] !== undefined) out.set(m[1], m[2]);
    }
    return out;
  }

  /** A new key (its mnemonic is never shown: -nobackup); returns its address. */
  async addKey(name: string): Promise<string> {
    const pw = await this.password();
    const r = await run(this.bin, ["add", "-insecure-password-stdin", "-nobackup", "-home", this.home, name], `${pw}\n${pw}\n`);
    const m = /addr: (g1[a-z0-9]{38})/u.exec(r.out);
    if (r.code !== 0 || m?.[1] === undefined) throw new Error(`gnokey add ${name} failed (exit ${String(r.code)})`);
    return m[1];
  }

  private common(key: string): string[] {
    return ["-broadcast", "-chainid", this.chainId, "-remote", this.rpc.replace(/^https?:\/\//u, ""), "-insecure-password-stdin", "-home", this.home, key];
  }

  /** gas-fee for `gas` at the floor price (1 ugnot per 1000 gas), doubled for headroom. */
  private static fee(gas: number): string {
    return `${String(Math.ceil(gas / 1000) * 2)}ugnot`;
  }

  async send(key: string, to: string, ugnot: bigint): Promise<TxResult> {
    const gas = 2_000_000;
    return parseTx(await run(this.bin, [
      "maketx", "send", "-to", to, "-send", `${ugnot.toString()}ugnot`, "-gas-fee", Gnokey.fee(gas), "-gas-wanted", String(gas),
      ...this.common(key),
    ], `${await this.password()}\n`, 60_000));
  }

  async call(key: string, pkg: string, func: string, args: readonly string[], o: { gas?: number; maxDeposit?: string } = {}): Promise<TxResult> {
    const gas = o.gas ?? 40_000_000;
    return parseTx(await run(this.bin, [
      "maketx", "call", "-pkgpath", pkg, "-func", func, ...args.flatMap((a) => ["-args", a]),
      "-gas-fee", Gnokey.fee(gas), "-gas-wanted", String(gas), "-max-deposit", o.maxDeposit ?? "3000000ugnot",
      ...this.common(key),
    ], `${await this.password()}\n`, 60_000));
  }

  async addpkg(key: string, dir: string, pkgPath: string, o: { gas?: number; maxDeposit?: string } = {}): Promise<TxResult> {
    const gas = o.gas ?? 300_000_000;
    return parseTx(await run(this.bin, [
      "maketx", "addpkg", "-pkgpath", pkgPath, "-pkgdir", dir,
      "-gas-fee", Gnokey.fee(gas), "-gas-wanted", String(gas), "-max-deposit", o.maxDeposit ?? "5000000ugnot",
      ...this.common(key),
    ], `${await this.password()}\n`, 120_000));
  }
}

/** Runs one job at a time, in order: one key's transactions must not race for its sequence number. */
export class Serial {
  private tail: Promise<unknown> = Promise.resolve();
  private waiting = 0;

  get pending(): number {
    return this.waiting;
  }

  run<T>(job: () => Promise<T>): Promise<T> {
    this.waiting++;
    const next = this.tail.then(job, job);
    this.tail = next.then(
      () => { this.waiting--; },
      () => { this.waiting--; },
    );
    return next;
  }
}
