import { describe, expect, it } from "vitest";
import { LOCAL, MAINNET, ONYX } from "../src/config/networks.ts";
import { decodePlayer } from "../src/world/decode.ts";
import { validate } from "../src/scene/scene.ts";
import { exitsOf } from "../src/build/SceneSketch.tsx";
import { TEMPLATES } from "../src/build/templates.ts";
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
  it("starts every template from a scene the world accepts", () => {
    for (const t of TEMPLATES) expect(validate(t.scene), t.id).toBe("");
    expect(validate(`${TEMPLATES[0]?.scene ?? ""};prop=nonsense@1,1`)).toContain("nonsense");
  });

  it("reads exits as the world spells them", () => {
    expect(exitsOf("north, east;up  garden")).toEqual(["north", "east", "up", "garden"]);
    expect(exitsOf("North <b> x!")).toEqual([]);
  });
});

describe("PlayerJSON progress (additive)", () => {
  it("decodes a player with the progress field", () => {
    const v = { ...(fixtureJSON("player-ada.json") as Record<string, unknown>), progress: [{ room: "gno.land/r/nym-warren001/rooms/library/v1", visits: 2, solved: true, flags: ["riddle-book=1"] }] };
    expect(decodePlayer(v).name).toBe("ada");
  });
});
