// A question the app asks before the player's own GNOT moves (a tip, a
// storage deposit), in the app's own pixel dialog rather than the browser's
// confirm(). One question at a time: a newer one answers an open one "no".

import { type ReactNode, useCallback } from "react";
import { create } from "zustand";
import { Button } from "./Button.tsx";
import { Dialog } from "./Dialog.tsx";

export interface Question {
  readonly title: string;
  readonly lines: readonly string[];
  /** label and value pairs shown as facts (an address is shown whole) */
  readonly facts?: readonly (readonly [string, string])[];
  /** the label of the button that says yes */
  readonly yes: string;
}

interface AskState {
  readonly q: Question | null;
  readonly answer: ((yes: boolean) => void) | null;
}

const useAsk = create<AskState>()(() => ({ q: null, answer: null }));

/** Asks the player; resolves true only when they press the yes button. */
export function ask(q: Question): Promise<boolean> {
  useAsk.getState().answer?.(false);
  return new Promise<boolean>((resolve) => {
    const answer = (yes: boolean): void => {
      if (useAsk.getState().answer === answer) useAsk.setState({ q: null, answer: null });
      resolve(yes);
    };
    useAsk.setState({ q, answer });
  });
}

export function AskDialog(): ReactNode {
  const q = useAsk((s) => s.q);
  const answer = useAsk((s) => s.answer);
  const no = useCallback((): void => { answer?.(false); }, [answer]);
  return (
    <Dialog open={q !== null} title={q?.title ?? ""} onClose={no}>
      {q ? (
        <>
          {q.lines.map((l) => <p key={l} className="dialog-lede">{l}</p>)}
          {q.facts && q.facts.some(([, v]) => v !== "") ? (
            <dl className="facts ask-facts">
              {q.facts.filter(([, v]) => v !== "").map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v.startsWith("g1") ? <code>{v}</code> : v}</dd></div>)}
            </dl>
          ) : null}
          <div className="dialog-actions">
            <Button variant="gold" onClick={() => { answer?.(true); }}>{q.yes}</Button>
            <Button variant="ghost" onClick={no}>Not now</Button>
          </div>
        </>
      ) : null}
    </Dialog>
  );
}
