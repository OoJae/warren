import type { Tx } from "@warren/feed";
import { describe, expect, it } from "vitest";
import { assess } from "../src/watch.ts";

const WORLD = "gno.land/r/nym-warren001/world/v1";
const POOL = "g1poolaccount0000000000000000000000000000";
const TREASURY = "g1treasury00000000000000000000000000000000";
const pool = { treasury: TREASURY, isPoolAddress: (a: string) => a === POOL || a === TREASURY };

function tx(o: Partial<Tx> & { caller?: string; func?: string; args?: string[] }): Tx {
  return {
    hash: "h", height: o.height ?? 1, index: 0, success: o.success ?? true, gasWanted: 1, gasUsed: 1, error: "", log: "",
    msgs: o.msgs ?? [{ kind: "call", caller: o.caller ?? POOL, pkgPath: WORLD, func: o.func ?? "Do", args: o.args ?? ["look"], send: "", maxDeposit: "500000ugnot" }],
    events: o.events ?? [],
  };
}

describe("assess", () => {
  it("ends a pass that flags a room", () => {
    expect(assess(tx({ func: "Flag", args: ["library", "x"], height: 42 }), pool, WORLD, 0n)).toEqual({ address: POOL, reason: "flagged library (tx h)", height: 42 });
  });

  it("ends a pass that paid storage to any realm but the world, above the threshold", () => {
    const hog = tx({ events: [{ kind: "deposit", pkgPath: "gno.land/r/x/hog/v1", bytes: 10_377, ugnot: 1_037_700 }, { kind: "deposit", pkgPath: WORLD, bytes: 70, ugnot: 7000 }] });
    expect(assess(hog, pool, WORLD, 0n)?.reason).toBe("paid 1037700 ugnot of storage to gno.land/r/x/hog/v1 (tx h)");
    expect(assess(hog, pool, WORLD, 2_000_000n)).toBeNull();
  });

  it("leaves alone deposits to the world, failed transactions, the treasury and strangers", () => {
    expect(assess(tx({ events: [{ kind: "deposit", pkgPath: WORLD, bytes: 2000, ugnot: 200_000 }] }), pool, WORLD, 0n)).toBeNull();
    expect(assess(tx({ func: "Flag", success: false }), pool, WORLD, 0n)).toBeNull();
    expect(assess(tx({ func: "Flag", caller: TREASURY }), pool, WORLD, 0n)).toBeNull();
    expect(assess(tx({ func: "Flag", caller: "g1someoneelse" }), pool, WORLD, 0n)).toBeNull();
  });
});
