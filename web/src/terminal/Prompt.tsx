// The command line: a gold prompt, a block cursor, history (↑/↓), Tab
// completion (Tab with nothing to complete moves focus on), Esc to clear, Ctrl+L to clear the screen, and any printable key
// (or /) focuses it from anywhere on the page.

import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { complete } from "../command/complete.ts";
import { usePlay } from "../session/store.ts";
import { usePlayer } from "../world/queries.ts";
import { cleanName } from "../text/sanitize.ts";
import { useCommands } from "./controller.tsx";
import { useTerminal } from "./store.ts";

export const COMMAND_INPUT_ID = "command";

function isTyping(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (el instanceof HTMLElement && el.isContentEditable);
}

export function Prompt(): ReactNode {
  const cmd = useCommands();
  const play = usePlay();
  const me = usePlayer(play.status === "playing" ? play.master : null).data ?? null;
  const history = useTerminal((s) => s.history);
  const [value, setValue] = useState("");
  const [caretAtEnd, setCaretAtEnd] = useState(true);
  const [hIndex, setHIndex] = useState<number | null>(null);
  const [cands, setCands] = useState<{ list: readonly string[]; prefix: string; i: number } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const draft = useRef("");

  // Any printable key (or /) focuses the command line from anywhere.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent): void => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTyping(document.activeElement) || document.querySelector("dialog[open]")) return;
      if (e.key === "/" || (e.key.length === 1 && e.key !== " ")) {
        if (e.key === "/") e.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); };
  }, []);

  const who = me ? cleanName(me.name) : "ghost";
  const where = cmd.room?.slug ?? "…";

  const submit = (): void => {
    const v = value;
    setValue("");
    setHIndex(null);
    setCands(null);
    setCaretAtEnd(true);
    cmd.run(v);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === "Enter") {
      e.preventDefault();
      submit();
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      if (history.length === 0) return;
      e.preventDefault();
      if (hIndex === null) draft.current = value;
      const up = e.key === "ArrowUp";
      const next = hIndex === null ? (up ? history.length - 1 : null) : up ? Math.max(0, hIndex - 1) : hIndex + 1 >= history.length ? null : hIndex + 1;
      setHIndex(next);
      setValue(next === null ? draft.current : (history[next] ?? ""));
      setCaretAtEnd(true);
    } else if (e.key === "Tab" && !e.shiftKey && value.trim() !== "") {
      // Tab completes; with nothing to complete it moves focus on as usual (never a keyboard trap)
      if (cands && cands.list.length > 1) {
        e.preventDefault();
        const i = (cands.i + 1) % cands.list.length;
        setCands({ ...cands, i });
        setValue(`${cands.prefix}${cands.list[i] ?? ""}`);
        return;
      }
      const c = complete(value, { room: cmd.room, inventory: me?.inventory ?? [], self: me?.name ?? null });
      const only = c.candidates.at(0);
      if (c.candidates.length === 0) return;
      e.preventDefault();
      if (c.candidates.length === 1 && only !== undefined) {
        setValue(`${c.prefix}${only} `);
        setCands(null);
      } else if (c.candidates.length > 1) {
        setCands({ list: c.candidates, prefix: c.prefix, i: -1 });
      }
    } else if (e.key === "Escape") {
      setValue("");
      setCands(null);
      setHIndex(null);
    } else if (e.key === "l" && e.ctrlKey) {
      e.preventDefault();
      useTerminal.getState().clear();
    }
  };

  const syncCaret = (): void => {
    const el = input.current;
    if (el) setCaretAtEnd(el.selectionStart === el.value.length && el.selectionEnd === el.value.length);
  };

  return (
    <div className="prompt-wrap">
      {cands && cands.list.length > 1 ? (
        <div className="cands" role="status" aria-live="polite">
          {cands.list.slice(0, 12).map((c, i) => (
            <span key={c} className={i === cands.i ? "cand cand-on" : "cand"}>
              {c}
            </span>
          ))}
          <span className="cand-help">Tab to cycle</span>
        </div>
      ) : null}
      <form
        className="prompt"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label htmlFor={COMMAND_INPUT_ID} className="prompt-label">
          <span className="prompt-who">{who}</span>
          <span className="prompt-at">@</span>
          <span className="prompt-where">{where}</span>
          <span className="prompt-chev" aria-hidden="true"> ›</span>
        </label>
        <div className={`cmdline ${caretAtEnd ? "caret-block" : ""}`}>
          <span className="cmd-mirror" aria-hidden="true">
            {value}
            <span className="cursor" />
          </span>
          <input
            ref={input}
            id={COMMAND_INPUT_ID}
            className="cmd-input"
            aria-label="Command"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="send"
            maxLength={400}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setCands(null);
              syncCaret();
            }}
            onKeyDown={onKeyDown}
            onKeyUp={syncCaret}
            onClick={syncCaret}
            onSelect={syncCaret}
          />
        </div>
        <button type="submit" className="prompt-send" aria-label="Send command">
          ⏎
        </button>
      </form>
    </div>
  );
}
