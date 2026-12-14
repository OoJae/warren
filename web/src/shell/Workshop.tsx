// The Workshop (docs/design-web.md §1.3), where a player becomes a builder:
// pick a template, name the room, edit its one .gno file (gnomod.toml is
// written for it), sketch its scene, read what the room lint finds, deploy
// it with the connected key or with gnokey, then watch it through review
// and dig a way in from the Portal Hall. Everything the builder types is
// text in form fields; nothing of it is ever rendered as markup.

import { type ReactNode, useDeferredValue, useId, useMemo, useRef, useState } from "react";
import { DeploySection } from "../build/Deploy.tsx";
import { Editor, jumpTo } from "../build/Editor.tsx";
import { SceneSketch } from "../build/SceneSketch.tsx";
import { Submissions } from "../build/Watch.tsx";
import { type MemFile, ownAddressProblem, packageFiles, packageName, pathProblem, roomPath, sceneOf, withPackage, withScene } from "../build/files.ts";
import { type Finding, lintRoom } from "../build/lint.ts";
import { FIRST_TEMPLATE, TEMPLATES, type TemplateId, templateById } from "../build/templates.ts";
import { network } from "../config/networks.ts";
import { usePlay } from "../session/store.ts";
import { Panel } from "../ui/Frame.tsx";
import { ask } from "../ui/ask.tsx";

const PKG_NAME = /^[a-z][a-z0-9_]+$/u;
/** Stands in for the namespace until a key is connected or one is typed. */
const STAND_IN = "yourname";
/** The sandbox takes a room only under its signer's own address (files.ts, ownAddressProblem): no namespace to type. */
const OWN_ADDRESS_ONLY = network.key === "sandbox";

const SEVERITY: Record<Finding["severity"], string> = { error: "Error", warning: "Warning", note: "Note" };

function Step(props: { n: number; title: string; children: ReactNode }): ReactNode {
  const id = useId();
  return (
    <section className="ws-step" aria-labelledby={id}>
      <h3 className="ws-step-h" id={id}><span className="ws-n" aria-hidden="true">{props.n}</span> {props.title}</h3>
      {props.children}
    </section>
  );
}

function FindingRow(props: { f: Finding; main: string; jump: (line: number) => void }): ReactNode {
  const { f } = props;
  return (
    <li className={`lint-item lint-${f.severity}`}>
      <span className="lint-sev">{SEVERITY[f.severity]}</span>
      {f.line > 0 && f.file === props.main ? (
        <button type="button" className="lint-line" onClick={() => { props.jump(f.line); }} aria-label={`Go to line ${String(f.line)}`}>
          line {f.line}
        </button>
      ) : <span className="lint-line">{f.line > 0 ? `${f.file}:${String(f.line)}` : f.file}</span>}
      <span className="lint-msg">{f.message}</span>
      <span className="lint-cite">{f.cite}</span>
    </li>
  );
}

export function Workshop(): ReactNode {
  const master = usePlay((s) => s.control?.master ?? null);
  const [tid, setTid] = useState<TemplateId>(FIRST_TEMPLATE.id);
  const t = templateById(tid) ?? FIRST_TEMPLATE;
  const [ns, setNs] = useState("");
  const [name, setName] = useState(t.name);
  const [version, setVersion] = useState(1);
  const [source, setSource] = useState(() => t.source(t.name));
  const [sent, setSent] = useState(0);
  const area = useRef<HTMLTextAreaElement>(null);
  const ids = { ns: useId(), name: useId(), version: useId(), path: useId(), lint: useId() };

  const namespace = ns.trim() !== "" && !OWN_ADDRESS_ONLY ? ns.trim() : master ?? STAND_IN;
  const path = roomPath(namespace, name.trim(), version);
  const pkg = packageName(path);
  const files = packageFiles(path, source);
  const main = files.at(1)?.name ?? "room.gno";
  // the check reads a moment behind the typing, so the editor never waits for it
  const lagPath = useDeferredValue(path);
  const lagSource = useDeferredValue(source);
  const report = useMemo(() => lintRoom(packageFiles(lagPath, lagSource), { path: lagPath, signer: master }), [lagPath, lagSource, master]);
  const problem = pathProblem(path) || (OWN_ADDRESS_ONLY ? ownAddressProblem(path, master) : "");
  const scene = sceneOf(source);

  const pick = async (next: TemplateId): Promise<void> => {
    const n = templateById(next);
    if (!n || next === tid) return;
    const edited = source !== t.source(pkg);
    if (edited && !(await ask({ title: "Start from another template?", lines: ["Your edits to this room are replaced by the new template's code."], yes: "Replace my edits" }))) return;
    setTid(next);
    setName(n.name);
    setSource(n.source(n.name));
  };

  const rename = (v: string): void => {
    setName(v);
    const p = packageName(roomPath(namespace, v.trim(), version));
    if (PKG_NAME.test(p)) setSource((s) => withPackage(s, p));
  };

  const errors = report.findings.filter((f) => f.severity !== "note");
  const notes = report.findings.filter((f) => f.severity === "note");
  const blocked = problem !== "" ? `The path is not one the chain accepts: ${problem}.`
    : namespace === STAND_IN && master === null ? null
      : report.errors > 0 ? `Fix what the check calls an error first (${String(report.errors)}).`
        : null;
  const jump = (line: number): void => { jumpTo(area.current, line); };

  return (
    <Panel title="Workshop" id="workshop">
      <p className="muted">
        Start from a template, make it yours, and deploy it with your own key: it becomes a realm on {network.label}, and
        a room in the Warren.
      </p>

      <Step n={1} title="Pick a template">
        <fieldset className="picks">
          <legend className="sr-only">Template</legend>
          {TEMPLATES.map((x) => (
            <label key={x.id} className={`pick ${x.id === tid ? "pick-on" : ""}`}>
              <input type="radio" name="template" value={x.id} checked={x.id === tid} onChange={() => { void pick(x.id); }} />
              <span className="pick-label">{x.label}</span>
              <span className="pick-about">{x.about}</span>
              <span className="pick-play">Players type: <code>{x.play}</code></span>
            </label>
          ))}
        </fieldset>
      </Step>

      <Step n={2} title="Name it">
        <div className="ws-path">
          <div className="field">
            <label className="field-label" htmlFor={ids.ns}>Namespace</label>
            {OWN_ADDRESS_ONLY ? (
              <input
                id={ids.ns} className="field-input field-small" value={master ?? ""} placeholder="your address" readOnly spellCheck={false} autoComplete="off"
                aria-describedby={ids.path}
              />
            ) : (
              <input
                id={ids.ns} className="field-input field-small" value={ns} placeholder={master ?? STAND_IN} spellCheck={false} autoComplete="off"
                onChange={(e) => { setNs(e.target.value); }} aria-describedby={ids.path}
              />
            )}
          </div>
          <div className="field">
            <label className="field-label" htmlFor={ids.name}>Room name</label>
            <input id={ids.name} className="field-input field-small" value={name} spellCheck={false} autoComplete="off" onChange={(e) => { rename(e.target.value); }} aria-describedby={ids.path} />
          </div>
          <div className="field field-narrow">
            <label className="field-label" htmlFor={ids.version}>Version</label>
            <input
              id={ids.version} className="field-input field-small" type="number" min={1} max={99} value={version}
              onChange={(e) => { const v = Number(e.target.value); if (Number.isInteger(v) && v >= 1 && v <= 99) setVersion(v); }} aria-describedby={ids.path}
            />
          </div>
        </div>
        <p id={ids.path} className={`field-msg ${problem === "" ? "" : "field-bad"}`}>
          <code>{path}</code>
          {problem !== "" ? ` ${problem}.`
            : OWN_ADDRESS_ONLY ? ` On the sandbox a room goes under its signer's own address${master === null ? ", yours once you connect a key" : ""}: the sandbox refuses any other namespace.`
              : master === null && ns.trim() === "" ? " Your address is the namespace once you connect a key: it is always yours." : ""}
        </p>
      </Step>

      <Step n={3} title="Write it">
        <Editor value={source} onChange={setSource} label={`${main} (your room)`} area={area} describedBy={ids.lint} />
        <details className="modfile">
          <summary><code>gnomod.toml</code>, written for you</summary>
          <pre className="code"><code>{files.at(0)?.body ?? ""}</code></pre>
        </details>
      </Step>

      <Step n={4} title="Sketch its scene">
        <SceneSketch key={tid} spec={scene?.value ?? null} onSpec={(v) => { setSource((s) => withScene(s, v)); }} exits={tid === "itemgate" ? "up" : "north"} />
      </Step>

      <Step n={5} title="Check it">
        <div className="lint" id={ids.lint} aria-live="polite">
          <p className={report.errors > 0 ? "field-bad" : report.warnings > 0 ? "warn-text" : "field-ok"}>
            {report.errors === 0 && report.warnings === 0
              ? "Nothing the check knows to look for is wrong."
              : `${String(report.errors)} ${report.errors === 1 ? "error" : "errors"}, ${String(report.warnings)} ${report.warnings === 1 ? "warning" : "warnings"}.`}
            {" "}
            <span className="muted">It reads the code as the chain, the world, the kit and the templates would; it cannot prove a room safe.</span>
          </p>
          {errors.length > 0 ? <ul className="lint-list">{errors.map((f, i) => <FindingRow key={`${f.rule}-${String(i)}`} f={f} main={main} jump={jump} />)}</ul> : null}
          {notes.length > 0 ? (
            <details className="lint-notes">
              <summary>{notes.length} {notes.length === 1 ? "note" : "notes"}</summary>
              <ul className="lint-list">{notes.map((f, i) => <FindingRow key={`${f.rule}-${String(i)}`} f={f} main={main} jump={jump} />)}</ul>
            </details>
          ) : null}
        </div>
      </Step>

      <Step n={6} title="Deploy it">
        <DeploySection
          path={path} namespace={namespace} files={files} main={main} blocked={blocked}
          onMarked={(fs: readonly MemFile[]) => { const b = fs.find((f) => f.name === main)?.body; if (b !== undefined) setSource(b); }}
          onSent={() => { setSent((n) => n + 1); }}
        />
      </Step>

      <Step n={7} title="Watch it, and dig a way in">
        <Submissions current={path} sent={sent} />
      </Step>
    </Panel>
  );
}
