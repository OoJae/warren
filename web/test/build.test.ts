import { describe, expect, it } from "vitest";
import { LOCAL, MAINNET, ONYX } from "../src/config/networks.ts";
import { decodePlayer } from "../src/world/decode.ts";
import { validate } from "../src/scene/scene.ts";
import { START_SPEC, exitsOf } from "../src/shell/Workshop.tsx";
import { deployCommand } from "../src/shell/BuildPage.tsx";
import { fixtureJSON } from "./helpers.ts";

describe("networks (design-web §3.3)", () => {
  it("knows mainnet, with no burners and no faucet", () => {
    expect(MAINNET.chainId).toBe("gnoland-1");
    expect(MAINNET.rpcUrl).toBe("https://rpc.gno.land:443");
    expect(MAINNET.instantPlay).toBe(false);
    expect(MAINNET.faucetUrl).toBeNull();
    expect(new Set([ONYX.key, MAINNET.key, LOCAL.key]).size).toBe(3);
    for (const n of [ONYX, MAINNET, LOCAL]) expect(n.worldPath).toBe("gno.land/r/nym-warren001/world/v1");
  });
});

describe("the Workshop (design-web §1.3)", () => {
  it("starts from the sample's scene, which the world accepts", () => {
    expect(validate(START_SPEC)).toBe("");
    expect(validate(`${START_SPEC};prop=nonsense@1,1`)).toContain("nonsense");
  });

  it("reads exits as the world spells them", () => {
    expect(exitsOf("north, east;up  garden")).toEqual(["north", "east", "up", "garden"]);
    expect(exitsOf("North <b> x!")).toEqual([]);
  });

  it("gives a deploy command for this network", () => {
    expect(deployCommand()).toContain("gnokey maketx addpkg");
    expect(deployCommand()).toContain(`-chainid ${LOCAL.chainId}`);
  });
});

describe("PlayerJSON progress (additive)", () => {
  it("decodes a player with the progress field", () => {
    const v = { ...(fixtureJSON("player-ada.json") as Record<string, unknown>), progress: [{ room: "gno.land/r/nym-warren001/rooms/library/v1", visits: 2, solved: true, flags: ["riddle-book=1"] }] };
    expect(decodePlayer(v).name).toBe("ada");
  });
});
