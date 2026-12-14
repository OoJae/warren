// The no-GNOT error on a build that offers the testnet twin (a mainnet build
// with VITE_WARREN_TWIN_URL): config/site.ts stands in for that build here.
import { describe, expect, it, vi } from "vitest";
import { WarrenTxError, mapChainError } from "@warren/session-signer/core";
import { errorLines } from "../src/terminal/errors.ts";

vi.mock("../src/config/site.ts", async (load) => ({
  ...(await load<typeof import("../src/config/site.ts")>()),
  twinHref: (route: string) => `https://twin.example${route}`,
}));

describe("an account with no GNOT, where the twin is offered", () => {
  it("is pointed at the testnet twin", () => {
    for (const e of [
      new WarrenTxError({ code: "insufficient-funds", action: "faucet", message: "Your account has no GNOT yet.", detail: "g1x" }),
      mapChainError("/std.InsufficientFundsError", "insufficient funds"),
    ]) {
      const lines = errorLines(e);
      const twin = lines.find((l) => l.text === "You can play free on the testnet instead, without a wallet.");
      expect(twin?.kind, e.message).toBe("hint");
      expect(twin?.tokens?.find((t) => t.act)?.act).toEqual({ href: "https://twin.example/" });
    }
  });

  it("is not offered for other errors", () => {
    const lines = errorLines(mapChainError("/std.SessionExpiredError", "expired"));
    expect(lines.some((l) => l.text.includes("testnet"))).toBe(false);
  });
});
