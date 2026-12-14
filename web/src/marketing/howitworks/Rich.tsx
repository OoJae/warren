import type { ReactNode } from "react";
import { spans } from "./content.ts";

/** A line of the page's own copy, its backticked words set as code. React children only: no HTML is parsed. */
export function Rich({ text }: { text: string }): ReactNode {
  return spans(text).map((s) => (s.code ? <code key={s.off}>{s.text}</code> : <span key={s.off}>{s.text}</span>));
}
