// The hero: a room's pixel-art scene, drawn here from RoomJSON with the
// generated renderer (byte-identical to the world's SceneSVG) and shown as an
// <img> of a data URI, so nothing in it can run (docs/design-web.md §3.12, §5.5).

import { type ReactNode, useEffect, useMemo, useState } from "react";
import type { Room } from "../world/types.ts";
import { useReducedMotion } from "../session/settings.ts";
import { svg } from "./scene.ts";
import { still } from "./still.ts";
import { sceneAlt } from "./alt.ts";
import type { Fit } from "./scale.ts";

export function svgDataUri(svgText: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`;
}

/** The scene SVG a ghost sees of this room, or null for an unlisted room (its words and scene are withheld). */
export function sceneSvgOf(room: Room, isSpawn: boolean): string | null {
  if (!room.listed && !isSpawn) return null;
  return svg(room.scene, room.state, room.exits.map((e) => e.dir), room.here.map((h) => h.name));
}

export function Scene(props: { room: Room; fit: Fit; isSpawn: boolean }): ReactNode {
  const { room, fit, isSpawn } = props;
  const reduce = useReducedMotion();
  const src = useMemo(() => {
    const s = sceneSvgOf(room, isSpawn);
    return s === null ? null : svgDataUri(reduce ? still(s) : s);
  }, [room, isSpawn, reduce]);

  // A 4-step dissolve when the room changes (not when someone arrives): the
  // old scene fades out over the new one. State adjusted during render, as
  // React recommends for "reset when a prop changes".
  const [shown, setShown] = useState<{ slug: string; src: string | null }>({ slug: room.slug, src });
  const [leaving, setLeaving] = useState<string | null>(null);
  if (shown.slug !== room.slug || shown.src !== src) {
    if (shown.slug !== room.slug && !reduce && shown.src !== null) setLeaving(shown.src);
    setShown({ slug: room.slug, src });
  }
  // Belt and braces: if CSS animations are off, drop the old scene anyway.
  useEffect(() => {
    if (leaving === null) return;
    const t = setTimeout(() => { setLeaving(null); }, 400);
    return () => { clearTimeout(t); };
  }, [leaving]);

  const box = { width: `${String(fit.width)}px`, height: `${String(fit.height)}px` };
  return (
    <div className="scene" style={box}>
      {shown.src !== null ? (
        <img
          key={shown.slug}
          className={`scene-img ${leaving !== null ? "scene-enter" : ""}`}
          src={shown.src}
          alt={sceneAlt(room)}
          width={fit.width}
          height={fit.height}
          draggable={false}
          onAnimationEnd={() => { setLeaving(null); }}
        />
      ) : (
        <div className="scene-unlisted" role="img" aria-label="An unlisted room">
          <span>An unlisted room</span>
        </div>
      )}
      {leaving !== null ? <img className="scene-img scene-leave" src={leaving} alt="" aria-hidden="true" width={fit.width} height={fit.height} /> : null}
      {reduce ? null : <div className="scene-vignette" aria-hidden="true" />}
    </div>
  );
}
