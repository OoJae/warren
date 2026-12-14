import { describe, expect, it } from "vitest";
import { durationSec, loadConfig } from "../src/config.ts";

describe("config", () => {
  it("defaults to staged passes on a local chain with a 0.4 GNOT cap and a two-hour life", () => {
    const c = loadConfig({});
    expect(c).toMatchObject({ rpc: "http://127.0.0.1:26657", chainId: "dev", indexer: "", port: 5207, host: "127.0.0.1" });
    expect(c.pool).toMatchObject({ kind: "staged", capUgnot: 400_000n, ttlSec: 7200, size: 10, prepared: 2 });
  });

  it("uses each network's chain id and indexer, and lets flags win over the environment", () => {
    const c = loadConfig({ GUESTPASS_NETWORK: "mainnet", GUESTPASS_KIND: "full", GUESTPASS_CAP_UGNOT: "900000" }, { CAP_UGNOT: "1000000", TTL: "48h" });
    expect(c).toMatchObject({ chainId: "gnoland-1", indexer: "https://indexer.gno.land/graphql/query" });
    expect(c.pool).toMatchObject({ kind: "full", capUgnot: 1_000_000n, reserveUgnot: 400_000n, ttlSec: 172_800 });
  });

  it("refuses nonsense", () => {
    expect(() => loadConfig({ GUESTPASS_NETWORK: "elsewhere" })).toThrow(/NETWORK/u);
    expect(() => loadConfig({ GUESTPASS_KIND: "vip" })).toThrow(/KIND/u);
    expect(() => loadConfig({ GUESTPASS_CAP_UGNOT: "1.5" })).toThrow(/whole number/u);
    expect(() => loadConfig({ GUESTPASS_ACCOUNTS: "65" })).toThrow(/ACCOUNTS/u);
    expect(() => loadConfig({ GUESTPASS_TTL: "20s" })).toThrow(/tests only/u);
    expect(loadConfig({ GUESTPASS_TTL: "20s", GUESTPASS_ALLOW_SHORT_TTL: "1" }).pool.ttlSec).toBe(20);
    expect(() => loadConfig({ GUESTPASS_REVOKE: "some" })).toThrow(/REVOKE/u);
    expect(loadConfig({ GUESTPASS_REVOKE: "each" }).pool.revokeEach).toBe(true);
    expect(loadConfig({}).pool.revokeEach).toBe(false);
    expect(durationSec("90")).toBe(90);
    expect(() => durationSec("2 weeks")).toThrow();
  });
});
