// The Workshop (docs/design-web.md §1.3): sketch a room's scene and see it
// drawn by the renderer the world itself uses (scene.ts is generated from
// p/nym-warren001/scene, byte for byte), checked by the same rules the world
// checks at RegisterRoom. Nothing leaves the page: the realm is deployed with
// the builder's own key.

import { type ReactNode, useId, useMemo, useRef, useState } from "react";
import { svgDataUri } from "../scene/SceneView.tsx";
import { Cols, MaxClauses, MaxSpec, Rows, floors, sprites, states, svg, validate, walls } from "../scene/scene.ts";
import { still } from "../scene/still.ts";
import { useCrispFit } from "../scene/useCrispFit.ts";
import { useReducedMotion } from "../session/settings.ts";
import { Panel } from "../ui/Frame.tsx";
import { isExitName } from "../world/validate.ts";

/** The sample realm's scene (BuildPage), to start from. */
export const START_SPEC = "bg=brick;floor=wood;light=lantern@6,2;prop=chest@3,4";
const START_STATE = "chest=open";
const START_EXITS = "north east";

/** The exits a room would have, from "north, east": names as the world spells them. */
export function exitsOf(s: string): string[] {
  return s.split(/[\s,;]+/).filter((e) => e !== "" && isExitName(e)).slice(0, 10);
}

export function Workshop(): ReactNode {
  const [spec, setSpec] = useState(START_SPEC);
  const [state, setState] = useState(START_STATE);
  const [exits, setExits] = useState(START_EXITS);
  // the last spec that passed, so a half-typed clause does not blank the picture
  const [good, setGood] = useState(START_SPEC);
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
  return (
    <Panel title="Workshop: sketch a scene" id="workshop">
      <p className="muted">
        A room draws itself from its <code>Scene</code> spec on a {Cols}×{Rows} grid of 16-pixel tiles. Type one here and
        it is drawn as the world draws it, and checked as the world checks it.
      </p>
      <div className="workshop">
        <div className="workshop-form">
          <label className="field-label" htmlFor={ids.spec}>Scene</label>
          <textarea
            id={ids.spec} className="field-input workshop-spec" rows={4} spellCheck={false} autoComplete="off" maxLength={MaxSpec * 2}
            value={spec} onChange={(e) => { setSpec(e.target.value); }} aria-describedby={ids.msg} aria-invalid={problem !== ""}
          />
          <p id={ids.msg} className={`field-msg ${problem === "" ? "field-ok" : "field-bad"}`} role="status" aria-live="polite">
            {problem === "" ? `A good scene: ${String(clauses)} of ${String(MaxClauses)} clauses.` : `The world would refuse it: ${problem}.`}
          </p>
          <label className="field-label" htmlFor={ids.state}>State (what Show sets)</label>
          <input id={ids.state} className="field-input" value={state} onChange={(e) => { setState(e.target.value); }} spellCheck={false} autoComplete="off" />
          <label className="field-label" htmlFor={ids.exits}>Exits</label>
          <input id={ids.exits} className="field-input" value={exits} onChange={(e) => { setExits(e.target.value); }} spellCheck={false} autoComplete="off" />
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
    </Panel>
  );
}
