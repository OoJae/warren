import type { ReactNode } from "react";
import { mark16, mark32, wordmark } from "./brand_gen.ts";
import { type Pixels, pixelPaths } from "./pixels.ts";

const MARK32 = pixelPaths(mark32);
const MARK16 = pixelPaths(mark16);
const WORD = pixelPaths(wordmark);

export type Art = { label?: string; className?: string };

export function Svg({ w, h, scale, paths, label, className }: Art & { w: number; h: number; scale: number; paths: Pixels }): ReactNode {
  return (
    <svg
      className={className}
      viewBox={`0 0 ${w} ${h}`}
      width={w * scale}
      height={h * scale}
      shapeRendering="crispEdges"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      {paths.map((p) => <path key={p.fill} fill={p.fill} d={p.d} />)}
    </svg>
  );
}

/** The mark: a W dug as tunnels through soil, its left chamber lit. Drawn at a whole number of screen pixels per art pixel. */
export function Mark({ size = 32, scale = 1, ...art }: Art & { size?: 16 | 32; scale?: number }): ReactNode {
  return <Svg w={size} h={size} scale={scale} paths={size === 16 ? MARK16 : MARK32} {...art} />;
}

/** WARREN in the brand's pixel letters, in the current text colour. */
export function Wordmark({ scale = 1, ...art }: Art & { scale?: number }): ReactNode {
  return <Svg w={60} h={9} scale={scale} paths={WORD} {...art} />;
}
