// The scene sketcher (docs/design-web.md §1.3): a room's Scene spec, drawn
// by the renderer the world itself uses (scene.ts is generated from
// p/nym-warren001/scene, byte for byte) and checked by the same rules the
// world checks at RegisterRoom. In the Workshop it edits the Scene literal
// of the room's source in place.

import { type ReactNode, useId, useMemo, useRef, useState } from "react";
import { svgDataUri } from "../scene/SceneView.tsx";
import { Cols, MaxClauses, MaxSpec, Rows, floors, sprites, states, svg, validate, walls } from "../scene/scene.ts";
import { still } from "../scene/still.ts";
import { useCrispFit } from "../scene/useCrispFit.ts";
import { useReducedMotion } from "../session/settings.ts";
import { isExitName } from "../world/validate.ts";

/** The exits a room would have, from "north, east": names as the world spells them. */
export function exitsOf(s: string): string[] {
  return s.split(/[\s,;]+/).filter((e) => e !== "" && isExitName(e)).slice(0, 10);
}

/**
 * `spec` is the source's Scene literal, or null when the source has no single
 * literal to edit (the sketch then keeps its own spec, and says so).
 */
export function SceneSketch(props: { spec: string | null; onSpec: (spec: string) => void; exits: string }): ReactNode {
  const [own, setOwn] = useState("bg=stone;floor=wood");
  const spec = props.spec ?? own;
  const [state, setState] = useState("");
  const [exits, setExits] = useState(props.exits);
  // the last spec that passed, so a half-typed clause does not blank the picture
  const [good, setGood] = useState(spec);
  const problem = useMemo(() => validate(spec), [spec]); // "" or the world's own reason
  if (problem === "" && good !== spec) setGood(spec);
  const box = useRef<HTMLDivElement>(null);
  const fit = useCrispFit(box, null, 3);
  const reduce = useReducedMotion();
  const src = useMemo(() => {
    const s = svg(good, state, exitsOf(exits), []);
    return svgDataUri(reduce ? still(s) : s);
  }, [good, state, exits, reduce]);
  const ids = { spec: useId(), state: useId(), exits: useId(), msg: useId() };
  const clauses = spec.split(";").filter((c) => c.trim() !== "").length;
  const set = (v: string): void => { if (props.spec === null) setOwn(v); else props.onSpec(v); };
  return (
    <div className="sketch">
      <div className="workshop">
        <div className="workshop-form">
          <label className="field-label" htmlFor={ids.spec}>Scene</label>
          <textarea
            id={ids.spec} className="field-input workshop-spec" rows={3} spellCheck={false} autoComplete="off" maxLength={MaxSpec * 2}
            value={spec} onChange={(e) => { set(e.target.value); }} aria-describedby={ids.msg} aria-invalid={problem !== ""}
          />
          <p id={ids.msg} className={`field-msg ${problem === "" ? "field-ok" : "field-bad"}`} role="status" aria-live="polite">
            {problem === "" ? `A good scene: ${String(clauses)} of ${String(MaxClauses)} clauses.` : `The world would refuse it: ${problem}.`}
            {props.spec === null ? " (This room's Scene is not one string literal, so the sketch does not change its code.)" : ""}
          </p>
          <label className="field-label" htmlFor={ids.state}>State, as Show sets it (preview only)</label>
          <input id={ids.state} className="field-input field-small" value={state} placeholder="chest=open" onChange={(e) => { setState(e.target.value); }} spellCheck={false} autoComplete="off" />
          <label className="field-label" htmlFor={ids.exits}>Exits (preview only)</label>
          <input id={ids.exits} className="field-input field-small" value={exits} onChange={(e) => { setExits(e.target.value); }} spellCheck={false} autoComplete="off" />
        </div>
        <div className="workshop-art" ref={box}>
          <div className="frame">
            <img src={src} alt="Your scene, drawn as the world draws it" width={fit.width} height={fit.height} draggable={false} />
          </div>
        </div>
      </div>
      <details className="workshop-ref">
        <summary>What a scene can hold</summary>
        <p><b>Clauses</b>: <code>bg=</code>, <code>floor=</code>, <code>prop=[name:]sprite[.state]@x,y</code>, <code>light=…</code> (x 0–{Cols - 1}, y 0–{Rows - 1}), separated by <code>;</code>.</p>
        <p><b>Walls</b> (bg): {walls().join(", ")}</p>
        <p><b>Floors</b>: {floors().join(", ")}</p>
        <p><b>Props and lights</b>: {sprites().map((p) => { const st = states(p); return st ? `${p} (${st.join(", ")})` : p; }).join(", ")}</p>
      </details>
    </div>
  );
}
