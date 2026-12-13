// The mock wallet's other half: a Playwright binding that signs the page's
// world calls with gnokey as a seeded player on the local dev chain, and
// hands back what the chain said in the chain's own shapes (gnokey's
// simulation events; the `tx` RPC result's Data and Events), so the page's
// real parsing runs on them. Local chains only.

import type { Page } from "@playwright/test";
import { type ChainEnv, WORLD, call, txByHash } from "./chain.ts";

export interface MockPlayer { readonly key: string; readonly address: string }

interface CallValue { caller: string; send: string; max_deposit: string; pkg_path: string; func: string; args: string[] }
interface Msg { type: string; value: CallValue }

type Sim = { ok: true; gasUsed: string; events: unknown } | { ok: false; errorType: string | null; log: string };
type Tx =
  | { ok: true; hash: string; height: number; data: string; events: unknown; gasUsed: string; gasWanted: string }
  | { ok: false; errorType: string | null; log: string };

function refuse(log: string): { ok: false; errorType: string | null; log: string } {
  const type = /out of gas/i.test(log) ? "/std.OutOfGasError" : /insufficient fee/i.test(log) ? "/std.InsufficientFeeError" : null;
  return { ok: false, errorType: type, log };
}

function check(player: MockPlayer, msg: Msg): string | null {
  if (msg.type !== "/vm.m_call") return "the mock signs world calls only";
  if (msg.value.pkg_path !== WORLD) return "the mock signs world calls only";
  if (msg.value.caller !== player.address) return "caller is not the mock player";
  return null;
}

function eventsOf(out: string): unknown {
  const line = /^EVENTS:\s+(.*)$/m.exec(out)?.[1] ?? "[]";
  try {
    return JSON.parse(line) as unknown;
  } catch {
    return [];
  }
}

export interface MockLog { readonly simulated: string[]; readonly sent: string[] }

/** Install window.__warrenMock in every page of this context before any script runs. */
export async function installMockWallet(page: Page, env: ChainEnv, player: MockPlayer): Promise<MockLog> {
  const log: MockLog = { simulated: [], sent: [] };
  await page.exposeFunction("__warrenMockBridge", async (op: string, payload: string): Promise<string> => {
    if (op === "account") return JSON.stringify({ address: player.address });
    const { msg, gasWanted, memo } = JSON.parse(payload) as { msg: Msg; gasWanted?: string; memo?: string };
    const bad = check(player, msg);
    if (bad !== null) return JSON.stringify(refuse(bad));
    const v = msg.value;
    const opts = { maxDeposit: v.max_deposit, ...(v.send !== "" ? { send: v.send } : {}) };
    if (op === "simulate") {
      log.simulated.push(`${v.func}(${v.args.join(", ")})`);
      const r = await call(env, player.key, v.func, v.args, { ...opts, simulateOnly: true, gas: 100_000_000 });
      const sim: Sim = r.ok ? { ok: true, gasUsed: String(r.gasUsed), events: eventsOf(r.out) } : refuse(r.out);
      return JSON.stringify(sim);
    }
    log.sent.push(`${v.func}(${v.args.join(", ")})${memo ? ` ${memo}` : ""}`);
    const r = await call(env, player.key, v.func, v.args, { ...opts, gas: Number(gasWanted ?? "50000000") });
    if (!r.ok || r.hash === "") return JSON.stringify(refuse(r.out) satisfies Tx);
    const t = (await txByHash(env.rpc, r.hash)) as {
      height: string;
      tx_result: { ResponseBase: { Data: string | null; Events: unknown }; GasUsed: string; GasWanted: string };
    };
    const tx: Tx = {
      ok: true, hash: r.hash, height: Number(t.height),
      data: t.tx_result.ResponseBase.Data ?? "", events: t.tx_result.ResponseBase.Events ?? [],
      gasUsed: t.tx_result.GasUsed, gasWanted: t.tx_result.GasWanted,
    };
    return JSON.stringify(tx);
  });
  await page.addInitScript(() => {
    type Bridge = (op: string, payload: string) => Promise<string>;
    const w = window as unknown as { __warrenMockBridge: Bridge; __warrenMock?: unknown };
    const ask = async (op: string, payload: unknown): Promise<unknown> => JSON.parse(await w.__warrenMockBridge(op, JSON.stringify(payload))) as unknown;
    w.__warrenMock = {
      account: () => ask("account", {}),
      simulate: (msg: unknown) => ask("simulate", { msg }),
      send: (msg: unknown, gasWanted: string, memo: string) => ask("send", { msg, gasWanted, memo }),
    };
  });
  return log;
}
