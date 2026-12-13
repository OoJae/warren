import { describe, expect, it } from "vitest";
import { WarrenTxError, mapAdenaFailure, mapChainError } from "@warren/session-signer/core";
import { MASTER_ONLY_WHY, lapsedSession } from "../src/command/pipeline.ts";
import { failReceipt } from "../src/terminal/controller.tsx";
import { allowanceShort, errorLines } from "../src/terminal/errors.ts";
import type { SessionView } from "../src/session/types.ts";
import logs from "../../packages/session-signer/test/fixtures/panic-logs.json";

const T0 = Math.floor(Date.now() / 1000);

const active: SessionView = {
  s: "active",
  info: {
    address: "g1x", expiresAt: T0 + 86_400 * 6, spendLimit: 5_000_000n, spendPeriod: 86_400, spendUsed: 5_000_000n, spendReset: T0 - 3600,
    left: 0n, refillsAt: T0 + 3 * 3600, chainNow: T0, readAt: Date.now(), allowPaths: [],
  },
};

const acts = (lines: ReturnType<typeof errorLines>): unknown[] => lines.flatMap((l) => (l.tokens ?? []).filter((t) => t.act).map((t) => t.act));

describe("errors in the terminal (§4.7)", () => {
  it("offers to renew a session that expired or was revoked", () => {
    for (const e of [mapChainError("/std.SessionExpiredError", "expired"), mapChainError("/std.SessionNotFoundError", ""), lapsedSession()]) {
      const lines = errorLines(e);
      expect(lines[0]?.kind).toBe("error");
      expect(acts(lines)).toEqual([{ dialog: "grant" }]);
    }
    expect(errorLines(lapsedSession())[0]?.text).toMatch(/nothing was sent/);
  });

  it("says when the allowance refills, and offers to raise it", () => {
    const e = mapChainError("/std.SessionNotAllowedError", "spend limit exceeded: limit=5000000ugnot");
    const lines = errorLines(e, { session: active });
    expect(lines[0]?.text).toBe("Today's allowance is used up (5 GNOT).");
    expect(lines[1]?.text).toMatch(/^It refills (at|tomorrow at) .+ Or raise the allowance now \(one approval\)\.$/);
    expect(acts(lines)).toEqual([{ dialog: "grant" }]);
  });

  it("explains the deposit cap, with nothing to click", () => {
    const e = mapChainError("/abci.StringError", 'msg:0,success:false,log:&fmt.wrapError{msg:"storage deposit processing encountered one or more errors: not enough deposit to cover the storage usage: requires 1037700ugnot for 10377 bytes", err:(*errors.joinError)(0x6a58b5546378)},events:[]');
    const lines = errorLines(e);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.text).toMatch(/10377 bytes \(1\.0377 GNOT deposit\), over the 0\.5 GNOT cap/);
  });

  it("marks a failure that landed in a block, and shows raw details only for unknown errors", () => {
    const landed = mapChainError("/std.OutOfGasError", "out of gas").landed("aGFzaA==", 9);
    expect(errorLines(landed).map((l) => l.text)).toContain("It reached a block and failed there, so its gas was paid.");
    const unknown = errorLines(new WarrenTxError({ code: "unknown", message: "Something went wrong.", detail: "/x.Y boom‮" }));
    expect(unknown.at(-1)?.text).toBe("details: /x.Y boom");
  });

  it("maps Adena's refusals to plain words", () => {
    expect(errorLines(mapAdenaFailure({ code: 4000, status: "failure", type: "TRANSACTION_REJECTED" }))[0]?.text).toBe("You declined in Adena.");
    const lines = errorLines(mapAdenaFailure({ code: 3001, status: "failure", type: "ACCOUNT_MISMATCH" }));
    expect(acts(lines)).toEqual([{ dialog: "play" }]);
  });

  it("never says 'not sent' for a command that left the page unconfirmed (WS-5)", () => {
    const e = new WarrenTxError({ code: "unconfirmed", sentHash: "aGFzaA==", message: "Sent, but not confirmed yet. It may still land: check before trying again." });
    expect(failReceipt(e)).toBe("sent · unconfirmed");
    expect(errorLines(e, { following: true }).map((l) => l.text)).toContain("Warren keeps looking for it and will say here if it lands.");
    expect(errorLines(e).map((l) => l.text)).not.toContain("Warren keeps looking for it and will say here if it lands.");
    expect(failReceipt(mapAdenaFailure({ code: 4000, status: "failure", type: "TRANSACTION_REJECTED" }))).toBe("declined");
    expect(failReceipt(mapChainError("/std.OutOfGasError", "out of gas").landed("aGFzaA==", 9))).toBe("failed in block");
  });

  it("says why give and drop need the wallet", () => {
    expect(MASTER_ONLY_WHY).toMatch(/give and drop need your main key/);
  });
});

describe("room text stays in the world's lane, and offers nothing to click (WS-1)", () => {
  const log = logs as Record<string, string>;
  const room = (k: string): WarrenTxError => mapChainError("/vm.VMPanicError", log[k] ?? "");

  it("quotes a room's panic under Warren's own line, even when it borrows the world's words", () => {
    for (const k of ["room-fib", "room-swear", "room-forged-trace"]) {
      const lines = errorLines(room(k), { joined: false, session: active });
      expect(lines[0]).toMatchObject({ lane: "client", kind: "error" });
      expect(lines[0]?.text).toMatch(/^This room's code failed, so nothing happened\. It cost you nothing\. It said:$/);
      expect(lines[1]).toMatchObject({ lane: "world", kind: "room" });
      // no "Choose a name to join", no "raise the allowance": a room cannot put a dialog in front of you
      expect(acts(lines)).toEqual([]);
      for (const l of lines.slice(1)) expect(l.lane).toBe("world");
    }
    expect(errorLines(room("room-fib"))[1]?.text).toBe("warren: join first");
  });

  it("shows the world's own refusal in the world's lane", () => {
    const lines = errorLines(room("world-join-again"), { joined: true });
    expect(lines[0]).toMatchObject({ lane: "world", kind: "refusal" });
    expect(lines.every((l) => l.lane === "world")).toBe(true);
  });

  it("offers join only to an account with no player, and raise only when the allowance really is short", () => {
    const e = new WarrenTxError({ code: "world-refusal", action: "join", message: "warren: join first" });
    expect(acts(errorLines(e, { joined: false }))).toEqual([{ dialog: "join" }]);
    expect(acts(errorLines(e, { joined: true }))).toEqual([]);
    expect(acts(errorLines(e, { joined: null }))).toEqual([]);
    const spend = mapChainError("/std.SessionNotAllowedError", "spend limit exceeded: limit=5000000ugnot");
    const plenty: SessionView = { s: "active", info: { ...active.info, spendUsed: 0n, left: 5_000_000n } };
    expect(allowanceShort(active)).toBe(true);
    expect(allowanceShort(plenty)).toBe(false);
    expect(acts(errorLines(spend, { session: plenty }))).toEqual([]);
  });
});
