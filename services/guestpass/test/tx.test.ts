import { callMessage, newSessionKey } from "@warren/session-signer";
import { describe, expect, it } from "vitest";
import { outgoing, revokeAllMsg, sendMsg, signerOfMsg } from "../src/tx.ts";

describe("pool messages", () => {
  const a = newSessionKey().address;
  const b = newSessionKey().address;

  it("counts what bank sends move, so a drain's probe fee leaves room for them", () => {
    expect(outgoing([sendMsg(a, b, 990_000n), revokeAllMsg(a), callMessage(a, "gno.land/r/nym-warren001/world/v1", "Do", ["look"]), sendMsg(a, b, 10n)])).toBe(990_010n);
    expect(outgoing([revokeAllMsg(a)])).toBe(0n);
  });

  it("names each message's signer and refuses an empty send", () => {
    expect(signerOfMsg(sendMsg(a, b, 1n))).toBe(a);
    expect(signerOfMsg(revokeAllMsg(b))).toBe(b);
    expect(() => sendMsg(a, b, 0n)).toThrow(RangeError);
  });
});
