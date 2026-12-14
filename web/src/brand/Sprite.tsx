import type { ReactNode } from "react";
import { grids } from "../landing/voxel/grids_gen.ts";
import { type Art, Svg } from "./Mark.tsx";
import { type Pixels, pixelPaths, rowsOf } from "./pixels.ts";

// The sprite grids are 20 KB: kept out of Mark.tsx, which the game's top bar uses.
const spriteCache = new Map<string, Pixels>();

/** One of the world's own sprites (tools/tiles/sprites), by its file name: "lantern.lit", "wall-brick". */
export function Sprite({ name, scale = 1, ...art }: Art & { name: string; scale?: number }): ReactNode {
  let paths = spriteCache.get(name);
  if (!paths) {
    const g = grids[name];
    if (g === undefined) return null;
    paths = pixelPaths(rowsOf(g));
    spriteCache.set(name, paths);
  }
  return <Svg w={16} h={16} scale={scale} paths={paths} {...art} />;
}
