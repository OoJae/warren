// A person's avatar outside the scene: the scene's own avatar sprite (a
// trusted generated constant) in that person's tint, the only variable, and
// one from the fixed TINTS list.

import type { ReactNode } from "react";
import { art, artAvatar } from "../scene/sprites_gen.ts";
import { TINTS } from "../scene/tints.ts";

const cache = new Map<string, string>();

function uri(tint: string): string {
  const hit = cache.get(tint);
  if (hit) return hit;
  const safe = (TINTS as readonly string[]).includes(tint) ? tint : TINTS[0];
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 16 16" shape-rendering="crispEdges">` +
    `<defs>${art[artAvatar] ?? ""}</defs><use href="#avatar" xlink:href="#avatar" color="${safe}"/></svg>`;
  const u = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  cache.set(tint, u);
  return u;
}

export function Avatar(props: { tint: string; size?: number }): ReactNode {
  const s = props.size ?? 2;
  return <img className="avatar" src={uri(props.tint)} alt="" aria-hidden="true" width={16 * s} height={16 * s} />;
}
