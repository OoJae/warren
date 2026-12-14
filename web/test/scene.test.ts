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
    const { deskReserve, sceneHeight } = await import("../src/scene/useCrispFit.ts");
    const { crispFit } = await import("../src/scene/scale.ts");
    const desk = deskReserve(false);
    // 1366×657 and 1280×650 at DPR 1 were 192×128
    expect(crispFit(1000, sceneHeight(657, desk, 128), 1).k).toBe(2);
    expect(crispFit(900, sceneHeight(650, desk, 128), 1).k).toBe(2);
    // 1680×940 at DPR 2 was 768×512 with a 5-line terminal
    expect(crispFit(1300, sceneHeight(940, desk, 128, 2), 2).height).toBeLessThanOrEqual(470);
  });

  it("keeps the 2× floor in CSS px at a fractional device scale", async () => {
    const { deskReserve, sceneHeight } = await import("../src/scene/useCrispFit.ts");
    const { crispFit } = await import("../src/scene/scale.ts");
    const desk = deskReserve(false);
    // a 1080p laptop at 125% (1536×730 at DPR 1.25) was 307×205, k = 1.6: now 3 device px per art px, k = 2.4
    const laptop = crispFit(1152, sceneHeight(730, desk, 128, 1.25), 1.25);
    expect(laptop.k).toBeCloseTo(2.4);
    expect(laptop.height).toBeCloseTo(307.2);
    expect(crispFit(1152, sceneHeight(730, desk, 128, 1.5), 1.5).k).toBe(2);
    for (const dpr of [1, 1.25, 1.5, 1.75, 2, 2.625, 3]) {
      expect(crispFit(1152, sceneHeight(730, desk, 128, dpr), dpr).k, `DPR ${String(dpr)}`).toBeGreaterThanOrEqual(2);
    }
  });

  it("leaves the terminal a room's greeting, with one scene size in every room", async () => {
    const { TERM_LINES, deskReserve, sceneHeight } = await import("../src/scene/useCrispFit.ts");
    const { crispFit } = await import("../src/scene/scale.ts");
    const lineH = (big: boolean): number => (big ? 30.8 : 23.925);
    // the terminal's lines beside a scene `scene` px tall in a window `h` tall, under one or two rows of
    // doorways (36 or 80 px), with the rest of the chrome as measured at 1280×800
    const lines = (h: number, scene: number, rows: 1 | 2, big: boolean): number =>
      (h - (deskReserve(big) - 36 - Math.ceil(TERM_LINES * lineH(big))) - (rows === 1 ? 36 : 80) - scene) / lineH(big);
    // 1280×800 had a 576×384 scene and 6.6 lines for a greeting of 8 to 10: now 2×, with 12
    expect(crispFit(896, sceneHeight(800, deskReserve(false), 128), 1).k).toBe(2);
    expect(crispFit(896, sceneHeight(800, deskReserve(false), 128, 2), 2).k).toBe(2);
    // 1440×900 and 1920×1080 keep theirs (384 and 512 tall); a 1080p monitor's browser window keeps big type over 3×
    expect(crispFit(1056, sceneHeight(900, deskReserve(false), 128, 2), 2).k).toBe(3);
    expect(crispFit(1536, sceneHeight(1080, deskReserve(true), 128), 1).k).toBe(4);
    expect(crispFit(1536, sceneHeight(960, deskReserve(true), 128), 1).k).toBe(3);
    for (const [w, h, dpr, big] of [[1280, 800, 1, false], [1280, 800, 2, false], [1440, 900, 2, false], [1512, 982, 2, false], [1680, 1000, 1, true], [1920, 960, 1, true], [1920, 1080, 1, true], [2560, 1440, 2, true]] as const) {
      const at = `${String(w)}×${String(h)}@${String(dpr)}`;
      const f = crispFit(w - 320 - 64, sceneHeight(h, deskReserve(big), 128, dpr), dpr);
      // one row of doorways (the Commons) keeps TERM_LINES; two (the Threshold below about 1500 px wide) under two fewer
      expect(lines(h, f.height, 1, big), at).toBeGreaterThanOrEqual(TERM_LINES);
      expect(lines(h, f.height, 2, big), at).toBeGreaterThanOrEqual(TERM_LINES - 2);
      expect(f.k, at).toBeGreaterThanOrEqual(2);
    }
  });

  it("sizes the terminal's type with the same media query in the stylesheet", async () => {
    const { BIG_TYPE } = await import("../src/scene/useCrispFit.ts");
    const { readFileSync } = await import("node:fs");
    const tokens = readFileSync(new URL("../src/styles/tokens.css", import.meta.url), "utf8");
    expect(tokens).toContain(`@media ${BIG_TYPE} {\n  :root {\n    --t-term: 22px;`);
  });
});
