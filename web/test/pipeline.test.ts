import { describe, expect, it, vi } from "vitest";
import {
  type AdenaMessage, type Simulation, type TxOutcome, WarrenTxError, mapChainError,
} from "@warren/session-signer/core";
import { route, runCommand } from "../src/command/pipeline.ts";
import { parse } from "../src/command/grammar.ts";
import { QueueFullError, createQueue } from "../src/command/queue.ts";
import { MockWallet, type MockTransport } from "../src/wallet/mock.ts";
import type { CommandSigner, PlayPort } from "../src/wallet/types.ts";
import { WORLD, fixtureJSON } from "./helpers.ts";

/** A world panic as the VM logs it: the message, then a trace whose first realm frame is the world's. */
function worldPanic(m: string): string {
  return `--= Error =--\nData: errors.FmtError{format:${JSON.stringify(m)}}\nMsg Traces:\n    0  gno/tm2/pkg/errors/errors.go:103 - VM panic: ${m}\nStacktrace:\npanic: ${m}\n`
    + "(*gno.land/r/nym-warren001/world/v1.turn).dispatch at gno.land/r/nym-warren001/world/v1/do.gno:110\nDo at gno.land/r/nym-warren001/world/v1/do.gno:57\n\n";
}

const ME = "g1jnj4szyt9tyk2k6y8k3q6u0aw3l84qqzqmfgn5";

function outcome(returns: string[]): TxOutcome {
  return { hash: "h", height: 5, returns, events: [], gasUsed: 1_000_000n, gasWanted: 2_000_000n, feeUgnot: 2000n, depositUgnot: 0n };
}

function signer(route: "session" | "master", o: { sim?: () => Promise<Simulation>; send?: (sim: Simulation) => Promise<TxOutcome> } = {}): CommandSigner & { simulated: AdenaMessage[]; sent: { msg: AdenaMessage; sim: Simulation }[] } {
  const simulated: AdenaMessage[] = [];
  const sent: { msg: AdenaMessage; sim: Simulation }[] = [];
  return {
    route, label: route, asks: route === "master", simulated, sent,
    simulate: (msg) => { simulated.push(msg); return o.sim ? o.sim() : Promise.resolve({ gasUsed: 4_000_000n, events: [], depositUgnot: 0n }); },
    send: (msg, sim) => { sent.push({ msg, sim }); return o.send ? o.send(sim) : Promise.resolve(outcome(["You say: hi"])); },
  };
}

function port(wallet: CommandSigner, session: CommandSigner | null = null, mode: PlayPort["mode"] = session ? "session" : "wallet"): PlayPort {
  return { mode, master: ME, session, wallet, allowanceLeft: () => null };
}

const deps = (p: PlayPort, confirm = true): Parameters<typeof runCommand>[1] => ({
  port: p, worldPath: WORLD, confirmDeposit: () => Promise.resolve(confirm), now: () => 0,
});

describe("routing (§3.8 step 2)", () => {
  it("sends give and drop with the main key, the rest with the session", () => {
    const w = signer("master"), s = signer("session");
    expect(route(parse("give feather to bob"), port(w, s)).kind).toBe("master");
    expect(route(parse("drop feather"), port(w, s)).why).toMatch(/main key/);
    expect(route(parse("look"), port(w, s)).kind).toBe("session");
    expect(route(parse("look"), port(w)).kind).toBe("master");
    expect(route(parse("join ada"), port(w, s)).kind).toBe("master");
  });

  it("does not fall back to one approval per command when a session lapses", async () => {
    const w = signer("master");
    const lapsed = port(w, null, "session");
    expect(route(parse("look"), lapsed).signer).toBeNull();
    // give still goes to the wallet, with its reason
    expect(route(parse("give feather to bob"), lapsed).signer).toBe(w);
    const r = await runCommand("look", deps(lapsed));
    expect(r.refusal?.code).toBe("session-missing");
    expect(r.refusal?.action).toBe("renew");
    expect(w.simulated).toHaveLength(0);
    expect(w.sent).toHaveLength(0);
  });

  it("plays through the master key without a session (burner, wallet mode)", () => {
    const w = signer("master");
    expect(route(parse("look"), port(w, null, "burner")).signer).toBe(w);
    expect(route(parse("look"), port(w, null, "wallet")).signer).toBe(w);
    expect(route(parse("drop feather"), port(w, null, "burner")).why).toBeNull();
  });
});

describe("runCommand", () => {
  it("simulates, then sends one Do with that simulation", async () => {
    const s = signer("session"), w = signer("master");
    const r = await runCommand("say hi", deps(port(w, s)));
    expect(r.lines).toEqual(["You say: hi"]);
    expect(r.route).toBe("session");
    expect(s.sent).toHaveLength(1);
    expect(s.sent[0]?.sim.gasUsed).toBe(4_000_000n);
    expect(s.sent[0]?.msg.value).toMatchObject({ caller: ME, func: "Do", args: ["say hi"], pkg_path: WORLD, max_deposit: "500000ugnot", send: "" });
    expect(w.sent).toHaveLength(0);
  });

  it("calls Join for join <name>", async () => {
    const w = signer("master");
    await runCommand("join ada", deps(port(w)));
    expect(w.sent[0]?.msg.value).toMatchObject({ func: "Join", args: ["ada"] });
  });

  it("returns a refusal at simulation and broadcasts nothing", async () => {
    const log = worldPanic("warren: You can't do that here.");
    const s = signer("session", { sim: () => Promise.reject(mapChainError(null, log)) });
    const r = await runCommand("pull lever", deps(port(signer("master"), s)));
    expect(r.outcome).toBeNull();
    expect(r.refusal?.code).toBe("world-refusal");
    expect(r.refusal?.message).toBe("You can't do that here.");
    expect(s.sent).toHaveLength(0);
  });

  it("asks before a large deposit, and sends nothing when declined", async () => {
    const s = signer("session", { sim: () => Promise.resolve({ gasUsed: 3_000_000n, events: [{ kind: "deposit", bytes: 4000, ugnot: 400_000n, pkgPath: "gno.land/r/x/y" }], depositUgnot: 400_000n }) });
    const confirm = vi.fn(() => Promise.resolve(false));
    const r = await runCommand("hoard", { ...deps(port(signer("master"), s)), confirmDeposit: confirm });
    expect(confirm).toHaveBeenCalledWith(400_000n, 4000);
    expect(r.declined).toBe(true);
    expect(s.sent).toHaveLength(0);
  });

  it("returns a signer's failure as a refusal", async () => {
    const s = signer("session", { send: () => Promise.reject(mapChainError("/std.OutOfGasError", "out of gas")) });
    const r = await runCommand("look", deps(port(signer("master"), s)));
    expect(r.refusal?.code).toBe("out-of-gas");
    expect(s.sent).toHaveLength(1);
  });

  it("lets unexpected errors through", async () => {
    const s = signer("session", { sim: () => Promise.reject(new TypeError("boom")) });
    await expect(runCommand("look", deps(port(signer("master"), s)))).rejects.toThrow("boom");
  });
});

describe("queue (§3.8 step 3)", () => {
  it("runs one at a time, in order, and refuses a fourth waiting", async () => {
    const q = createQueue();
    const order: number[] = [];
    let release = (): void => undefined;
    const gate = new Promise<void>((r) => { release = r; });
    const first = q.push(async () => { await gate; order.push(1); return 1; });
    const rest = [2, 3, 4].map((n) => q.push(() => { order.push(n); return Promise.resolve(n); }));
    await expect(q.push(() => Promise.resolve(5))).rejects.toBeInstanceOf(QueueFullError);
    expect(q.busy).toBe(true);
    expect(q.waiting).toBe(3);
    release();
    expect(await Promise.all([first, ...rest])).toEqual([1, 2, 3, 4]);
    expect(order).toEqual([1, 2, 3, 4]);
  });

  it("keeps going after a failed job", async () => {
    const q = createQueue();
    const bad = q.push(() => Promise.reject(new Error("no")));
    const good = q.push(() => Promise.resolve("yes"));
    await expect(bad).rejects.toThrow("no");
    expect(await good).toBe("yes");
  });
});

describe("mock wallet (results in the chain's own shapes)", () => {
  const tx = fixtureJSON("tx-do-move.json") as { hash: string; height: string; tx_result: { ResponseBase: { Data: string; Events: unknown }; GasUsed: string; GasWanted: string } };

  function transport(over: Partial<MockTransport> = {}): MockTransport {
    return {
      account: () => Promise.resolve({ address: ME }),
      simulate: () => Promise.resolve({ ok: true, gasUsed: "14000000", events: [{ type: "Say", attrs: [], pkg_path: WORLD }, { bytes_delta: 56, fee_delta: { denom: "ugnot", amount: 5600 }, pkg_path: WORLD }] }),
      send: () => Promise.resolve({
        ok: true, hash: tx.hash, height: Number(tx.height), data: tx.tx_result.ResponseBase.Data,
        events: tx.tx_result.ResponseBase.Events, gasUsed: tx.tx_result.GasUsed, gasWanted: tx.tx_result.GasWanted,
      }),
      ...over,
    };
  }

  it("parses Do output, Enter events and deposits with the real parsers", async () => {
    const w = new MockWallet(transport());
    await w.connect({ chainId: "dev" } as Parameters<MockWallet["connect"]>[0]);
    const p = w.port();
    expect(p.master).toBe(ME);
    const r = await runCommand("e", deps(p));
    expect(r.lines[0]).toBe("== E2E Lab ==");
    const enter = r.outcome?.events.find((e) => e.kind === "world" && e.type === "Enter");
    expect(enter).toMatchObject({ kind: "world", attrs: { name: "eli", room: "gno.land/r/nym-warren001/e2e/lab/v1" } });
    expect(r.outcome?.depositUgnot).toBe(6700n);
    expect(r.outcome?.feeUgnot).toBe(80_000n);
    expect(w.sent).toHaveLength(1);
  });

  it("sizes gas from the simulation (×1.2 + 500k) and retries once with ×1.5 after running out", async () => {
    const gases: string[] = [];
    let n = 0;
    const base = transport();
    const w = new MockWallet(transport({
      simulate: () => Promise.resolve({ ok: true, gasUsed: "4000000", events: [] }),
      send: (msg, gas, memo) => {
        gases.push(gas);
        return ++n === 1 ? Promise.resolve({ ok: false, errorType: "/std.OutOfGasError", log: "out of gas" }) : base.send(msg, gas, memo);
      },
    }));
    await w.connect({ chainId: "dev" } as Parameters<MockWallet["connect"]>[0]);
    const r = await runCommand("look", deps(w.port()));
    expect(r.refusal).toBeNull();
    expect(gases).toEqual(["5300000", "7950000"]);
  });

  it("gives up after the one retry", async () => {
    const gases: string[] = [];
    const w = new MockWallet(transport({
      simulate: () => Promise.resolve({ ok: true, gasUsed: "4000000", events: [] }),
      send: (_m, gas) => { gases.push(gas); return Promise.resolve({ ok: false, errorType: "/std.OutOfGasError", log: "out of gas" }); },
    }));
    await w.connect({ chainId: "dev" } as Parameters<MockWallet["connect"]>[0]);
    const r = await runCommand("look", deps(w.port()));
    expect(r.refusal?.code).toBe("out-of-gas");
    expect(gases).toHaveLength(2);
  });

  it("maps a failed simulation to a refusal", async () => {
    const w = new MockWallet(transport({ simulate: () => Promise.resolve({ ok: false, errorType: null, log: worldPanic("warren: join first") }) }));
    await w.connect({ chainId: "dev" } as Parameters<MockWallet["connect"]>[0]);
    const r = await runCommand("look", deps(w.port()));
    expect(r.refusal).toBeInstanceOf(WarrenTxError);
    expect(r.refusal?.action).toBe("join");
    expect(w.sent).toHaveLength(0);
  });
});
