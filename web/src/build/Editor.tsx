// The Workshop's code editor (docs/design-web.md §1.3): a plain textarea
// with a line-number gutter, nothing more, so the page stays light. Tab
// indents; Escape, then Tab, moves on (the keyboard is never trapped).
// Builder-written text stays text: it is a textarea's value, never markup.

import { type ReactNode, type RefObject, useId, useRef } from "react";

/** Put the caret at the start of `line` (1-based) and scroll it into view. */
export function jumpTo(el: HTMLTextAreaElement | null, line: number): void {
  if (!el) return;
  const lines = el.value.split("\n");
  const n = Math.max(1, Math.min(line, lines.length));
  let at = 0;
  for (let i = 0; i < n - 1; i++) at += (lines[i]?.length ?? 0) + 1;
  el.focus();
  el.setSelectionRange(at, at + (lines[n - 1]?.length ?? 0));
  const lh = parseFloat(getComputedStyle(el).lineHeight) || 18;
  el.scrollTop = Math.max(0, (n - 4) * lh);
}

export function Editor({ value, onChange, label, area, describedBy }: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  area: RefObject<HTMLTextAreaElement | null>;
  describedBy?: string;
}): ReactNode {
  const gutter = useRef<HTMLPreElement>(null);
  const escaped = useRef(false);
  const id = useId();
  const hint = useId();
  const count = value.split("\n").length;
  const numbers = Array.from({ length: count }, (_, i) => String(i + 1)).join("\n");
  return (
    <div className="editor">
      <label className="field-label" htmlFor={id}>{label}</label>
      <div className="editor-box frame">
        <pre className="editor-gutter" ref={gutter} aria-hidden="true">{numbers}</pre>
        <textarea
          id={id}
          ref={area}
          className="editor-text"
          value={value}
          wrap="off"
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          aria-describedby={[hint, describedBy ?? ""].join(" ").trim()}
          rows={Math.min(Math.max(count + 1, 16), 34)}
          onChange={(e) => { onChange(e.target.value); }}
          onScroll={(e) => { if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop; }}
          onKeyDown={(e) => {
            if (e.key === "Escape") { escaped.current = true; return; }
            if (e.key === "Tab" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && !escaped.current) {
              e.preventDefault();
              const el = e.currentTarget;
              el.setRangeText("\t", el.selectionStart, el.selectionEnd, "end");
              onChange(el.value);
            }
            escaped.current = false;
          }}
        />
      </div>
      <p id={hint} className="field-hint">Tab indents. Press Escape, then Tab, to move on.</p>
    </div>
  );
}
