import { describe, expect, it } from "vitest";
import { coolStep, darkStep, mark16, mark32, palette, paletteNames, warmStep, wordmark } from "../src/brand/brand_gen.ts";
import { contrast } from "../src/brand/contrast.ts";
import { pixelPaths, rowsOf } from "../src/brand/pixels.ts";
import { CHAMBERS, LEVER, YOURS_LIT_SPEC, YOURS_SPEC, lead, splitTitle } from "../src/landing/chambers.ts";
import { FLAT, approach, ease, heroPose, roomPose, same } from "../src/landing/scroll.ts";
import { grids } from "../src/landing/voxel/grids_gen.ts";
import { FLOOR_H, SOIL_DEPTH, STRIDE, cells, floorMesh, pieceMesh, thickness, wallMesh } from "../src/landing/voxel/mesh.ts";
import { apply, mul, rotX, rotY, translate } from "../src/landing/voxel/matrix.ts";
import { isMarketing } from "../src/marketing/routes.ts";
import { dissolves } from "../src/ui/transition.ts";
import { layout, validate } from "../src/scene/scene.ts";

describe("brand tables", () => {
  it("has the 16 colours, named, and steps that stay inside them", () => {
    expect(palette).toHaveLength(16);
    expect(paletteNames).toHaveLength(16);
    for (const s of [darkStep, warmStep, coolStep]) expect(s).toMatch(/^[0-9a-f]{16}$/);
  });

  it("darkens every colour to one no lighter than it", () => {
    const lum = (h: string): number => contrast(h, "#000000");
    for (let i = 0; i < 16; i++) expect(lum(palette[parseInt(darkStep[i], 16)])).toBeLessThanOrEqual(lum(palette[i]) + 1e-9);
  });

  it("draws the mark and the wordmark on their grids", () => {
    expect(mark32).toHaveLength(32);
    for (const r of mark32) expect(r).toHaveLength(32);
    expect(mark16).toHaveLength(16);
    expect(wordmark).toHaveLength(9);
    for (const r of wordmark) expect(r).toMatch(/^[.#]{60}$/);
  });

  it("measures the contrast the brand sheet states", () => {
    expect(contrast("#ffffff", "#000000")).toBeCloseTo(21, 5);
    expect(contrast(palette[0], palette[0])).toBe(1);
    // the text roles on Burrow all pass WCAG AA for body text
    for (const i of [4, 5, 6, 10]) expect(contrast(palette[i], palette[0])).toBeGreaterThan(4.5);
  });

  it("merges a grid's rows into one path a colour", () => {
    const p = pixelPaths(["aa.b", "..bb"]);
    expect(p.map((x) => x.fill)).toEqual([palette[10], palette[11]]);
    expect(p[0].d).toBe("M0 0h2v1h-2z");
    expect(p[1].d).toBe("M3 0h1v1h-1zM2 1h2v1h-2z");
    expect(pixelPaths(["#"], "red")[0].fill).toBe("red");
    expect(rowsOf("abcd", 2)).toEqual(["ab", "cd"]);
  });
});

describe("the front page's rooms", () => {
  it("keeps each room's spec valid, as its realm deployed it", () => {
    for (const c of CHAMBERS) expect(validate(c.spec), c.slug).toBe("");
    expect(validate(YOURS_SPEC)).toBe("");
    expect(validate(YOURS_LIT_SPEC)).toBe("");
  });

  it("lays out the lever in both of its states", () => {
    const tinker = CHAMBERS[LEVER.room];
    const ids = (state: string): string[] => layout(tinker.spec, state).pieces.filter((p) => p.name === "lever" || p.name === "wheel").map((p) => p.id);
    expect(ids(LEVER.down.state)).toEqual(["lever.down", "gear.turning"]);
    expect(ids(LEVER.up.state)).toEqual(["lever.up", "gear.still"]);
  });

  it("lays out a room as svg draws it", () => {
    const l = layout(CHAMBERS[0].spec, "");
    expect(l.wall).toBe("brick");
    expect(l.floor).toBe("wood");
    // a bubbling cauldron pools warm light, as the four lamps do
    expect(l.pieces.find((p) => p.name === "pot")).toEqual({ name: "pot", id: "cauldron.bubbling", glow: "w", cell: 22 });
    expect(l.pieces.filter((p) => p.glow === "w")).toHaveLength(5);
    // an invalid spec is the bare room
    expect(layout("bg=lava", "")).toEqual({ wall: "stone", floor: "wood", pieces: [] });
  });

  it("has a sprite grid for every piece it draws", () => {
    for (const c of CHAMBERS) {
      const l = layout(c.spec, c.state);
      expect(grids[`wall-${l.wall}`]).toHaveLength(256);
      expect(grids[`floor-${l.floor}`]).toHaveLength(256);
      for (const p of l.pieces) expect(grids[p.id], p.id).toHaveLength(256);
    }
  });

  it("takes a blurb's first sentence and italicises a title's last word", () => {
    expect(lead("One. Two.")).toBe("One.");
    expect(lead("Open to the night: stars. More")).toBe("Open to the night: stars.");
    expect(lead("no stop")).toBe("no stop");
    expect(splitTitle("The Tinker's Workshop")).toEqual(["The Tinker's ", "Workshop"]);
    expect(splitTitle("Commons")).toEqual(["", "Commons"]);
  });
});

describe("voxels", () => {
  const quads = (m: { index: Uint32Array }): number => m.index.length / 6;

  it("thickens a sprite from its outline in", () => {
    const px = new Int8Array(256).fill(-1);
    for (let y = 4; y < 12; y++) for (let x = 4; x < 12; x++) px[y * 16 + x] = 3;
    const k = thickness(px, 3);
    expect(k[0]).toBe(0);
    expect(k[4 * 16 + 4]).toBe(1); // the outline
    expect(k[5 * 16 + 5]).toBe(2);
    expect(k[7 * 16 + 7]).toBe(3); // capped
  });

  it("builds one front quad per run and no face between solid voxels", () => {
    // a 16-pixel-wide sprite of one colour on one row: a single front run
    const g = grids["rug"] ?? "";
    expect(g).toHaveLength(256);
    const m = pieceMesh("rug", 0, 0, false);
    expect(m.verts.length % STRIDE).toBe(0);
    expect(m.verts.length / STRIDE).toBe(quads(m) * 4);
    // every vertex lies on the sprite's box
    for (let i = 0; i < m.verts.length; i += STRIDE) {
      expect(m.verts[i]).toBeGreaterThanOrEqual(0);
      expect(m.verts[i]).toBeLessThanOrEqual(16);
      expect(Math.abs(m.verts[i + 2])).toBeLessThanOrEqual(3);
    }
  });

  it("puts a mounted piece in front of the wall only", () => {
    const m = pieceMesh("window.day", 0, 0, true);
    for (let i = 0; i < m.verts.length; i += STRIDE) expect(m.verts[i + 2]).toBeGreaterThanOrEqual(0);
  });

  it("builds the floor's face, its cut front and its sides", () => {
    const m = floorMesh("wood");
    let face = 0, front = 0;
    for (let i = 0; i < m.verts.length; i += STRIDE) {
      if (m.verts[i + 2] === 0 && m.verts[i + 1] > -FLOOR_H) face++;
      if (m.verts[i + 1] === -FLOOR_H) front++;
    }
    expect(face).toBeGreaterThan(0);
    expect(front).toBeGreaterThan(0);
    // the soil goes SOIL_DEPTH deep and no further
    for (let i = 0; i < m.verts.length; i += STRIDE) expect(m.verts[i + 2]).toBeGreaterThanOrEqual(-SOIL_DEPTH);
    expect(quads(wallMesh("brick"))).toBeGreaterThan(16);
  });

  it("reads a clear pixel as -1", () => {
    const c = cells("lantern.lit");
    expect(c[0]).toBe(-1);
    expect(c.some((v) => v === 10)).toBe(true); // lantern gold
  });

  it("composes matrices: b first, then a", () => {
    const m = mul(translate(10, 0, 0), rotY(Math.PI / 2));
    const [x, , z] = apply(m, 0, 0, 1);
    expect(x).toBeCloseTo(11, 5);
    expect(z).toBeCloseTo(0, 5);
    // the floor folds forward: its far edge comes toward the viewer
    const [, y2, z2] = apply(rotX(-Math.PI / 2), 0, -100, 0);
    expect(y2).toBeCloseTo(0, 5);
    expect(z2).toBeCloseTo(100, 5);
  });
});

describe("the dig's motion", () => {
  it("is flat at the top of the page and folded after most of a screen", () => {
    expect(heroPose(0, 900)).toEqual(FLAT);
    expect(heroPose(900, 900).fold).toBe(1);
    expect(heroPose(200, 900).fold).toBeGreaterThan(0);
    expect(heroPose(200, 900).fold).toBeLessThan(1);
  });

  it("unfolds a room as it rises to the middle of the screen", () => {
    expect(roomPose(0.6, 1).fold).toBe(0);
    expect(roomPose(0.1, 1).fold).toBe(1);
    expect(Math.sign(roomPose(0, -1).yaw)).toBe(-1);
  });

  it("eases in and out, and settles", () => {
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    expect(ease(0.5)).toBeCloseTo(0.5, 9);
    let p = FLAT;
    const to = { fold: 1, yaw: 0.5, pitch: 0.4 };
    for (let i = 0; i < 400 && !same(p, to); i++) p = approach(p, to, 16);
    expect(same(p, to)).toBe(true);
  });
});

describe("routes", () => {
  it("knows the brand's pages", () => {
    for (const p of ["/", "/how-it-works", "/builders", "/agents", "/brand", "/brand/"]) expect(isMarketing(p)).toBe(true);
    for (const p of ["/play", "/room/commons", "/build", "/map", "/player/ada"]) expect(isMarketing(p)).toBe(false);
  });

  it("dissolves into, out of and between the brand's pages, never room to room", () => {
    expect(dissolves("/", "/play")).toBe(true);
    expect(dissolves("/room/commons", "/")).toBe(true);
    expect(dissolves("/", "/brand#files")).toBe(true);
    expect(dissolves("/room/commons", "/room/threshold")).toBe(false);
    expect(dissolves("/brand", "/brand")).toBe(false);
  });
});
