// The front page's tunnel (shaft.ts): a shaft dug down the outer edges of
// the dig, and a lantern that goes down it as the page scrolls, lighting the
// shaft behind it and each side passage it passes, until it walks into the
// empty chamber at the bottom and lights that. It lies under the rooms' canvas,
// so a room hides the lantern while it is in the room. Wide screens only: on
// a phone the chambers fill the width and leave no edge to dig.

import { type CSSProperties, type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { Sprite } from "../brand/Sprite.tsx";
import { palette } from "../brand/brand_gen.ts";
import { type Chamber, type Tunnel as Plan, at, line, plan } from "./shaft.ts";

const NARROW = "(max-width: 860px)";
/** Where the lantern keeps to on a run down: this far down the screen. */
const ANCHOR = 0.55;

const SHADOW = palette[1] ?? "#2b2233";
const DARK_WOOD = palette[7] ?? "#5a3a26";
const WOOD = palette[8] ?? "#8b5a33";

type Geo = { readonly plan: Plan; readonly top: number; readonly width: number; readonly height: number; readonly u: number };

export function Tunnel({ root, moving, onArrive }: {
  /** the front page: its .ld-dig and that section's .ld-ch chambers */
  root: RefObject<HTMLElement | null>;
  /** false under reduced motion: the shaft is drawn, and nothing travels it */
  moving: boolean;
  onArrive: (arrived: boolean) => void;
}): ReactNode {
  const [geo, setGeo] = useState<Geo | null>(null);
  const svg = useRef<SVGSVGElement | null>(null);
  const trail = useRef<SVGPathElement | null>(null);
  const lamp = useRef<SVGGElement | null>(null);
  const near = useRef<SVGCircleElement | null>(null);
  const far = useRef<SVGCircleElement | null>(null);
  const stubs = useRef<(SVGPathElement | null)[]>([]);

  // measure where the chambers are, whenever the page's layout changes
  useEffect(() => {
    const el = root.current;
    const dig = el?.querySelector<HTMLElement>(".ld-dig");
    if (!el || !dig) return;
    const narrow = window.matchMedia(NARROW);
    const measure = (): void => {
      if (narrow.matches) {
        setGeo(null);
        return;
      }
      const rb = el.getBoundingClientRect(), db = dig.getBoundingClientRect();
      const arts = [...dig.querySelectorAll<HTMLElement>(".ld-ch")];
      const pad = parseFloat(getComputedStyle(arts[0] ?? dig).paddingLeft) || 32;
      // one pixel of the tunnel's art, in CSS px: the lantern is 16 of them
      const u = pad >= 52 ? 3 : 2;
      const snap = (v: number): number => Math.round(v / u) * u;
      const chambers: Chamber[] = [];
      const bounds: number[] = [];
      arts.forEach((art, k) => {
        const st = art.querySelector<HTMLElement>(".ld-ch-stage");
        if (!st) return;
        const sb = st.getBoundingClientRect();
        const left = (Number(st.dataset.side) || 1) < 0;
        chambers.push({
          x: snap((left ? sb.left - pad / 2 : sb.right + pad / 2) - rb.left),
          cx: snap((sb.left + sb.right) / 2 - rb.left),
          cy: snap((sb.top + sb.bottom) / 2 - db.top),
        });
        if (k > 0) bounds.push(snap(art.getBoundingClientRect().top - db.top));
      });
      const p = plan(chambers, bounds);
      setGeo(p ? { plan: p, top: db.top - rb.top, width: rb.width, height: db.height, u } : null);
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    ro.observe(dig);
    return () => { ro.disconnect(); };
  }, [root]);

  // move the lantern with the page
  useEffect(() => {
    const el = root.current;
    if (!geo || !moving || !el) return;
    const { plan: t, u } = geo;
    let raf = 0, arrived = false;
    const frame = (): void => {
      raf = 0;
      const a = window.innerHeight * ANCHOR - (el.getBoundingClientRect().top + geo.top);
      const p = at(t, a);
      const x = Math.round(p.x / u) * u, y = Math.round(p.y / u) * u;
      trail.current?.style.setProperty("stroke-dashoffset", String(t.total - p.s));
      lamp.current?.setAttribute("transform", `translate(${String(x - 8 * u)} ${String(y - 9 * u)})`);
      for (const c of [near.current, far.current]) {
        c?.setAttribute("cx", String(x));
        c?.setAttribute("cy", String(y));
      }
      t.stubs.forEach((st, i) => {
        const path = stubs.current[i];
        if (p.s >= st.s) path?.setAttribute("data-lit", "");
        else path?.removeAttribute("data-lit");
      });
      if (p.arrived !== arrived) {
        arrived = p.arrived;
        if (arrived) svg.current?.setAttribute("data-arrived", "");
        else svg.current?.removeAttribute("data-arrived");
        onArrive(arrived);
      }
    };
    const go = (): void => { if (raf === 0) raf = requestAnimationFrame(frame); };
    go();
    window.addEventListener("scroll", go, { passive: true });
    window.addEventListener("resize", go);
    return () => {
      if (raf !== 0) cancelAnimationFrame(raf);
      window.removeEventListener("scroll", go);
      window.removeEventListener("resize", go);
      if (arrived) onArrive(false);
    };
  }, [geo, moving, root, onArrive]);

  if (!geo) return null;
  const { plan: t, u } = geo;
  const band = 8 * u;
  const shaft = line(t.main);
  const all = shaft + t.stubs.map((s) => line([s.from, s.to])).join("");
  const stroke = { fill: "none", strokeWidth: band, strokeLinecap: "square", strokeLinejoin: "miter" } as const;
  return (
    <svg ref={svg} className="ld-tunnel" width={geo.width} height={geo.height} style={{ top: geo.top }} aria-hidden="true" focusable="false" shapeRendering="crispEdges">
      <defs>
        {/* the light, stepped as the rooms' pools are: half the pixels lifted a step, then a second step near the flame */}
        <pattern id="ld-tn-far" width={2 * u} height={2 * u} patternUnits="userSpaceOnUse">
          <rect width={2 * u} height={2 * u} fill={SHADOW} />
          <rect width={u} height={u} fill={DARK_WOOD} />
          <rect x={u} y={u} width={u} height={u} fill={DARK_WOOD} />
        </pattern>
        <pattern id="ld-tn-near" width={2 * u} height={2 * u} patternUnits="userSpaceOnUse">
          <rect width={2 * u} height={2 * u} fill={DARK_WOOD} />
          <rect width={u} height={u} fill={WOOD} />
          <rect x={u} y={u} width={u} height={u} fill={WOOD} />
        </pattern>
        <mask id="ld-tn-mask" maskUnits="userSpaceOnUse" x="0" y="0" width={geo.width} height={geo.height}>
          <path d={all} stroke="#fff" {...stroke} />
        </mask>
      </defs>
      <path d={all} stroke={SHADOW} {...stroke} />
      {moving ? (
        <>
          <path ref={trail} d={shaft} stroke="url(#ld-tn-far)" strokeDasharray={t.total} strokeDashoffset={t.total} {...stroke} />
          {t.stubs.map((s, i) => (
            <path
              key={String(s.from[1])}
              ref={(p) => { stubs.current[i] = p; }}
              className="ld-tn-stub"
              d={line([s.from, s.to])}
              stroke="url(#ld-tn-far)"
              style={{ "--len": String(Math.abs(s.to[0] - s.from[0])) } as CSSProperties}
              {...stroke}
            />
          ))}
          <g mask="url(#ld-tn-mask)">
            {/* the flame's pool, a step brighter than the trail it leaves, and a step brighter again close to it */}
            <circle ref={far} r={20 * u} fill={DARK_WOOD} cx={-100} cy={-100} />
            <circle ref={near} r={11 * u} fill="url(#ld-tn-near)" cx={-100} cy={-100} />
          </g>
          <g ref={lamp} className="ld-tn-lamp" transform="translate(-100 -100)">
            <Sprite name="lantern.lit" scale={u} />
          </g>
        </>
      ) : null}
    </svg>
  );
}
