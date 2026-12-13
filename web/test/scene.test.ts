import { describe, expect, it } from "vitest";
import { svg } from "../src/scene/scene.ts";
import { sceneSvgOf, svgDataUri } from "../src/scene/SceneView.tsx";
import { TINTS, tintOf, tintsFor } from "../src/scene/tints.ts";
import { crispFit } from "../src/scene/scale.ts";
import { still } from "../src/scene/still.ts";
import { sceneAlt } from "../src/scene/alt.ts";
import { CELL, mapGeometry, viewBoxOf } from "../src/world/mapGeometry.ts";
import { decodeRooms, decodeWorld } from "../src/world/decode.ts";
import { fixture, fixtureJSON, room, roomWith } from "./helpers.ts";

describe("scene parity (docs/design-web.md §5.5)", () => {
  // Captured together from a seeded gnodev: RoomJSON and the world's own SceneSVG.
  for (const slug of ["threshold", "commons", "lab", "library", "portalhall", "crash"]) {
    it(`svg() of RoomJSON("${slug}") is byte-identical to SceneSVG("${slug}")`, () => {
      const r = room(slug);
      const local = svg(r.scene, r.state, r.exits.map((e) => e.dir), r.here.map((h) => h.name));
      expect(local).toBe(fixture(`scene-${slug}.svg`));
    });
  }

  it("withholds an unlisted room's scene unless it is the spawn", () => {
    expect(sceneSvgOf(room("crash"), false)).toBeNull();
    expect(sceneSvgOf(room("crash"), true)).not.toBeNull();
    expect(sceneSvgOf(room("commons"), false)).toBe(fixture("scene-commons.svg"));
  });

  it("is shown as an inert data URI", () => {
    const u = svgDataUri('<svg><text>"x" & <y></text></svg>');
    expect(u.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
    expect(u).not.toMatch(/[<>"]/);
  });
});

describe("tints", () => {
  it("match the colours the renderer gives the people it draws", () => {
    const r = room("commons");
    const names = r.here.map((h) => h.name);
    const scene = fixture("scene-commons.svg");
    for (const [name, tint] of tintsFor(names)) {
      expect(TINTS).toContain(tint);
      expect(scene).toContain(`color="${tint}"`);
      expect(name.length).toBeGreaterThan(0);
    }
  });

  it("are a pure function of the name: the same in any company and any order", () => {
    const names = ["ada", "bob", "cyrus", "dot", "eli", "fox", "gus", "hal"];
    const alone = new Map(names.map((n) => [n, tintOf(n)]));
    expect(tintsFor(names)).toEqual(alone);
    expect(tintsFor([...names].reverse())).toEqual(alone);
    expect(tintsFor(["ada"]).get("ada")).toBe(tintOf("ada"));
    expect(new Set(TINTS).size).toBe(12);
    expect(TINTS).toContain(tintOf("anyone"));
    // svg() draws each person in their own tint, wherever they stand.
    const drawn = svg("", "", [], names);
    for (const n of names) expect(drawn).toContain(`color="${tintOf(n)}"><title>${n}</title>`);
  });
});

describe("crisp scaling", () => {
  it("uses whole device pixels per art pixel", () => {
    expect(crispFit(800, 400, 1)).toEqual({ k: 3, width: 576, height: 384 });
    expect(crispFit(800, 400, 2).k).toBe(3);
    expect(crispFit(366, 1000, 2)).toEqual({ k: 1.5, width: 288, height: 192 });
    expect(crispFit(366, 1000, 3).k).toBeCloseTo(5 / 3);
  });

  it("never goes below one device pixel, and fits width alone when height is unbounded", () => {
    expect(crispFit(10, 10, 1).k).toBe(1);
    expect(crispFit(10, 10, 2).k).toBe(0.5);
    expect(crispFit(700, Infinity, 1, 336, 336).k).toBe(2);
    expect(crispFit(700, 500, Number.NaN).k).toBe(3);
  });
});

describe("still", () => {
  it("removes SMIL animation for reduced motion", () => {
    const s = still(fixture("scene-threshold.svg"));
    expect(s).not.toMatch(/<animate|<set\b/);
    expect(s.startsWith("<svg")).toBe(true);
    expect(fixture("scene-threshold.svg")).toMatch(/<animate/);
  });
});

describe("scene alt text", () => {
  it("describes people and exits, and withholds unlisted rooms", () => {
    expect(sceneAlt(room("commons"))).toMatch(/^Pixel-art scene of The Commons: 3 people here \(.+\); exits south, east and west\.$/);
    expect(sceneAlt(room("crash"))).toBe("An unlisted room");
    expect(sceneAlt(roomWith({ here: [], hereCount: 0, exits: [] }))).toMatch(/nobody here; no exits\.$/);
  });
});

describe("map geometry", () => {
  const svgText = fixture("map.svg");
  const rooms = decodeRooms(fixtureJSON("rooms-1.json"));
  const world = decodeWorld(fixtureJSON("world.json"));

  it("matches MapSVG's viewBox and tile positions", () => {
    const g = mapGeometry(rooms, world.spawn);
    const vb = viewBoxOf(svgText);
    expect(g).not.toBeNull();
    expect(vb).toEqual({ w: g?.w, h: g?.h });
    for (const a of g?.areas ?? []) {
      expect(svgText).toContain(`translate(${String(a.x + CELL / 2)} ${String(a.y + CELL / 2)})`);
    }
  });

  it("leaves out unlisted and unplaced rooms", () => {
    const slugs = mapGeometry(rooms, world.spawn)?.areas.map((a) => a.slug) ?? [];
    expect(slugs).toContain("threshold");
    expect(slugs).not.toContain("crash");
  });

  it("is null for an empty world", () => {
    expect(mapGeometry([], world.spawn)).toBeNull();
    expect(viewBoxOf("<svg>")).toBeNull();
  });
});

describe("the scene's share of the window (A1)", () => {
  it("never shrinks to 1× on a short laptop, and never starves the terminal on a tall screen", async () => {
    const { sceneHeight } = await import("../src/scene/useCrispFit.ts");
    const { crispFit } = await import("../src/scene/scale.ts");
    const desk = 58 + 32 + 12 + 18 + 20 + 40 + 30 + 200;
    // 1366×657 and 1280×650 at DPR 1 were 192×128
    expect(crispFit(1000, sceneHeight(657, desk, 128), 1).k).toBe(2);
    expect(crispFit(900, sceneHeight(650, desk, 128), 1).k).toBe(2);
    // 1280×800 keeps its 576×384 scene
    expect(crispFit(900, sceneHeight(800, desk, 128), 1).k).toBe(3);
    // 1680×940 at DPR 2 was 768×512 with a 5-line terminal
    expect(crispFit(1300, sceneHeight(940, desk, 128), 2).height).toBeLessThanOrEqual(470);
  });
});
