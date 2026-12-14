import { type ReactNode, useEffect, useRef, useState } from "react";
import { SCENE_H, SCENE_W, crispFit } from "../../scene/scale.ts";

/**
 * A room's scene as a crisp pixel <img>: as large as its box allows at a
 * whole number of device pixels per art pixel (scene/scale.ts). The box
 * keeps its place while `src` is null, and shows nothing.
 */
export function Pic({ src, alt, className }: { src: string | null; alt: string; className: string }): ReactNode {
  const box = useRef<HTMLDivElement | null>(null);
  const [k, setK] = useState(1);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = (): void => { setK(crispFit(el.clientWidth, el.clientHeight, window.devicePixelRatio || 1).k); };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => { ro.disconnect(); };
  }, []);
  return (
    <div ref={box} className={className}>
      {src === null ? null : <img src={src} alt={alt} width={SCENE_W * k} height={SCENE_H * k} draggable={false} />}
    </div>
  );
}
