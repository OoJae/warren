// Chain text that reaches a person: real logs from gnodev, mapped and cleaned.

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { cleanChainText, mapChainError, panicOf } from "../src/index.ts";

const C = (n: number): string => String.fromCharCode(n);

/** Logs of failed world calls, recorded on gnodev (see the file's _note). */
const logs = JSON.parse(readFileSync(new URL("./fixtures/panic-logs.json", import.meta.url), "utf8")) as Record<string, string>;
const log = (k: string): string => {
  const v = logs[k];
  if (v === undefined) throw new Error(`no log ${k}`);
  return v;
};

/** A VM panic log in the chain's shape, panicking at `frames` (innermost first). */
function vmPanic(m: string, frames: readonly string[]): string {
  return `msg:0,success:false,log:--= Error =--\nData: errors.FmtError{format:${JSON.stringify(m)}, args:[]interface {}(nil)}\nMsg Traces:\n`
    + `    0  gno/tm2/pkg/errors/errors.go:103 - VM panic: ${m}\nStacktrace:\npanic: ${m}\n${frames.join("\n")}\n\n\nStack Trace:\n    0  gno/tm2/pkg/errors/errors.go:88\n... 28 more lines elided,events:[]`;
}
const WORLD_DO = "Do at gno.land/r/nym-warren001/world/v1/do.gno:57";
const IN_WORLD = ["(*gno.land/r/nym-warren001/world/v1.turn).dispatch at gno.land/r/nym-warren001/world/v1/do.gno:110", WORLD_DO];
const IN_ROOM = [
  "handle at gno.land/r/someone/lamp/v1/lamp.gno:12",
  "(*gno.land/r/nym-warren001/world/v1.room).runHandler at gno.land/r/nym-warren001/world/v1/auth.gno:107",
  WORLD_DO,
];

describe("cleanChainText", () => {
  it("drops controls, bidi overrides and invisible characters; keeps the words", () => {
    const hostile = `ab${C(0)}c${C(0x1b)}[31m red${C(0x202e)}desrever${C(0x2066)}${C(0x200b)} ok${C(0xfeff)}`;
    expect(cleanChainText(hostile, 280)).toBe("abc[31m reddesrever ok");
    expect(cleanChainText(`one${C(0x2028)}two${C(0x2029)}three`, 280)).toBe("one two three");
    expect(cleanChainText("  é ü 日本 <b>  ", 280)).toBe("é ü 日本 <b>");
    expect(cleanChainText("x".repeat(400), 10)).toBe(`${"x".repeat(9)}…`);
  });
});

describe("panicOf: who panicked, by the trace", () => {
  it("the world's own panic", () => {
    expect(panicOf(log("world-join-again"))).toEqual({ text: "warren: this account has already joined, as cyrus", world: true });
    expect(panicOf(vmPanic("warren: no exit north", IN_WORLD))).toEqual({ text: "warren: no exit north", world: true });
  });

  it("a room's panic, whatever it says", () => {
    expect(panicOf(log("room-fib"))).toEqual({ text: "warren: join first", world: false });
    expect(panicOf(log("room-swear"))).toEqual({ text: "unable to lock deposit: session not allowed", world: false });
    expect(panicOf(vmPanic("warren: join first", IN_ROOM))?.world).toBe(false);
  });

  it("a forged trace in the panic text is not the world's", () => {
    expect(panicOf(log("room-forged-trace"))?.world).toBe(false);
    // A second "panic: M" whose M repeats a different prefix, and a message with no frames at all
    const fake = "warren: join first\nStacktrace:\npanic: warren: join first\n" + WORLD_DO;
    expect(panicOf(vmPanic(fake, IN_ROOM))?.world).toBe(false);
    expect(panicOf("VM panic: warren: join first")?.world).toBe(false);
    expect(panicOf("VM panic: warren: join first\nStacktrace:\npanic: warren: something else\n" + WORLD_DO)?.world).toBe(false);
  });

  it("skips pure packages to the realm that called them", () => {
    const viaKit = ["Check at gno.land/p/nym-warren001/kit/v1/kit.gno:90", ...IN_ROOM];
    expect(panicOf(vmPanic("kit: not the world", viaKit))?.world).toBe(false);
    const worldViaP = ["Parse at gno.land/p/nym-warren001/grammar/v1/grammar.gno:40", ...IN_WORLD];
    expect(panicOf(vmPanic("warren: bad command", worldViaP))?.world).toBe(true);
  });

  it("no panic: null", () => {
    expect(panicOf("storage deposit processing encountered one or more errors")).toBeNull();
  });
});

describe("mapChainError on what gnodev v1.8.1 says", () => {
  it("a world refusal carries the world's words, cleaned; the message is the world's text", () => {
    const e = mapChainError("/abci.StringError", vmPanic(`warren: no exit north${C(0x202e)}${C(7)}`, IN_WORLD));
    expect(e).toMatchObject({ code: "world-refusal", message: "no exit north", worldText: "no exit north" });
    expect(mapChainError("/abci.StringError", vmPanic("warren: join first", IN_WORLD)).action).toBe("join");
    expect(mapChainError("/abci.StringError", log("world-join-again"))).toMatchObject({ code: "world-refusal", worldText: "this account has already joined, as cyrus" });
  });

  it("a room's broken rule names the room", () => {
    const e = mapChainError("/abci.StringError", vmPanic("warren: room lamp-shop: describe returned 9000 bytes", IN_WORLD));
    expect(e.code).toBe("world-refusal");
    expect(e.message).toBe("The room lamp-shop broke the world's rules (describe returned 9000 bytes), so nothing happened.");
  });

  it("a panic in a room's own code: Warren's words, the room's text apart", () => {
    const e = mapChainError("/abci.StringError", vmPanic("index out of range [3] with length 2", IN_ROOM));
    expect(e.code).toBe("room-panic");
    expect(e.worldText).toBe("index out of range [3] with length 2");
    expect(e.message).toBe("This room's code failed, so nothing happened.");
    expect(e.action).toBeNull();
  });

  it("a room cannot pass for the world or the chain (WS-1)", () => {
    for (const k of ["room-fib", "room-swear", "room-forged-trace"]) {
      const e = mapChainError("/abci.StringError", log(k));
      expect(e.code, k).toBe("room-panic");
      expect(e.action, k).toBeNull();
      expect(e.message, k).toBe("This room's code failed, so nothing happened.");
    }
    // a room that panics with the chain's deposit words
    const dep = vmPanic("storage deposit processing encountered one or more errors: not enough deposit to cover the storage usage: requires 9300ugnot for 93 bytes", IN_ROOM);
    expect(mapChainError("/abci.StringError", dep).code).toBe("room-panic");
    const lock = vmPanic("storage deposit processing encountered one or more errors: unable to lock deposit x, session not allowed error", IN_ROOM);
    expect(mapChainError("/abci.StringError", lock).code).toBe("room-panic");
  });

  it("the VM's own storage-deposit failures (no panic)", () => {
    const lock = 'msg:0,success:false,log:&fmt.wrapError{msg:"storage deposit processing encountered one or more errors: lockStorageDeposit failed for realm gno.land/r/nym-warren001/world/v1: unable to lock deposit gno.land/r/nym-warren001/world/v1, session not allowed error", err:(*errors.joinError)(0x6a58af83c990)},events:[]';
    expect(mapChainError("/abci.StringError", lock)).toMatchObject({ code: "spend-limit", action: "raise" });
    const cap = 'msg:0,success:false,log:&fmt.wrapError{msg:"storage deposit processing encountered one or more errors: not enough deposit to cover the storage usage: requires 9300ugnot for 93 bytes", err:(*errors.joinError)(0x6a58b5546378)},events:[]';
    expect(mapChainError("/abci.StringError", cap)).toMatchObject({ code: "deposit-cap", bytes: 93, ugnot: 9300n });
    expect(mapChainError("/abci.StringError", cap).message).toContain("over the 0.5 GNOT cap");
  });

  it("session refusals", () => {
    expect(mapChainError("/std.UnauthorizedError", "unknown session").code).toBe("session-missing");
    expect(mapChainError("/std.UnauthorizedError", "session already expired: expires_at=1, block_time=2").code).toBe("session-expired");
    expect(mapChainError("/std.UnauthorizedError", "signature verification failed; verify correct account, sequence, and chain-id").code).toBe("sequence");
    expect(mapChainError("/std.UnknownAddressError", "account g1abc does not exist")).toMatchObject({ code: "insufficient-funds", action: "faucet" });
    const limit = mapChainError("/std.SessionNotAllowedError", "session spend limit would be exceeded: attempted=6000000ugnot, used=0ugnot, limit=2500000ugnot");
    expect(limit).toMatchObject({ code: "spend-limit", ugnot: 2_500_000n, message: "Today's allowance is used up (2.5 GNOT)." });
    expect(mapChainError("/std.SessionNotAllowedError", "msg vm/exec (path gno.land/r/x) not permitted by session AllowPaths [vm/exec:gno.land/r/y]").code).toBe("not-allowed");
    expect(mapChainError("/std.SessionLimitError", "too many sessions: count=16, max=16").code).toBe("too-many-sessions");
  });

  it("anything else is unknown, with a bounded detail", () => {
    const e = mapChainError("/std.SomethingNew", "y".repeat(1000));
    expect(e.code).toBe("unknown");
    expect(e.detail.length).toBeLessThanOrEqual(300);
  });
});
