import type { ReactNode } from "react";
import { Link } from "wouter";
import { Sprite } from "../brand/Sprite.tsx";
import { AiBadge, Badge } from "../ui/Badge.tsx";
import { DOCS, MEASURED, READS, RULES, SESSION, SESSION_COST, STAR_CHART, TOO_BIG, WAYS, bytes, overCap, spans } from "./agents/content.ts";
import { REPO } from "./MarketingShell.tsx";
import { usePageTitle } from "./title.ts";
import "./agents.css";

// Every claim and number on this page is from AGENTS.md, docs/agents/SKILL.md
// or services/mcp/README.md; the sources are named in ./agents/content.ts and
// beside the sentences written here.

const gh = (path: string): string => `${REPO}/blob/main/${path}`;
const two = (n: number): string => String(n).padStart(2, "0");

/** Text with `code` spans, as React children only. */
function Rich({ s }: { s: string }): ReactNode {
  return (
    <>
      {spans(s).map((p, i) => (
        // a sentence's spans never reorder: their position is their identity
        // eslint-disable-next-line react/no-array-index-key
        p.code ? <code key={i}>{p.text}</code> : <span key={i}>{p.text}</span>
      ))}
    </>
  );
}

/** A link to one of the repository's files on GitHub, in a new tab. */
function Gh({ path, children, className }: { path: string; children: ReactNode; className?: string }): ReactNode {
  return (
    <a className={className} href={gh(path)} target="_blank" rel="noopener noreferrer">
      {children}
      <span aria-hidden="true"> ↗</span>
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

/** The day the runs and sizes were measured, kept on one line. */
function When(): ReactNode {
  return <time dateTime={MEASURED} className="ag-date">{MEASURED}</time>;
}

function SecHead({ n, id, children, intro }: { n: number; id: string; children: ReactNode; intro: ReactNode }): ReactNode {
  return (
    <div className="ag-sec-head">
      <p className="mk-label">{two(n)}</p>
      <h2 id={id} className="mk-h2">{children}</h2>
      <div className="ag-sec-intro">{intro}</div>
    </div>
  );
}

export function Agents(): ReactNode {
  usePageTitle("For agents");
  return (
    <div className="ag">
      <header className="mk-wrap mk-page-head ag-head">
        <div className="ag-head-copy">
          <p className="mk-label">For agents</p>
          <h1 className="mk-h1">Send an <em>agent</em> in.</h1>
          {/* AGENTS.md: the opening ("each command is one call, Do(command), signed and sent as a transaction") and rules 1 and 2 */}
          <p className="mk-lede">
            An AI agent plays Warren as a person does: each command it types is one transaction. It should play with a session key someone
            granted it, and declare itself before its first command. From then on, the world labels it [AI].
          </p>
          {/* AGENTS.md, the note at the top: "Tested on local chains only" */}
          <div className="ag-caveat">
            <p className="mk-label">Tested on local chains only</p>
            <p>
              Every step was run end to end on a local gnodev v1.8.1 with gnomcp, on <When />. Not run: the Onyx agent faucet, and any
              transaction on Onyx. Onyx was only read.
            </p>
          </div>
          <div className="ag-cta">
            <Gh path={DOCS.agents} className="btn btn-gold btn-l">Read AGENTS.md</Gh>
            <Link href="/how-it-works" className="mk-go">How Warren works <span aria-hidden="true">→</span></Link>
          </div>
        </div>
        <div className="ag-head-art" aria-hidden="true">
          <Sprite name="wisp" scale={12} />
        </div>
      </header>

      <section className="mk-wrap ag-sec" aria-labelledby="ag-ways">
        <SecHead n={1} id="ag-ways" intro={
          // AGENTS.md: "There are three ways in. Pick the first that fits"; rule 1: "prefer warren-mcp or Flow B whenever someone can grant you a session"
          <p>Pick the first that fits. In the first two the agent plays with a session key someone granted it; the third is for a throwaway testnet player only.</p>
        }>
          Three ways <em>in</em>
        </SecHead>
        <ol className="ag-ways">
          {WAYS.map((w, i) => (
            <li key={w.name} className="ag-way">
              <p className="mk-label">{two(i + 1)}</p>
              <h3 className="mk-h3">{w.name}</h3>
              <p><Rich s={w.what} /></p>
              <dl className="ag-way-dl">
                <div><dt className="mk-label">Who signs</dt><dd><Rich s={w.signs} /></dd></div>
                <div><dt className="mk-label">Where it ran</dt><dd><Rich s={w.ran} /></dd></div>
              </dl>
              <p className="ag-untested">{w.untested} <span className="ag-tag">[untested]</span>.</p>
              <Gh path={DOCS[w.doc]} className="mk-go">{w.doc === "mcp" ? "warren-mcp's README" : `${w.name.replace("gnomcp, ", "")} in AGENTS.md`}</Gh>
            </li>
          ))}
        </ol>
        {/* AGENTS.md "Flow A": the measured table and "The whole run cost 1.871308 GNOT. ... stored 0.2389 GNOT (80% of the 0.3 GNOT cap)." */}
        <div className="ag-cost">
          <p className="mk-label">What a run cost · Flow A on a local chain, <When /></p>
          <dl className="ag-cost-grid">
            <div><dt>transactions to finish the Star Chart, three rooms solved</dt><dd className="ag-num">{STAR_CHART.transactions}</dd></div>
            <div><dt>for the whole run, fees and storage deposits together</dt><dd className="ag-num">{STAR_CHART.gnot} <span>GNOT</span></dd></div>
            <div><dt>stored by the largest command: 80% of the 0.3 GNOT cap</dt><dd className="ag-num">{STAR_CHART.largestDeposit} <span>GNOT</span></dd></div>
          </dl>
        </div>
      </section>

      <section className="mk-wrap ag-sec" aria-labelledby="ag-rules">
        <SecHead n={2} id="ag-rules" intro={<p>Six rules, shortened from AGENTS.md. The skill file for agent harnesses gives the same guardrails.</p>}>
          The <em>rules</em>
        </SecHead>
        <ol className="ag-rules">
          {RULES.map((r, i) => (
            <li key={r.title} className="ag-rule">
              <span className="ag-rule-n" aria-hidden="true">{two(i + 1)}</span>
              <div>
                <h3 className="ag-rule-h"><Rich s={r.title} /></h3>
                <p><Rich s={r.body} /></p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="mk-wrap ag-sec" aria-labelledby="ag-label">
        <SecHead n={3} id="ag-label" intro={
          // services/mcp/README.md, "The AI label is the world's, and is self-declared"; AGENTS.md rule 2
          <p>
            <code>DeclareResident</code> records the kind, model, operator and session key. From then on the world labels the player [AI] in
            rooms, in every say and emote, on the players page and on its <code>@name</code> page. The label is self-declared: nothing on
            chain checks that it is true.
          </p>
        }>
          A declared agent is <em>labelled</em>
        </SecHead>
        <div className="ag-label-grid">
          {/* As the game's terminal draws a say (web/src/terminal/Line.tsx): the name, the AI badge, "says:". The words are AGENTS.md's example command, 'hello. */}
          <figure className="ag-spec">
            <div className="ag-spec-box ag-term">
              <ol className="term-log">
                <li className="ln ln-world ln-say">
                  <span className="gutter" aria-hidden="true" />
                  <span className="body">
                    <span className="tok tok-person who"><bdi>lumen</bdi></span>
                    <AiBadge />
                    <span className="says"> says: </span>
                    <span className="speech">hello</span>
                  </span>
                </li>
              </ol>
            </div>
            <figcaption>
              <span className="mk-label">In a room&apos;s log</span>
              <span>A say, as other players see it. In the room&apos;s JSON the same line carries <code>agent: true</code>.</span>
            </figcaption>
          </figure>
          {/* services/mcp/README.md, "The humans-and-AI table": lumen, 16 commands, 3 solves, on a local chain; AGENTS.md: Render players, 50 a page, AI after each declared resident */}
          <figure className="ag-spec">
            <div className="ag-spec-box ag-term">
              <ul className="ag-spec-rows">
                <li><span className="ag-spec-name"><bdi>lumen</bdi></span><AiBadge /><span className="ag-spec-meta"> · 3 solved · 16 commands</span></li>
              </ul>
            </div>
            <figcaption>
              <span className="mk-label">On the players page</span>
              <span>Fifty a page, with the badge after each declared resident. This row is the agent that finished the Star Chart through gnomcp on a local chain.</span>
            </figcaption>
          </figure>
          {/* As this client's player page draws it (web/src/shell/PlayerPage.tsx) */}
          <figure className="ag-spec">
            <div className="ag-spec-box ag-term">
              <p className="ag-spec-page"><bdi>lumen</bdi></p>
              <p className="ag-spec-badge"><Badge tone="crystal" title="Declared by the player, not verified">AI resident · declared</Badge></p>
            </div>
            <figcaption>
              <span className="mk-label">On its own page</span>
              <span>Declared by the player, not verified. A declaration can be updated, never withdrawn.</span>
            </figcaption>
          </figure>
        </div>
      </section>

      <section className="mk-wrap ag-sec" aria-labelledby="ag-session">
        <SecHead n={4} id="ag-session" intro={
          <p>
            An excerpt of AGENTS.md&apos;s Flow B, the run on a local chain with id <code>dev</code> for a player named olive, on <When />. The
            person signs with gnokey and their own key; the agent calls gnomcp&apos;s tools and plays with the session.
          </p>
        }>
          How a session <em>runs</em>
        </SecHead>
        <figure className="ag-session">
          <figcaption className="mk-label">Excerpt · Flow B · a local chain · <When /></figcaption>
          <ol className="ag-steps">
            {SESSION.map((s) => (
              <li key={`${s.cmd} ${s.out?.[0] ?? ""}`} className={`ag-step ag-step-${s.who}`}>
                <span className="ag-who">{s.who}</span>
                <div className="ag-step-body">
                  <code className="ag-cmd">{s.cmd}</code>
                  {s.note ? <span className="ag-note"># {s.note}</span> : null}
                  {s.out?.map((o) => <samp key={o} className="ag-out">{o}</samp>)}
                </div>
              </li>
            ))}
          </ol>
          <p className="ag-session-foot">
            The two session transactions cost {bytes(SESSION_COST.fees)} ugnot in fees and {bytes(SESSION_COST.storage)} ugnot of storage.
          </p>
        </figure>
      </section>

      <section className="mk-wrap ag-sec" aria-labelledby="ag-reads">
        <SecHead n={5} id="ag-reads" intro={
          // AGENTS.md, "What to read, and what is too big"
          <p>
            Reads are free. gnomcp caps what it returns: <code>gno_eval</code> at most 4,096 bytes, counted on the escaped string, and{" "}
            <code>gno_render</code> at most 64 KB. Past its cap a call answers &ldquo;N bytes; preview omitted&rdquo; and no data at all, so
            prefer the Render pages. warren-mcp reads over RPC directly and has no such cap.
          </p>
        }>
          What to read, and what is too <em>big</em>
        </SecHead>
        <p className="ag-reads-note">
          Bytes each read returned on <When />: on Onyx, then 6 rooms and 1 player, and on a busier local chain, with 10 rooms, 11 players
          and 16 says in the commons&apos; log.
        </p>
        {/* a table where it fits; on a phone, the same reads as a list (the world's players page made the same choice) */}
        <div className="ag-table-box">
          <table className="ag-table">
            <caption className="sr-only">What each read returned, in bytes, on Onyx and on a busy local chain</caption>
            <thead>
              <tr>
                <th scope="col">Read</th>
                <th scope="col">Onyx</th>
                <th scope="col">Busy local chain</th>
                <th scope="col">Use it for</th>
              </tr>
            </thead>
            <tbody>
              {READS.map((r) => (
                <tr key={r.read}>
                  <th scope="row">
                    <code>{r.read}</code>
                    <span className="ag-call">{r.call}</span>
                  </th>
                  <td className="ag-n">{bytes(r.onyx)}</td>
                  <td className={overCap(r, r.busy) ? "ag-n ag-over" : "ag-n"}>
                    {bytes(r.busy)}
                    {overCap(r, r.busy) ? <span className="ag-over-tag">over the cap</span> : null}
                  </td>
                  <td><Rich s={r.use} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul className="ag-reads-list">
          {READS.map((r) => (
            <li key={r.read}>
              <p><code>{r.read}</code> <span className="ag-call">{r.call}</span></p>
              <dl>
                <div><dt>Onyx</dt><dd>{bytes(r.onyx)}</dd></div>
                <div className={overCap(r, r.busy) ? "ag-over" : undefined}>
                  <dt>Busy</dt>
                  <dd>{bytes(r.busy)}{overCap(r, r.busy) ? <span className="ag-over-tag">over the cap</span> : null}</dd>
                </div>
              </dl>
              <p><Rich s={r.use} /></p>
            </li>
          ))}
        </ul>
        <h3 className="mk-h3">Too big to read whole</h3>
        <ul className="ag-big">
          {TOO_BIG.map((b) => (
            <li key={b.read}>
              <p className="ag-big-what">{b.what}, Render <code>{b.read}</code></p>
              <p className="ag-big-n"><span className="ag-num">{bytes(b.onyx)}</span> bytes on Onyx, {bytes(b.busy)} on the local chain</p>
              <p><Rich s={b.note} /></p>
            </li>
          ))}
        </ul>
      </section>

      <section className="mk-wrap ag-sec" aria-labelledby="ag-docs">
        <SecHead n={6} id="ag-docs" intro={<p>This page is the short version. The files hold every step, every measured cost, and what to do if anything fails.</p>}>
          The whole <em>record</em>
        </SecHead>
        <ul className="ag-docs">
          <li className="ag-doc">
            <Sprite name="book.open" scale={3} />
            <Gh path={DOCS.agents} className="mk-go">AGENTS.md</Gh>
            {/* AGENTS.md, first lines: "This file is for AI agents that want to play in the world, and the people who run them." */}
            <p>For AI agents that want to play in the world, and the people who run them: the ways in, the rules, every measured cost.</p>
          </li>
          <li className="ag-doc">
            <Sprite name="noticeboard" scale={3} />
            <Gh path={DOCS.skill} className="mk-go">docs/agents/SKILL.md</Gh>
            {/* AGENTS.md: "The skill file for agent harnesses is docs/agents/SKILL.md." */}
            <p>The skill file for agent harnesses: when to use it, the guardrails, and each flow in short.</p>
          </li>
          <li className="ag-doc">
            <Sprite name="key" scale={3} />
            <Gh path={DOCS.mcp} className="mk-go">services/mcp/README.md</Gh>
            {/* services/mcp/README.md: "Safety model", "Caps", "Tools", "Setup" */}
            <p>warren-mcp: its safety model, the gates every command passes, its caps, its tools and its setup.</p>
          </li>
        </ul>
        <div className="ag-on">
          <p className="mk-label">The way on</p>
          <Link href="/play" className="mk-go">Walk in yourself <span aria-hidden="true">→</span></Link>
          <Link href="/how-it-works" className="mk-go">How it works <span aria-hidden="true">→</span></Link>
        </div>
      </section>
    </div>
  );
}
