import type { CSSProperties, ReactNode } from "react";
import { Link } from "wouter";
import { TEMPLATES } from "../build/templates.ts";
import { Sprite } from "../brand/Sprite.tsx";
import { YOURS_LIT_SPEC } from "../landing/chambers.ts";
import { svg } from "../scene/scene.ts";
import { still } from "../scene/still.ts";
import { svgDataUri } from "../scene/SceneView.tsx";
import { network } from "../config/networks.ts";
import { REPO } from "./MarketingShell.tsx";
import { usePageTitle } from "./title.ts";
import {
  ATTACKS_DIR, DIG_EXCERPT, DIG_EXCERPT_PATH, FOR_BUILDERS, FOR_VISITORS, type Guarantee, KITTEST_EXCERPT, KITTEST_EXCERPT_PATH,
  MEASURED, TEMPLATE_EXCERPT, TEMPLATE_EXCERPT_PATH, TEMPLATE_FACTS, TEMPLATES_README, lineRange, linesOf,
} from "./builders/content.ts";
import { Gallery } from "./builders/Gallery.tsx";
import { Pic } from "./builders/Pic.tsx";
import "./builders.css";

// The chamber at the bottom of the front page's dig (landing/chambers.ts), with its lantern lit as it is when a visitor
// reaches for "Build a room" there, drawn by the world's renderer.
const CHAMBER = svgDataUri(still(svg(YOURS_LIT_SPEC, "", [], [])));
// counted from each template's source as the Workshop writes it (web/src/build/templates.ts)
const [FEWEST, MOST] = lineRange();
const { deploy, scenery, template, portal, total, prices } = MEASURED;

const src = (path: string): string => `${REPO}/blob/main/${path}`;

/**
 * A line's hanging indent, so a wrapped line reads as one: two tabs (the
 * pre's --tab) deeper than its own indent, never level with the next line's.
 * Tab stops count from the content edge, so a tab-indented line hangs by
 * whole tabs and its tabs still land on stops.
 */
function hang(line: string): CSSProperties {
  const lead = /^[\t ]*/.exec(line)?.[0] ?? "";
  const tabs = lead.split("\t").length - 1;
  const w = `calc(var(--tab) * ${String(tabs + 2)}ch + ${String(lead.length - tabs)}ch)`;
  return { paddingLeft: w, textIndent: `calc(-1 * ${w})` };
}

/** Quoted code, in the world's own face; comment lines set back. */
function Code({ text, caption, path }: { text: string; caption: string; path: string }): ReactNode {
  const lines = text.split("\n").map((t, n) => ({ n, t, cm: t.trimStart().startsWith("//") }));
  return (
    <figure className="bd-code">
      <pre><code>{lines.map((l) => <span key={l.n} className={l.cm ? "bd-cm" : undefined} style={hang(l.t)}>{l.t}</span>)}</code></pre>
      <figcaption>
        <span>{caption}</span>
        <a href={src(path)} target="_blank" rel="noopener noreferrer"><code>{path}</code><span aria-hidden="true"> ↗</span></a>
      </figcaption>
    </figure>
  );
}

function Guarantees({ title, items }: { title: string; items: readonly Guarantee[] }): ReactNode {
  return (
    <div className="bd-safe-col">
      <h3 className="mk-h3">{title}</h3>
      <ul className="bd-safe-list">
        {items.map((g) => (
          <li key={g.cannot}>
            <strong>{g.cannot}</strong> {g.because}
            {/* README.md, "The authority model": each row names the filetests in ATTACKS_DIR that pin it */}
            <span className="bd-proof">
              <span className="mk-label">{g.tests.length === 1 ? "Test" : "Tests"}</span>
              <span className="bd-proof-links">
                {g.tests.map((t) => <a key={t} href={src(`${ATTACKS_DIR}/${t}`)} target="_blank" rel="noopener noreferrer"><code>{t}</code></a>)}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Builders(): ReactNode {
  usePageTitle("Build a room");
  return (
    <div className="bd">
      <header className="mk-wrap mk-page-head bd-head">
        <div className="bd-head-copy">
          <p className="mk-label">Build a room</p>
          <h1 className="mk-h1">Dig a room of your <em>own</em>.</h1>
          {/* README.md, "In four lines" and "The authority model": a room is a realm; the world checks every reply before applying any of it */}
          <p className="mk-lede">
            A room is a realm you write in Gno: its replies, its puzzles, its picture. Start from a template, check it, deploy it, and dig a
            door to it from the world. The world checks every reply your code sends before it applies any of it.
          </p>
          <dl className="bd-glance">
            <div>
              <dt className="mk-label">lines of Gno in a template</dt>
              {/* counted from web/src/build/templates.ts (its header: "a whole room of 15 to 40 lines") */}
              <dd>{FEWEST} to {MOST}</dd>
            </div>
            <div>
              <dt className="mk-label">deposit to deploy a room with code</dt>
              {/* README.md, "Build a room", step 5 */}
              <dd>{deploy.deposit}</dd>
            </div>
            <div>
              <dt className="mk-label">deposit to dig a door to it</dt>
              {/* README.md, "Build a room", step 7 */}
              <dd>{portal.deposit}</dd>
            </div>
          </dl>
        </div>
        <figure className="bd-head-pic">
          <Pic src={CHAMBER} alt="An empty cave room with one lantern lit, waiting for its builder." className="bd-head-stage" />
          <figcaption className="mk-label">Its whole scene: <code>{YOURS_LIT_SPEC}</code></figcaption>
        </figure>
      </header>

      <section className="mk-wrap bd-sec" aria-labelledby="bd-tpl-h">
        <div className="bd-sec-head">
          <p className="mk-label">01 · Templates</p>
          <h2 id="bd-tpl-h" className="mk-h2">Start from a <em>template</em>.</h2>
          {/* web/src/build/templates.ts (header); gno/p/nym-warren001/templates/v1/README.md: "A room built only from templates is stateless" */}
          <p>
            The Workshop has seven rooms to start from, each one whole: it registers itself from its <code>init</code>, and its handler, where
            it has one, answers its verbs and hands anything else back to the world. A room built only from templates keeps nothing in its own
            realm, so its visitors pay it no storage deposit.
          </p>
        </div>
        <ul className="bd-tpls" aria-label="The Workshop's seven templates">
          {TEMPLATES.map((t) => {
            const f = TEMPLATE_FACTS[t.id];
            return (
              <li key={t.id} className="bd-tpl">
                <Sprite name={f.sprite} scale={3} className="bd-tpl-icon" />
                <h3 className="mk-h3">{t.label}</h3>
                {/* web/src/build/templates.ts: about, play */}
                <p>{t.about}</p>
                <dl className="bd-facts">
                  <div><dt className="mk-label">Players type</dt><dd><code>{t.play}</code></dd></div>
                  <div><dt className="mk-label">Its code</dt><dd>{linesOf(t)} lines</dd></div>
                  {/* gno/p/nym-warren001/templates/v1/README.md, "The templates" (TEMPLATE_FACTS) */}
                  <div><dt className="mk-label">Handler gas</dt><dd>{f.gas === null ? "None: it has no handler" : `${f.gas} a command`}</dd></div>
                </dl>
              </li>
            );
          })}
        </ul>
        <p className="bd-note">
          Handler gas is the template&apos;s handler alone, on its most expensive common path, as{" "}
          <a href={src(TEMPLATES_README)} target="_blank" rel="noopener noreferrer">the templates package</a> measured it. Deploying a template
          room measured {template.gas} gas and {template.stored} on a local chain; the Door&apos;s cellar stored {template.cellar}, a{" "}
          {template.deposit} deposit.
          {/* tools/sandbox/README.md, "The faucet" (MEASURED.template) */}
        </p>
      </section>

      <section className="mk-wrap bd-sec" aria-labelledby="bd-steps-h">
        <div className="bd-sec-head">
          <p className="mk-label">02 · Four steps</p>
          <h2 id="bd-steps-h" className="mk-h2">Write, check, deploy, <em>dig</em>.</h2>
          {/* README.md, "Build a room": the Workshop's steps */}
          <p>The Workshop takes a room through all four in the page, and shows the gnokey commands for the same package as another way.</p>
        </div>
        <ol className="bd-steps" aria-label="Four steps">
          <li className="bd-step">
            <div className="bd-step-copy">
              <span className="bd-step-n" aria-hidden="true">01</span>
              <h3 className="mk-h3">Write it</h3>
              {/* README.md, step 1; web/src/build/templates.ts (header): kit.Check first, kit.Unknown last */}
              <p>
                A room is a realm that registers itself from its <code>init</code>: a title, a blurb, a scene and the verbs it answers. Its
                handler runs in the visitor&apos;s transaction, under the room&apos;s own authority. It starts with <code>kit.Check</code> and
                ends with <code>kit.Unknown</code>, which hands anything else back to the world.
              </p>
            </div>
            <Code text={TEMPLATE_EXCERPT} caption="The Workshop's Container template" path={TEMPLATE_EXCERPT_PATH} />
          </li>
          <li className="bd-step">
            <div className="bd-step-copy">
              <span className="bd-step-n" aria-hidden="true">02</span>
              <h3 className="mk-h3">Check it</h3>
              {/* README.md, "Build a room": the Workshop's step 5, and step 4 (kittest) */}
              <p>
                The Workshop&apos;s check reads the code as the chain, the world, the kit and the templates would, and names the line that is
                wrong. It reads source only, so it cannot prove a room safe. For tests of your own, kittest replays a session you write down:
                each indented line is what you expect to read.
              </p>
            </div>
            <Code text={KITTEST_EXCERPT} caption="A kittest session, for the README's Lantern Room" path={KITTEST_EXCERPT_PATH} />
          </li>
          <li className="bd-step">
            <div className="bd-step-copy">
              <span className="bd-step-n" aria-hidden="true">03</span>
              <h3 className="mk-h3">Deploy it</h3>
              {/* README.md, "Build a room": the Workshop's steps 6 and 7, and steps 5 and 6 */}
              <p>
                Sign the package with your wallet, or with a throwaway key on a test network. The world takes the account that signs as the
                room&apos;s owner. A room with no code is listed at once. A room with code registers unlisted, and runs for no one until a
                steward has read it and listed it. On Onyx and mainnet, new code is parked for the network&apos;s review first.
              </p>
            </div>
            <div className="bd-cost">
              <p className="mk-label">Measured: a room with code</p>
              {/* README.md, "Build a room", step 5 (MEASURED.deploy, MEASURED.scenery) */}
              <dl>
                <div><dt className="mk-label">Gas</dt><dd>{deploy.gas}</dd></div>
                <div><dt className="mk-label">Stored</dt><dd>{deploy.stored}</dd></div>
                <div><dt className="mk-label">Deposit</dt><dd>{deploy.deposit}</dd></div>
              </dl>
              <p>A scenery room measured {scenery.gas} gas and {scenery.stored}.</p>
            </div>
          </li>
          <li className="bd-step">
            <div className="bd-step-copy">
              <span className="bd-step-n" aria-hidden="true">04</span>
              <h3 className="mk-h3">Dig a door</h3>
              {/* README.md, step 7; tools/launch.sh: "A room must be listed before anyone can dig a way into it" */}
              <p>
                Once the room is listed, dig a portal into it from the Portal Hall with your main key. Each builder gets one there, counted
                by who dug it, and on Onyx one in each of the hall&apos;s two wings. From your own room you may dig to any listed room.
              </p>
              {/* README.md, step 7 (MEASURED.portal) */}
              <p className="bd-measure">
                <span className="mk-label">Measured</span> {portal.first} gas for the hall&apos;s first portal to {portal.sixth} for its sixth,{" "}
                {portal.stored} stored: a {portal.deposit} deposit.
              </p>
            </div>
            <Code text={DIG_EXCERPT} caption="Dig, as the world declares it" path={DIG_EXCERPT_PATH} />
          </li>
        </ol>
        {/* README.md, "Costs (measured)" (MEASURED.total, MEASURED.prices) */}
        <p className="bd-note">
          In all, a builder needs {total.all}: the launch rooms locked {total.rooms} each in the rehearsal, and a portal about{" "}
          {portal.deposit}. The prices are {prices.gas} and {prices.byte}. A refused transaction still pays its fee.
        </p>
      </section>

      <section className="mk-wrap bd-sec" aria-labelledby="bd-safe-h">
        <div className="bd-sec-head">
          <p className="mk-label">03 · Guarantees</p>
          <h2 id="bd-safe-h" className="mk-h2">What a room <em>cannot</em> do.</h2>
          {/* README.md, opening, "In four lines" and "Why this needs Gno" */}
          <p>
            A room&apos;s code runs inside a visitor&apos;s transaction, under the room&apos;s own authority, and the VM confines it to its own
            realm. The world applies nothing from a reply until it has checked it against its own records.
          </p>
        </div>
        <div className="bd-safe">
          <Guarantees title="For a visitor" items={FOR_VISITORS} />
          <Guarantees title="For a builder" items={FOR_BUILDERS} />
        </div>
        {/* README.md, "The authority model" (its last row) and "Limits" */}
        <p className="bd-limit">
          <strong>What the world cannot stop:</strong> a room that charges its visitors a storage deposit, then collects the refund.
          Interrealm v2 has no read-only call. So rooms with code stay unlisted until the stewards have read them, and the web client caps
          the deposit of every command it sends.{" "}
          <a href={`${REPO}#the-authority-model`} target="_blank" rel="noopener noreferrer">The authority model, with the test for each row<span aria-hidden="true"> ↗</span></a>
        </p>
      </section>

      <section className="mk-wrap bd-sec" aria-labelledby="bd-rooms-h">
        <div className="bd-sec-head">
          <p className="mk-label">04 · Read live from {network.label}</p>
          <h2 id="bd-rooms-h" className="mk-h2">Rooms already <em>dug</em>.</h2>
          {/* README.md, "Scenes are data, not code": the client draws a scene from RoomJSON with a port of the world's renderer */}
          <p>Each is a realm with an owner, drawn here from what the world stores. The listed rooms, most visited first, up to twelve.</p>
        </div>
        <Gallery />
      </section>

      <section className="mk-wrap bd-sec bd-end" aria-labelledby="bd-end-h">
        <div className="bd-end-copy">
          <p className="mk-label">05 · The way on</p>
          <h2 id="bd-end-h" className="mk-h2">The Workshop is <em>open</em>.</h2>
          {/* README.md, "Build a room": the Workshop's seven steps, and its step 6 */}
          <p>
            Pick a template, name the room, edit its code, sketch its scene and check it; then deploy it and dig your way in, all in the page.
            With a throwaway key on a test network, the page simulates the deploy first and shows the gas, the fee and the storage deposit.
          </p>
          <div className="bd-cta">
            <Link href="/build" className="btn btn-gold btn-l">Open the Workshop</Link>
            <Link href="/how-it-works" className="mk-go">How it works <span aria-hidden="true">→</span></Link>
          </div>
        </div>
        <ul className="bd-more" aria-label="By hand">
          <li><a href={`${REPO}#build-a-room`} target="_blank" rel="noopener noreferrer">Build a room by hand<span aria-hidden="true"> ↗</span></a></li>
          <li><a href={src("docs/room-spec.md")} target="_blank" rel="noopener noreferrer">Every limit a room meets<span aria-hidden="true"> ↗</span></a></li>
          <li><a href={src(TEMPLATES_README)} target="_blank" rel="noopener noreferrer">The templates package<span aria-hidden="true"> ↗</span></a></li>
        </ul>
      </section>
    </div>
  );
}
