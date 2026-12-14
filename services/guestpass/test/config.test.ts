import { describe, expect, it } from "vitest";
import { durationSec, loadConfig } from "../src/config.ts";

describe("config", () => {
  it("defaults to staged passes on a local chain with a 0.5 GNOT cap, a two-hour life and a watched dispenser", () => {
    const c = loadConfig({});
    expect(c).toMatchObject({ rpc: "http://127.0.0.1:26657", chainId: "dev", indexer: "", port: 8794, host: "127.0.0.1" });
    expect(c.pool).toMatchObject({ kind: "staged", capUgnot: 500_000n, reserveUgnot: 1_200_000n, ttlSec: 7200, size: 10, prepared: 2, maxWatchLag: 20 });
    expect(loadConfig({ GUESTPASS_KIND: "full" }).pool).toMatchObject({ capUgnot: 1_500_000n, reserveUgnot: 400_000n });
  });

  it("uses Onyx's chain id and indexer, and lets flags win over the environment", () => {
    const c = loadConfig({ GUESTPASS_NETWORK: "onyx", GUESTPASS_KIND: "full", GUESTPASS_CAP_UGNOT: "900000" }, { CAP_UGNOT: "1000000", TTL: "48h" });
    expect(c).toMatchObject({ chainId: "onyx-1", rpc: "https://rpc.onyx.testnets.gno.land:443", indexer: "https://indexer.onyx.testnets.gno.land/graphql/query" });
    expect(c.pool).toMatchObject({ kind: "full", capUgnot: 1_000_000n, reserveUgnot: 400_000n, ttlSec: 172_800 });
  });

  it("is not pointed at mainnet: no preset, and its chain id is refused unless allowed on purpose", () => {
    expect(() => loadConfig({ GUESTPASS_NETWORK: "mainnet" })).toThrow(/local, onyx/u);
    expect(() => loadConfig({ GUESTPASS_RPC: "https://rpc.gno.land:443", GUESTPASS_CHAIN_ID: "gnoland-1" })).toThrow(/Onyx test network/u);
    expect(() => loadConfig({ GUESTPASS_NETWORK: "onyx" }, { CHAIN_ID: "gnoland-1" })).toThrow(/ALLOW_MAINNET/u);
    expect(loadConfig({ GUESTPASS_CHAIN_ID: "gnoland-1", GUESTPASS_ALLOW_MAINNET: "1" }).chainId).toBe("gnoland-1");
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
