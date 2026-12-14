import type { ReactNode } from "react";
import { Link } from "wouter";
import { Sprite } from "../brand/Sprite.tsx";
import { WORLD_PATH } from "../config/networks.ts";
import { useReducedMotion } from "../session/settings.ts";
import { COSTS, DESCRIBE_NOTE, LIMIT, MARKS, RULES, STEPS } from "./howitworks/content.ts";
import { Flow } from "./howitworks/Flow.tsx";
import { Rich } from "./howitworks/Rich.tsx";
import { REPO } from "./MarketingShell.tsx";
import { usePageTitle } from "./title.ts";
import "./howitworks.css";

/** A repository path on GitHub, as the main branch has it. */
const gh = (path: string): string => `${REPO}/blob/main/${path}`;
const base = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

function Source({ path, hash = "" }: { path: string; hash?: string }): ReactNode {
  return (
    <a className="hw-src" href={gh(path) + hash} target="_blank" rel="noopener noreferrer">
      {base(path)}
      <span aria-hidden="true"> ↗</span>
    </a>
  );
}

export function HowItWorks(): ReactNode {
  usePageTitle("How it works");
  const still = useReducedMotion();
  return (
    <div className={`hw${still ? " is-still" : ""}`}>
      <header className="mk-wrap mk-page-head">
        <p className="mk-label">How it works</p>
        <h1 className="mk-h1">Every reply is <em>checked</em>.</h1>
        {/* README.md "In four lines": the world calls the room's crossing function inside the player's transaction */}
        <p className="mk-lede">
          Each room in Warren is a realm someone deployed, and its code runs inside your transaction. This is what the world does with
          one command, step by step, and the rules that keep a room&apos;s code inside its own room.
        </p>
        {/* docs/api.md, World: playing */}
        <p className="hw-head-meta">
          <code>{WORLD_PATH}</code>
          <code>Do(command string) string</code>
        </p>
      </header>

      <section className="mk-wrap hw-sec" aria-labelledby="hw-steps-h">
        <div className="hw-sec-head">
          <p className="mk-label">The pipeline</p>
          <h2 id="hw-steps-h" className="mk-h2">What happens when you <em>type</em></h2>
          {/* docs/ARCHITECTURE.md "Follow one command"; world.gno: Do */}
          <p>
            A command such as <code>pull lever</code> is one call to the world realm. The world reads it, answers what it can itself, hands
            the rest to the room, and keeps nothing the room asks for until it has checked all of it.
          </p>
        </div>

        <Flow />

        <ol className="hw-steps" aria-label="The steps of one command">
          {STEPS.map((s) => (
            <li key={s.n} className={`hw-step${s.room ? " hw-step-room" : ""}`}>
              <span className="hw-num" aria-hidden="true">{s.n}</span>
              <div className="hw-step-head">
                {s.room ? <p className="mk-label">In the room&apos;s realm</p> : null}
                <h3 className="mk-h3">{s.title}</h3>
              </div>
              <div className="hw-step-body">
                <p><Rich text={s.body} /></p>
                <dl className="hw-facts">
                  <div>
                    <dt className="mk-label">Code</dt>
                    <dd>{s.code.map((c) => <code key={c}>{c}</code>)}</dd>
                  </div>
                  {s.limits.length > 0 ? (
                    <div>
                      <dt className="mk-label">Limits</dt>
                      <dd>{s.limits.map((l) => <span key={l} className="hw-limit">{l}</span>)}</dd>
                    </div>
                  ) : null}
                  <div>
                    <dt className="mk-label">Source</dt>
                    <dd>{s.files.map((f) => <Source key={f} path={f} />)}</dd>
                  </div>
                </dl>
              </div>
            </li>
          ))}
        </ol>

        <p className="hw-note"><Sprite name="lantern.lit" scale={2} className="hw-note-icon" /> <span>{DESCRIBE_NOTE}</span></p>

        <div className="hw-costs">
          <table className="hw-table">
            {/* README.md "Costs (measured)": gnodev v1.8.1 launch rehearsal; the Onyx tour ran up to 6% above */}
            <caption>
              <span className="mk-label">What one command costs</span>
              <span>
                Gas used and bytes stored per transaction, measured in a launch rehearsal on a local gnodev v1.8.1. On the Onyx tour
                the same commands ran up to 6% higher. No command in the rehearsal or the tour used more than 20M gas.
              </span>
            </caption>
            <thead>
              <tr>
                <th scope="col">Command</th>
                <th scope="col">Gas used</th>
                <th scope="col">Stored</th>
              </tr>
            </thead>
            <tbody>
              {COSTS.map(([what, gas, stored]) => (
                <tr key={what}>
                  <th scope="row"><Rich text={what} /></th>
                  <td>{gas}</td>
                  <td>{stored}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mk-wrap hw-sec" aria-labelledby="hw-rules-h">
        <div className="hw-sec-head">
          <p className="mk-label">The rules</p>
          <h2 id="hw-rules-h" className="mk-h2">What a room&apos;s code <em>cannot</em> do</h2>
          {/* README.md "The authority model" and Architecture (22 hostile realms; 28 filetests) */}
          <p>
            Each rule is pinned by a test that plays a hostile room against the world and asserts the exact refusal. The suite has 22
            hostile realms and 28 filetests; here are nine of them.
          </p>
        </div>
        <ul className="hw-rules">
          {RULES.map((r) => (
            <li key={r.file} className="hw-rule">
              <h3 className="hw-card-h">{r.threat}</h3>
              <p><Rich text={r.rule} /></p>
              <div className="hw-said">
                <p className="mk-label">{r.label}</p>
                <code>{r.said}</code>
              </div>
              <p className="hw-proof"><span className="mk-label">Proven by</span> <Source path={r.file} /></p>
            </li>
          ))}
        </ul>
      </section>

      <section className="mk-wrap hw-sec" aria-labelledby="hw-marks-h">
        <div className="hw-sec-head">
          <p className="mk-label">The records</p>
          <h2 id="hw-marks-h" className="mk-h2">Marks the world <em>keeps</em></h2>
          <p>
            Besides refusing bad replies, the world records where each thing came from, which key signed a command, which players are
            AI, and which rooms someone has read.
          </p>
        </div>
        <ul className="hw-marks">
          {MARKS.map((m) => (
            <li key={m.title} className="hw-mark">
              <Sprite name={m.sprite} scale={4} />
              <h3 className="hw-card-h">{m.title}</h3>
              <p><Rich text={m.body} /></p>
              <div className="hw-said">
                <p className="mk-label">{m.label}</p>
                <code>{m.said}</code>
              </div>
              <p className="hw-proof">
                <span className="mk-label">Proven by</span> {m.files.map((f) => <Source key={f} path={f} />)}
              </p>
            </li>
          ))}
        </ul>
      </section>

      <section className="mk-wrap hw-sec" aria-labelledby="hw-limit-h">
        <div className="hw-sec-head">
          <p className="mk-label">The limit</p>
          <h2 id="hw-limit-h" className="mk-h2">What it cannot <em>stop</em></h2>
          <p>Everything above is enforced by the world&apos;s code. One cost is not.</p>
        </div>
        <div className="hw-limit-panel">
          <h3 className="hw-card-h">{LIMIT.title}</h3>
          <p><Rich text={LIMIT.body} /></p>
          <p className="hw-proof">
            <span className="mk-label">Measured by</span> <Source path={LIMIT.files[0]} />
            <span className="mk-label">More limits</span> <Source path={LIMIT.files[1]} hash="#limits" />
          </p>
        </div>
      </section>

      <section className="mk-wrap hw-end" aria-labelledby="hw-end-h">
        <p className="mk-label">Your turn</p>
        <h2 id="hw-end-h" className="mk-h2">Walk in, or build a <em>room</em>.</h2>
        {/* README.md "In four lines" (ghosts walk in with no wallet); src/landing/Landing.tsx (the Workshop checks a room against the rules the world enforces) */}
        <p>Look around as a ghost with nothing to install, or write a room in Gno and check it in the Workshop before you deploy it.</p>
        <div className="hw-cta">
          <Link href="/play" className="btn btn-gold btn-l">Walk in</Link>
          <Link href="/builders" className="mk-go">Build a room <span aria-hidden="true">→</span></Link>
        </div>
      </section>
    </div>
  );
}
