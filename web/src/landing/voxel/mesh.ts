// Voxel geometry from the world's sprite grids (docs/brand.md, "the dig").
//
// A room is three kinds of solid, each built flat, as the chain draws it, in
// voxel units of one art pixel:
//
//   the wall   the 192×16 strip, its face at z = 0, a slab behind it
//   the floor  the 192×112 rest, its face at z = 0, soil under it; the
//              renderer folds it down about the seam (y = 0) to lie flat
//   a piece    one sprite, its base at y = 0, thickened from its outline
//              in so it reads as a solid, not a cut-out
//
// Faces carry the art pixel they came from (so the light pools, dithered in
// art space, stay put as the room folds) and a shade: 0 for a face the light
// falls on (front and top), 1 for one turned from it (the palette's next
// darker step). Faces of one colour on one plane are merged; faces between
// two solid voxels are never made.

import { grids } from "./grids_gen.ts";

export const ART_W = 192;
export const WALL_H = 16;
export const FLOOR_H = 112;
export const WALL_DEPTH = 4;
export const SOIL_DEPTH = 10;

/**
 * Interleaved int16 vertices: x, y, z, 2·art x, 2·art y, colour | shade << 4.
 * Art coordinates are doubled so a pixel's centre is a whole number.
 */
export const STRIDE = 6;

export type Mesh = { readonly verts: Int16Array; readonly index: Uint32Array };

class Builder {
  private v: number[] = [];
  private ix: number[] = [];
  private n = 0;

  /** A quad from four corners in order around it (front side counter-clockwise), with each corner's art position. */
  quad(c: readonly (readonly number[])[], art: readonly (readonly number[])[], colour: number, shade: number): void {
    const cs = colour | (shade << 4);
    for (let i = 0; i < 4; i++) this.v.push(c[i][0], c[i][1], c[i][2], Math.round(art[i][0] * 2), Math.round(art[i][1] * 2), cs);
    const b = this.n;
    this.ix.push(b, b + 1, b + 2, b, b + 2, b + 3);
    this.n += 4;
  }

  mesh(): Mesh {
    return { verts: Int16Array.from(this.v), index: Uint32Array.from(this.ix) };
  }
}

/** A sprite's grid as palette indexes, -1 for clear. */
export function cells(id: string): Int8Array {
  const g = grids[id] ?? "";
  const out = new Int8Array(256).fill(-1);
  for (let i = 0; i < 256 && i < g.length; i++) if (g[i] !== ".") out[i] = parseInt(g[i], 16);
  return out;
}

/** runs calls f(x0, x1, value) for each run of one value along a row of n, skipping runs of `skip`. */
function runs(n: number, at: (x: number) => number, f: (x0: number, x1: number, v: number) => void, skip = -1): void {
  for (let x = 0; x < n; ) {
    const v = at(x);
    let e = x + 1;
    while (e < n && at(e) === v) e++;
    if (v !== skip) f(x, e, v);
    x = e;
  }
}

/** The soil under a floor and behind a wall: dark wood, with a speck of wood or stone here and there. */
export function soil(x: number, j: number): number {
  const h = Math.imul(x * 73856093 ^ j * 19349663, 0x9e3779b1) >>> 0;
  if (h % 29 === 0) return 8;
  if (h % 31 === 0) return 2;
  return 7;
}

/** A row-major ART_W-wide image of a 16×16 tile repeated across `rows` rows. */
function tiled(id: string, rows: number, rowOffset = 0): Int8Array {
  const t = cells(id);
  const out = new Int8Array(ART_W * rows);
  for (let y = 0; y < rows; y++) for (let x = 0; x < ART_W; x++) out[y * ART_W + x] = t[((y + rowOffset) % 16) * 16 + (x % 16)];
  return out;
}

/** The back wall: its face (art rows 0..15) at z = 0, WALL_DEPTH deep, its top the colour of its top row. */
export function wallMesh(wall: string): Mesh {
  const img = tiled(`wall-${wall}`, WALL_H);
  const b = new Builder();
  const at = (x: number, y: number): number => (img[y * ART_W + x] < 0 ? 0 : img[y * ART_W + x]);
  for (let y = 0; y < WALL_H; y++) {
    const top = WALL_H - y;
    runs(ART_W, (x) => at(x, y), (x0, x1, c) => {
      b.quad([[x0, top - 1, 0], [x1, top - 1, 0], [x1, top, 0], [x0, top, 0]], [[x0, y + 1], [x1, y + 1], [x1, y], [x0, y]], c, 0);
    });
  }
  // the top, seen from above once the room folds
  runs(ART_W, (x) => at(x, 0), (x0, x1, c) => {
    b.quad([[x0, WALL_H, 0], [x1, WALL_H, 0], [x1, WALL_H, -WALL_DEPTH], [x0, WALL_H, -WALL_DEPTH]], [[x0, 0.5], [x1, 0.5], [x1, 0.5], [x0, 0.5]], c, 0);
  });
  // the two ends
  for (const [x, nx] of [[0, -1], [ART_W, 1]] as const) {
    for (let y = 0; y < WALL_H; y++) {
      const c = at(x === 0 ? 0 : ART_W - 1, y);
      const top = WALL_H - y, ax = x === 0 ? 0.5 : ART_W - 0.5;
      const q: number[][] = nx < 0
        ? [[0, top - 1, -WALL_DEPTH], [0, top - 1, 0], [0, top, 0], [0, top, -WALL_DEPTH]]
        : [[x, top - 1, 0], [x, top - 1, -WALL_DEPTH], [x, top, -WALL_DEPTH], [x, top, 0]];
      b.quad(q, [[ax, y + 0.5], [ax, y + 0.5], [ax, y + 0.5], [ax, y + 0.5]], c, 1);
    }
  }
  return b.mesh();
}

/**
 * The floor, flat: art row 16 + d at y = -d, its face at z = 0, SOIL_DEPTH
 * of soil behind it. Its front edge (d = 112) and its sides are cut faces
 * that show the soil in layers.
 */
export function floorMesh(floor: string): Mesh {
  const img = tiled(`floor-${floor}`, FLOOR_H, 0);
  const b = new Builder();
  const at = (x: number, d: number): number => (img[d * ART_W + x] < 0 ? 0 : img[d * ART_W + x]);
  for (let d = 0; d < FLOOR_H; d++) {
    const ay = 16 + d;
    runs(ART_W, (x) => at(x, d), (x0, x1, c) => {
      b.quad([[x0, -d - 1, 0], [x1, -d - 1, 0], [x1, -d, 0], [x0, -d, 0]], [[x0, ay + 1], [x1, ay + 1], [x1, ay], [x0, ay]], c, 0);
    });
  }
  // the layers: the floor's own colour on top, then soil
  const layer = (x: number, j: number, d: number): number => (j === 0 ? at(x, d) : soil(x, j));
  // front edge, y = -112, faces -y (the viewer, once folded)
  for (let j = 0; j < SOIL_DEPTH; j++) {
    const ay = 16 + FLOOR_H - 0.5;
    runs(ART_W, (x) => layer(x, j, FLOOR_H - 1), (x0, x1, c) => {
      b.quad([[x0, -FLOOR_H, -j - 1], [x1, -FLOOR_H, -j - 1], [x1, -FLOOR_H, -j], [x0, -FLOOR_H, -j]], [[x0, ay], [x1, ay], [x1, ay], [x0, ay]], c, 0);
    });
  }
  // the sides, x = 0 (faces -x) and x = 192 (faces +x)
  for (const side of [0, ART_W] as const) {
    const px = side === 0 ? 0 : ART_W - 1, ax = px + 0.5;
    for (let j = 0; j < SOIL_DEPTH; j++) {
      runs(FLOOR_H, (d) => layer(px, j, d), (d0, d1, c) => {
        const q: number[][] = side === 0
          ? [[0, -d1, -j - 1], [0, -d1, -j], [0, -d0, -j], [0, -d0, -j - 1]]
          : [[side, -d1, -j], [side, -d1, -j - 1], [side, -d0, -j - 1], [side, -d0, -j]];
        b.quad(q, [[ax, 16 + d1 - 0.5], [ax, 16 + d1 - 0.5], [ax, 16 + d0 + 0.5], [ax, 16 + d0 + 0.5]], c, 1);
      });
    }
  }
  return b.mesh();
}

/**
 * How thick each pixel of a sprite is: half-depth 1 at its outline, one more
 * for each pixel further in, up to `max`. 0 where it is clear.
 */
export function thickness(px: Int8Array, max: number): Int8Array {
  const k = new Int8Array(256);
  for (let i = 0; i < 256; i++) k[i] = px[i] < 0 ? 0 : 127;
  // chessboard distance from the clear pixels and the grid's edge, by repeated erosion
  for (let level = 1; level <= max; level++) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const i = y * 16 + x;
        if (k[i] !== 127) continue;
        let edge = false;
        for (let dy = -1; dy <= 1 && !edge; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx, yy = y + dy;
            if (xx < 0 || yy < 0 || xx > 15 || yy > 15 || (k[yy * 16 + xx] !== 127 && k[yy * 16 + xx] < level)) {
              edge = true;
              break;
            }
          }
        }
        if (edge) k[i] = level;
      }
    }
  }
  for (let i = 0; i < 256; i++) if (k[i] === 127) k[i] = max;
  return k;
}

/**
 * A piece: sprite `id` with its base at y = 0 and its art pixel (0, 0) at art
 * (ax, ay). Free-standing pieces are thick about z = 0; one on the wall
 * (`mounted`) stands out from it, z = 0 to its thickness.
 */
export function pieceMesh(id: string, ax: number, ay: number, mounted: boolean): Mesh {
  const px = cells(id);
  const k = thickness(px, mounted ? 2 : 3);
  const b = new Builder();
  const front = (i: number): number => k[i];
  const back = (i: number): number => (mounted ? 0 : -k[i]);
  const has = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < 16 && y < 16 && px[y * 16 + x] >= 0;
  const centre = (x: number, y: number): number[] => [ax + x + 0.5, ay + y + 0.5];
  for (let y = 0; y < 16; y++) {
    const top = 16 - y;
    // the front, merged along the row where colour and thickness agree
    runs(16, (x) => (px[y * 16 + x] < 0 ? -1 : px[y * 16 + x] * 16 + front(y * 16 + x)), (x0, x1, v) => {
      const c = v >> 4, z = v & 15;
      b.quad([[x0, top - 1, z], [x1, top - 1, z], [x1, top, z], [x0, top, z]], [[ax + x0, ay + y + 1], [ax + x1, ay + y + 1], [ax + x1, ay + y], [ax + x0, ay + y]], c, 0);
    });
    if (!mounted) {
      runs(16, (x) => (px[y * 16 + x] < 0 ? -1 : px[y * 16 + x] * 16 + front(y * 16 + x)), (x0, x1, v) => {
        const c = v >> 4, z = -(v & 15);
        b.quad([[x1, top - 1, z], [x0, top - 1, z], [x0, top, z], [x1, top, z]], [[ax + x1, ay + y + 1], [ax + x0, ay + y + 1], [ax + x0, ay + y], [ax + x1, ay + y]], c, 1);
      });
    }
    for (let x = 0; x < 16; x++) {
      const i = y * 16 + x;
      if (px[i] < 0) continue;
      const c = px[i], z1 = front(i), z0 = back(i);
      const a = centre(x, y), art = [a, a, a, a];
      // each side shows where this column is thicker than its neighbour
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        const n = has(x + dx, y + dy) ? (y + dy) * 16 + x + dx : -1;
        const nz1 = n < 0 ? 0 : front(n), nz0 = n < 0 ? 0 : back(n);
        const spans: [number, number][] = n < 0 ? [[z0, z1]] : [[Math.max(nz1, z0), z1], [z0, Math.min(nz0, z1)]];
        for (const [lo, hi] of spans) {
          if (hi <= lo) continue;
          if (dx === -1) b.quad([[x, top - 1, lo], [x, top - 1, hi], [x, top, hi], [x, top, lo]], art, c, 1);
          else if (dx === 1) b.quad([[x + 1, top - 1, hi], [x + 1, top - 1, lo], [x + 1, top, lo], [x + 1, top, hi]], art, c, 1);
          else if (dy === -1) b.quad([[x, top, hi], [x + 1, top, hi], [x + 1, top, lo], [x, top, lo]], art, c, 0); // top: lit
          else b.quad([[x, top - 1, lo], [x + 1, top - 1, lo], [x + 1, top - 1, hi], [x, top - 1, hi]], art, c, 1);
        }
      }
    }
  }
  return b.mesh();
}
