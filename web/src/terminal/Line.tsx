// One terminal line. World text renders only as React text children; every
// clickable token is a real button (or a link built from validated parts).
// Tokens that only stand for a command (an exit, a thing, a person) are
// skipped by Tab, so the keyboard reaches the panels past a long log (A2):
// their commands are a few keys away at the prompt. Dialog tokens and links
// stay in the tab order.

import { type ReactNode, memo } from "react";
import { AiBadge } from "../ui/Badge.tsx";
import { TRIAL_TAG } from "./trial.ts";
import type { Act, Line, Token } from "./types.ts";

const GUTTER: Partial<Record<Line["kind"], string>> = {
  echo: "You typed",
  system: "Warren",
  hint: "Hint",
  error: "Error",
  warn: "Warning",
  receipt: "Receipt",
  // not a client line (no glyph): read out as the room's words, not a person's
  narration: "The room",
};

function TokenView(props: { t: Token; onAct: (a: Act) => void }): ReactNode {
  const { t, onAct } = props;
  const a = t.act;
  if (t.ai) return <> <AiBadge /></>;
  if (!a) return t.text;
  if ("href" in a) {
    return (
      <a className="tok tok-link" href={a.href} target="_blank" rel="noopener noreferrer">
        {t.text}
      </a>
    );
  }
  const kind = "go" in a ? "exit" : "player" in a ? "person" : "run" in a || "dialog" in a ? "cmd" : "item";
  return (
    <button type="button" className={`tok tok-${kind}`} tabIndex={kind === "cmd" ? undefined : -1} onClick={() => { onAct(a); }}>
      {t.text}
    </button>
  );
}

function Body(props: { line: Line; onAct: (a: Act) => void; reveal: number | null }): ReactNode {
  const { line, onAct, reveal } = props;
  if (line.kind === "narration") {
    // The room's voice: the world's echo mark, drawn here (never taken from
    // the text), then the room's words. No name, no tokens.
    const shown = reveal === null ? line.text : line.text.slice(0, reveal);
    return (
      <>
        <span className="narr-mark" aria-hidden="true">»</span>
        <span className="narr" aria-hidden={reveal === null ? undefined : true}>{shown}</span>
      </>
    );
  }
  if (reveal !== null) {
    const full = line.who ? `${line.who.name}${line.kind === "say" ? " says: " : " "}${line.text}` : line.text;
    return <span aria-hidden="true">{full.slice(0, reveal)}</span>;
  }
  if (line.who) {
    const who = (
      <>
        <button type="button" className="tok tok-person who" tabIndex={-1} onClick={() => { onAct({ player: line.who?.name ?? "" }); }}>
          <bdi>{line.who.name}</bdi>
        </button>
        {line.who.agent ? <AiBadge /> : null}
      </>
    );
    if (line.kind === "say") return <>{who}<span className="says"> says: </span><span className="speech">{line.text}</span></>;
    return <>{who} <span className="act">{line.text}</span></>;
  }
  if (line.tokens) {
    return (
      <>
        {line.tokens.map((t, i) => (
          // A line's tokens never reorder: their position is their identity.
          // eslint-disable-next-line react/no-array-index-key
          <TokenView key={i} t={t} onAct={onAct} />
        ))}
      </>
    );
  }
  return line.text;
}

/** The full text of a line, for screen readers while the visible copy types out. */
export function plainText(line: Line): string {
  if (line.who) return `${line.who.name}${line.who.agent ? " [AI]" : ""}${line.kind === "say" ? " says: " : " "}${line.text}`;
  return line.tokens ? line.tokens.map((t) => t.text).join("") : line.text;
}

export const LineView = memo(function LineView(props: { line: Line; onAct: (a: Act) => void; reveal: number | null }): ReactNode {
  const { line, onAct, reveal } = props;
  const label = GUTTER[line.kind];
  const cls = `ln ln-${line.lane} ln-${line.kind}${line.live ? " ln-live" : ""}${line.pending ? " ln-pending" : ""}${line.trial ? " ln-trial" : ""}`;
  if (line.kind === "echo") {
    return (
      <li className={cls} data-line={line.id}>
        <span className="gutter" aria-hidden="true" />
        <span className="sr-only">You typed: </span>
        <span className="echo-text">{line.text}</span>
        {line.pending ? <span className="dots" aria-label="waiting for the world" /> : null}
        {line.receipt ? <span className="receipt">{line.receipt}</span> : null}
      </li>
    );
  }
  return (
    <li className={cls} data-line={line.id}>
      <span className="gutter" aria-hidden="true" />
      {label ? <span className="sr-only">{label}: </span> : null}
      {reveal !== null ? <span className="sr-only">{plainText(line)}</span> : null}
      <span className="body">
        <Body line={line} onAct={onAct} reveal={reveal} />
      </span>
      {line.trial ? <span className="trial-tag">{TRIAL_TAG}</span> : null}
    </li>
  );
});
