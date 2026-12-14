// Runs the dig: loads the renderer (its own chunk) once the page is up,
// draws each room at its place on the page, and sleeps when nothing moves.

import { type RefObject, useEffect, useRef, useState } from "react";
import type { Dig, View } from "./voxel/renderer.ts";
import { FLAT, type Pose, approach, heroPose, roomPose, same } from "./scroll.ts";

export type DigRoom = { readonly spec: string; readonly state: string; readonly unlit?: boolean };

/** Art pixels a room's place is wide, so the turned room fits it. */
const ROOM_SPAN = 212;

export function useDig(
  canvas: RefObject<HTMLCanvasElement | null>,
  /** holds each room's place: an element with data-place="<room index>" (and data-side="±1") */
  root: RefObject<HTMLElement | null>,
  rooms: readonly DigRoom[],
  enabled: boolean,
): boolean {
  const [ready, setReady] = useState(false);
  const dig = useRef<Dig | null>(null);
  const kick = useRef<() => void>(() => {});
  const built = useRef<string[]>([]);
  const roomsRef = useRef(rooms);
  useEffect(() => { roomsRef.current = rooms; }, [rooms]);

  useEffect(() => {
    if (!enabled) return;
    let dead = false, raf = 0, last = 0;
    const poses: Pose[] = [];
    const run = (now: number): void => {
      raf = 0;
      const d = dig.current, cv = canvas.current;
      if (!d || !cv || dead) return;
      d.resize();
      const vh = window.innerHeight, dpr = d.ratio;
      const dt = last === 0 ? 16 : now - last;
      last = now;
      const views: View[] = [];
      let moving = false;
      for (const el of root.current?.querySelectorAll<HTMLElement>("[data-place]") ?? []) {
        const i = Number(el.dataset.place);
        const r = el.getBoundingClientRect();
        if (r.bottom < -vh * 0.25 || r.top > vh * 1.25) {
          poses[i] = i === 0 ? heroPose(window.scrollY, vh) : roomPose((r.top + r.height / 2 - vh / 2) / vh, (Number(el.dataset.side) || 1));
          continue;
        }
        const target = i === 0 ? heroPose(window.scrollY, vh) : roomPose((r.top + r.height / 2 - vh / 2) / vh, (Number(el.dataset.side) || 1));
        const cur = approach(poses[i] ?? target, target, dt);
        poses[i] = cur;
        if (!same(cur, target)) moving = true;
        let s: number, cx: number, cy: number;
        if (i === 0) {
          // the hero sits exactly on its picture's pixels while it is flat
          const img = el.querySelector("img")?.getBoundingClientRect() ?? r;
          // a folded room is smaller on screen than its flat picture: let it grow as it folds
          s = (img.width / 192) * (1 + 0.22 * cur.fold);
          cx = Math.round((img.left + img.width / 2) * dpr) / dpr;
          cy = Math.round((img.top + img.height / 2) * dpr) / dpr;
          const flat = cur.fold < 0.002 && same(cur, target) && same(target, FLAT);
          el.dataset.gl = flat ? "off" : "on";
          if (flat) continue;
        } else {
          s = r.width / ROOM_SPAN;
          cx = r.left + r.width / 2;
          cy = r.top + r.height / 2;
        }
        views.push({ room: i, cx, cy, s, fold: cur.fold, yaw: cur.yaw, pitch: cur.pitch, unlit: roomsRef.current[i]?.unlit });
      }
      d.frame(views);
      if (moving) raf = requestAnimationFrame(run);
      else last = 0;
    };
    const go = (): void => { if (raf === 0) raf = requestAnimationFrame(run); };
    kick.current = go;
    void import("./voxel/renderer.ts").then(({ Dig: D }) => {
      if (dead || !canvas.current) return;
      try {
        dig.current = new D(canvas.current);
      } catch {
        return; // no WebGL2: the pictures stay
      }
      built.current = [];
      roomsRef.current.forEach((r, i) => {
        dig.current?.setRoom(i, r.spec, r.state);
        built.current[i] = r.spec + "|" + r.state;
      });
      setReady(true);
      go();
    });
    const lost = (e: Event): void => { e.preventDefault(); dead = true; setReady(false); };
    const cv = canvas.current;
    cv?.addEventListener("webglcontextlost", lost);
    window.addEventListener("scroll", go, { passive: true });
    window.addEventListener("resize", go);
    return () => {
      dead = true;
      if (raf !== 0) cancelAnimationFrame(raf);
      cv?.removeEventListener("webglcontextlost", lost);
      window.removeEventListener("scroll", go);
      window.removeEventListener("resize", go);
      dig.current?.destroy();
      dig.current = null;
      setReady(false);
    };
  }, [enabled, canvas, root]);

  // rebuild a room whose scene changed (a live read, or the lever)
  useEffect(() => {
    const d = dig.current;
    if (!d || !ready) return;
    rooms.forEach((r, i) => {
      const key = r.spec + "|" + r.state;
      if (built.current[i] !== key) {
        d.setRoom(i, r.spec, r.state);
        built.current[i] = key;
      }
    });
    kick.current();
  }, [rooms, ready]);

  return ready;
}
