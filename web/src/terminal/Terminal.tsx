// The terminal (docs/design-web.md §5.6): the room's voice and yours.

import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useReducedMotion } from "../session/settings.ts";
import { useFx } from "../live/fx.ts";
import { LineView, plainText } from "./Line.tsx";
import { COMMAND_INPUT_ID, Prompt } from "./Prompt.tsx";
import { useTerminal } from "./store.ts";
import { blockDone, revealed } from "./typewriter.ts";
import { useCommands } from "./controller.tsx";
import type { Line } from "./types.ts";

function useTypewriter(lines: readonly Line[]): Map<number, number> {
  const reduce = useReducedMotion();
  const settle = useTerminal((s) => s.settle);
  const fresh = lines.filter((l) => l.fresh);
  const key = fresh.map((l) => l.id).join(",");
  const lengths = fresh.map((l) => plainText(l).length);
  const lengthsKey = lengths.join(",");
  // When the current block started, and the last animation frame's time.
  const [clock, setClock] = useState<{ key: string; start: number; now: number }>({ key: "", start: 0, now: 0 });

  useEffect(() => {
    if (key === "") return;
    if (reduce) {
      settle();
      return;
    }
    const lens = lengthsKey.split(",").map(Number);
    let t0: number | null = null;
    let raf = 0;
    const loop = (now: number): void => {
      t0 ??= now;
      if (blockDone(lens, now - t0)) {
        settle();
        return;
      }
      setClock({ key, start: t0, now });
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    const finish = (): void => { settle(); };
    window.addEventListener("keydown", finish, { once: true });
    window.addEventListener("pointerdown", finish, { once: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", finish);
      window.removeEventListener("pointerdown", finish);
    };
  }, [key, lengthsKey, reduce, settle]);

  const out = new Map<number, number>();
  if (key === "" || reduce) return out;
  if (clock.key !== key) {
    for (const l of fresh) out.set(l.id, 0);
    return out;
  }
  const r = revealed(lengths, clock.now - clock.start);
  fresh.forEach((l, i) => out.set(l.id, r[i] ?? 0));
  return out;
}

export function Terminal(props: { compact?: boolean }): ReactNode {
  const lines = useTerminal((s) => s.lines);
  const cmd = useCommands();
  const reveal = useTypewriter(lines);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const shake = useFx((s) => s.shake);
  // The stamp of the last shake that finished; a newer one shakes for 140 ms.
  const [shook, setShook] = useState(0);
  const reduce = useReducedMotion();
  const shaking = shake !== 0 && shake !== shook && !reduce;

  useEffect(() => {
    if (shake === 0) return;
    const t = setTimeout(() => { setShook(shake); }, 140);
    return () => { clearTimeout(t); };
  }, [shake]);

  // Lines that arrived while the reader was scrolled up (A3): a pill says how many.
  const [unseen, setUnseen] = useState(0);
  const seenCount = useRef(lines.length);
  // A new room's look taller than the terminal is held at its title (A3) until the reader scrolls or types.
  const pin = useRef<number | null>(null);
  const pinnedAt = useRef<number | null>(null);

  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    if (pin.current !== null) {
      if (pinnedAt.current !== null && Math.abs(el.scrollTop - pinnedAt.current) <= 2) return; // our own scroll
      pin.current = null; // the reader took over
    }
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    if (stick.current) setUnseen(0);
  }, []);

  const toBottom = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    pin.current = null;
    stick.current = true;
    el.scrollTop = el.scrollHeight;
    setUnseen(0);
  }, []);

  useLayoutEffect(() => {
    const added = lines.length - seenCount.current;
    seenCount.current = lines.length;
    if (added <= 0) return;
    const block = lines.slice(-added);
    let title: number | null = null;
    for (const l of block) if (l.kind === "title") title = l.id;
    if (title !== null) {
      pin.current = title;
      stick.current = true;
      setUnseen(0);
    } else if (block.some((l) => l.kind === "echo")) {
      // the reader acted: follow the latest
      pin.current = null;
      stick.current = true;
      setUnseen(0);
    } else if (pin.current !== null || !stick.current) {
      setUnseen((n) => n + added);
    }
  }, [lines]);

  // A click on the log's empty space (not a token, not a text selection) puts you at the prompt (A15).
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onClick = (e: MouseEvent): void => {
      const t = e.target;
      if (t instanceof Element && t.closest("button, a, summary, input")) return;
      if (window.getSelection()?.isCollapsed === false) return;
      document.getElementById(COMMAND_INPUT_ID)?.focus();
    };
    el.addEventListener("click", onClick);
    return () => { el.removeEventListener("click", onClick); };
  }, []);

  // Hold a pinned title, else stay at the bottom while stuck there.
  const place = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    if (pin.current !== null) {
      const node = el.querySelector<HTMLElement>(`[data-line="${String(pin.current)}"]`);
      const top = node && el.scrollHeight - node.offsetTop > el.clientHeight ? Math.max(0, node.offsetTop - 6) : el.scrollHeight;
      el.scrollTop = top;
      pinnedAt.current = el.scrollTop;
      return;
    }
    if (stick.current) el.scrollTop = el.scrollHeight;
  }, []);

  // While a pointer is down on the log, it holds still. A click is a press and
  // a release on the same element: pressing an exit while a room's look types
  // out finishes the typing (useTypewriter), and following the grown text then
  // would slide the exit from under the pointer and lose the click. Released,
  // the log catches up.
  const held = useRef(false);
  useEffect(() => {
    const release = (): void => {
      if (!held.current) return;
      held.current = false;
      requestAnimationFrame(place);
    };
    // a release outside the window may never come: a key or leaving the window lets go too
    const events = ["pointerup", "pointercancel", "keydown", "blur"] as const;
    for (const e of events) window.addEventListener(e, release);
    return () => {
      for (const e of events) window.removeEventListener(e, release);
    };
  }, [place]);

  // Every render (a line typing out grows it), unless the log is held.
  useLayoutEffect(() => {
    if (!held.current) place();
  });

  return (
    <section className={`terminal ${shaking ? "shake" : ""} ${props.compact ? "terminal-compact" : ""}`} aria-label="Terminal">
      {/* focusable, so the keyboard can scroll the log (A2; axe: scrollable-region-focusable) */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <div className="term-scroll" ref={scroller} onScroll={onScroll} onPointerDown={() => { held.current = true; }} tabIndex={0}>
        <div role="log" aria-live="polite" aria-relevant="additions" aria-label="What happens here">
          <ol className="term-log">
            {lines.map((l) => {
              const r = reveal.get(l.id);
              if (r === 0) return null;
              return <LineView key={l.id} line={l} onAct={cmd.act} reveal={r === undefined || r >= plainText(l).length ? null : r} />;
            })}
          </ol>
        </div>
      </div>
      {unseen > 0 ? (
        <button type="button" className="unseen" onClick={toBottom} aria-label={`${String(unseen)} new lines: scroll to the latest`}>
          ▼ {unseen > 99 ? "99+" : unseen} new
        </button>
      ) : null}
      <Prompt />
    </section>
  );
}
