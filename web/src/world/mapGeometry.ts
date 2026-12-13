// Hit areas over MapSVG (docs/design-web.md §5.8): recompute the world's
// selection (render.gno mapSVG(nil): placed rooms that are listed or the
// spawn, within 5 cells of the spawn's cell) and lay them out as mapsvg's
// plan does. If the result disagrees with the SVG's viewBox, the caller drops
// the overlay and offers only the directory.

import type { RoomSummary } from "./types.ts";

export const CELL = 56;
export const MAP_RADIUS = 5;

export interface HitArea {
  readonly slug: string;
  readonly title: string;
  readonly listed: boolean;
  readonly count: number;
  /** viewBox units */
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface MapGeometry {
  readonly w: number;
  readonly h: number;
  readonly areas: readonly HitArea[];
}

export function viewBoxOf(svg: string): { w: number; h: number } | null {
  const m = /viewBox="0 0 (\d+) (\d+)"/.exec(svg.slice(0, 400));
  const w = m?.at(1);
  const h = m?.at(2);
  return w !== undefined && h !== undefined ? { w: Number(w), h: Number(h) } : null;
}

export function mapGeometry(rooms: readonly RoomSummary[], spawnPath: string): MapGeometry | null {
  const spawn = rooms.find((r) => r.path === spawnPath);
  const cx = spawn?.placed ? spawn.x : 0;
  const cy = spawn?.placed ? spawn.y : 0;
  const seenCell = new Set<string>();
  const picked = rooms.filter((r) => {
    if (!r.placed || !(r.listed || r.path === spawnPath)) return false;
    if (Math.abs(r.x - cx) > MAP_RADIUS || Math.abs(r.y - cy) > MAP_RADIUS) return false;
    const key = `${String(r.x)},${String(r.y)}`;
    if (seenCell.has(key)) return false;
    seenCell.add(key);
    return true;
  });
  const first = picked.at(0);
  if (first === undefined) return null;
  let minX = first.x, maxX = first.x, minY = first.y, maxY = first.y;
  for (const r of picked) {
    minX = Math.min(minX, r.x); maxX = Math.max(maxX, r.x);
    minY = Math.min(minY, r.y); maxY = Math.max(maxY, r.y);
  }
  return {
    w: (maxX - minX + 3) * CELL,
    h: (maxY - minY + 3) * CELL,
    areas: picked.map((r) => ({
      slug: r.slug, title: r.title, listed: r.listed, count: r.count,
      x: (r.x - minX + 1) * CELL, y: (r.y - minY + 1) * CELL, w: CELL, h: CELL,
    })),
  };
}
