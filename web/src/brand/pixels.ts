import { palette } from "./brand_gen.ts";

export type Pixels = readonly { fill: string; d: string }[];

/**
 * A pixel grid as SVG paths, one per colour: each row's runs of one colour
 * become rectangles. Rows hold palette indexes ('0'..'f') or '#' for ink,
 * which is drawn in `ink` (currentColor unless given); '.' is clear.
 */
export function pixelPaths(rows: readonly string[], ink = "currentColor"): Pixels {
  const runs = new Map<string, string>();
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; ) {
      const c = row[x];
      let e = x + 1;
      while (e < row.length && row[e] === c) e++;
      if (c !== ".") runs.set(c, `${runs.get(c) ?? ""}M${x} ${y}h${e - x}v1h-${e - x}z`);
      x = e;
    }
  });
  return [...runs].sort(([a], [b]) => (a < b ? -1 : 1)).map(([c, d]) => ({ fill: c === "#" ? ink : palette[parseInt(c, 16)], d }));
}

/** A grid stored as one string of `w`-character rows, as the generated sprite grids are. */
export function rowsOf(grid: string, w = 16): string[] {
  const out: string[] = [];
  for (let i = 0; i < grid.length; i += w) out.push(grid.slice(i, i + w));
  return out;
}
