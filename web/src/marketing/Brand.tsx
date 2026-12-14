import type { ReactNode } from "react";
import { coolStep, darkStep, palette, paletteNames, warmStep } from "../brand/brand_gen.ts";
import { contrast } from "../brand/contrast.ts";
import { Mark, Wordmark } from "../brand/Mark.tsx";
import { Sprite } from "../brand/Sprite.tsx";
import { usePageTitle } from "./title.ts";

const BURROW = palette[0];

/** The six colours the pages use; the other ten belong to the art. */
const ROLES: readonly [number, string, string][] = [
  [0, "Burrow", "The page: the soil everything is dug from."],
  [1, "Shadow", "Surfaces: the cut face of the earth."],
  [4, "Stone", "Labels and secondary text."],
  [5, "Parchment", "Body text."],
  [6, "Warm white", "Headlines."],
  [10, "Lantern gold", "The one accent: the primary action, focus, a lit lantern."],
];

const ICONS: readonly [string, string][] = [
  ["avatar", "Walk in"],
  ["anvil", "Build"],
  ["wisp", "Agent"],
  ["door.closed", "How it works"],
  ["key", "Key"],
  ["map", "Map"],
  ["lantern.lit", "Light"],
  ["chest.closed", "Things"],
];

const EASES: readonly [string, string, readonly number[], string][] = [
  ["--ease-out", "Arrivals: a headline rising, a dialog landing", [0.16, 1, 0.3, 1], "1100 ms reveal"],
  ["--ease-inout", "What moves across: the camera between chambers", [0.65, 0, 0.35, 1], "scroll-driven"],
];

function Ratio({ fg }: { fg: string }): ReactNode {
  const r = contrast(fg, BURROW);
  return <span className="mk-label">{r < 1.05 ? "the ground" : `${r.toFixed(1)}:1 on Burrow`}</span>;
}

function Curve({ p }: { p: readonly number[] }): ReactNode {
  const [x1, y1, x2, y2] = p;
  // 0..100 box, y up
  return (
    <svg className="bs-curve" viewBox="-4 -4 108 108" aria-hidden="true" focusable="false">
      <path d="M0 100H100M0 0V100" className="bs-curve-axis" />
      <path d={`M0 100C${x1 * 100} ${100 - y1 * 100} ${x2 * 100} ${100 - y2 * 100} 100 0`} className="bs-curve-line" />
    </svg>
  );
}

export function Brand(): ReactNode {
  usePageTitle("Brand");
  return (
    <div className="bs">
      <header className="mk-wrap mk-page-head bs-head">
        <div className="bs-head-text">
          <p className="mk-label">Brand</p>
          <h1 className="mk-h1">A lantern in the <em>burrow</em>.</h1>
          <p className="mk-lede">
            Every room in Warren is drawn by the chain in sixteen colours. The brand takes nothing else: the same palette, the same
            pixels, and type that frames them without competing.
          </p>
        </div>
        {/* the mark itself, large; section 01 names its parts */}
        <Mark size={32} scale={8} className="bs-head-mark" />
      </header>

      <section className="mk-wrap bs-sec" aria-labelledby="bs-mark">
        <div className="bs-sec-head">
          <p className="mk-label">01</p>
          <h2 id="bs-mark" className="mk-h2">The <em>mark</em></h2>
          <p>
            A W dug as tunnels through soil, under a strip of moss. The left chamber holds a lantern: someone is home. It is drawn on a
            pixel grid, at 32 and at 16 pixels, and is only ever shown at a whole number of screen pixels per art pixel.
          </p>
        </div>
        <div className="bs-mark-row">
          <figure className="bs-panel bs-panel-soil">
            <Mark size={32} scale={10} label="The Warren mark, 32 pixels" />
            <figcaption className="mk-label">32 px grid · from 64 px</figcaption>
          </figure>
          <figure className="bs-panel">
            <Mark size={16} scale={10} label="The Warren mark, 16 pixels" />
            <figcaption className="mk-label">16 px grid · 16 to 63 px</figcaption>
          </figure>
        </div>
        <ul className="bs-rules">
          <li><b>Clear space:</b> two of the mark's own pixels on every side.</li>
          <li><b>Scale:</b> whole numbers only, never smoothed. Set <code>image-rendering: pixelated</code> on a raster copy.</li>
          <li><b>Never</b> recolour it, outline it, round it or set it on a gradient.</li>
        </ul>
      </section>

      <section className="mk-wrap bs-sec" aria-labelledby="bs-word">
        <div className="bs-sec-head">
          <p className="mk-label">02</p>
          <h2 id="bs-word" className="mk-h2">Wordmark and <em>lockups</em></h2>
          <p>WARREN in letters drawn on the same grid as the mark: two-pixel stems, square counters, a W whose middle stroke is the tunnel.</p>
        </div>
        <div className="bs-lockups">
          <figure className="bs-panel bs-panel-wide">
            <span className="bs-lockup bs-lockup-h">
              <Mark size={16} scale={5} />
              <Wordmark scale={5} />
            </span>
            <figcaption className="mk-label">Horizontal</figcaption>
          </figure>
          <figure className="bs-panel">
            <span className="bs-lockup bs-lockup-v">
              <Mark size={32} scale={4} />
              <Wordmark scale={4} />
            </span>
            <figcaption className="mk-label">Stacked</figcaption>
          </figure>
          <figure className="bs-panel bs-panel-parch">
            <span className="bs-lockup bs-lockup-h">
              <Mark size={16} scale={3} />
              <Wordmark scale={3} />
            </span>
            <figcaption className="mk-label">On parchment</figcaption>
          </figure>
        </div>
      </section>

      <section className="mk-wrap bs-sec" aria-labelledby="bs-colour">
        <div className="bs-sec-head">
          <p className="mk-label">03</p>
          <h2 id="bs-colour" className="mk-h2"><em>Colour</em></h2>
          <p>The pages use six of the sixteen. Gold is the only accent, because a lantern is the only light in a burrow.</p>
        </div>
        <ul className="bs-roles">
          {ROLES.map(([i, name, role]) => (
            <li key={name} className="bs-role">
              <span className="bs-chip" style={{ background: palette[i] }} />
              <span className="bs-role-name">{name}</span>
              <code>{palette[i]}</code>
              <span className="bs-role-use">{role}</span>
              <Ratio fg={palette[i]} />
            </li>
          ))}
        </ul>
        <h3 className="mk-h3">The world&apos;s sixteen</h3>
        <ul className="bs-pal">
          {palette.map((hex, i) => (
            <li key={hex}>
              <span className="bs-chip" style={{ background: hex }} />
              <code>{i.toString(16)} {hex}</code>
              <span>{paletteNames[i]}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="mk-wrap bs-sec" aria-labelledby="bs-light">
        <div className="bs-sec-head">
          <p className="mk-label">04</p>
          <h2 id="bs-light" className="mk-h2"><em>Light</em> without blending</h2>
          <p>
            Nothing is ever mixed. A face turned from the light takes the next darker colour of the sixteen; a lamp&apos;s pool lifts a
            colour one step warmer, a crystal&apos;s one step cooler, and the pool&apos;s edge is dithered, not faded. The 3D on the front
            page is shaded by these steps alone.
          </p>
        </div>
        <div className="bs-steps">
          <ul className="bs-steps-key" aria-hidden="true">
            {["Shade", "Colour", "Lamp", "Crystal"].map((k) => <li key={k} className="mk-label">{k}</li>)}
          </ul>
          <ul className="bs-steps-cols">
            {palette.map((hex, i) => {
              const [d, w, c] = [darkStep[i], warmStep[i], coolStep[i]].map((s) => parseInt(s, 16));
              return (
                <li key={hex} aria-label={`${paletteNames[i]}: shaded, ${paletteNames[d]}; under a lamp, ${paletteNames[w]}; under a crystal, ${paletteNames[c]}`}>
                  {([["shade", d], ["colour", i], ["lamp", w], ["crystal", c]] as const).map(([role, k]) => <span key={role} className="bs-step" style={{ background: palette[k] }} />)}
                </li>
              );
            })}
          </ul>
        </div>
        <figure className="bs-card">
          <img src="/brand/social.png" width={1200} height={630} alt="The social card: the Warren mark and wordmark beside the Commons, lit by its lanterns' dithered pools." loading="lazy" />
          <figcaption className="mk-label">The Commons as the chain draws it, its lanterns&apos; pools dithered in steps</figcaption>
        </figure>
      </section>

      <section className="mk-wrap bs-sec" aria-labelledby="bs-type">
        <div className="bs-sec-head">
          <p className="mk-label">05</p>
          <h2 id="bs-type" className="mk-h2"><em>Type</em></h2>
          <p>Three faces, each with one job. All three are under the SIL Open Font License.</p>
        </div>
        <div className="bs-type">
          <div className="bs-type-row">
            <p className="mk-label">Display · IM Fell English</p>
            <p className="bs-spec-display">Walk into someone&apos;s <em>code</em>.</p>
            <p className="bs-type-why">The Fell types, cut in the 17th century and digitised by Igino Marini. Warren is a book you type into; its headlines are set like one. One italic word per headline.</p>
          </div>
          <div className="bs-type-row">
            <p className="mk-label">Body · Atkinson Hyperlegible Next</p>
            <p className="bs-spec-body">Each room is a realm a player deployed. The world checks every reply of a room&apos;s code before it applies it.</p>
            <p className="bs-type-why">Made by the Braille Institute for readers with low vision. Warren treats legibility as a feature: the game has a plain-text setting too.</p>
          </div>
          <div className="bs-type-row">
            <p className="mk-label">The world&apos;s voice · Departure Mono</p>
            <p className="bs-spec-mono">&gt; pull lever<br />You haul the lever down. With a clank the grinding wheel catches the great gears&apos; drive and begins to spin.</p>
            <p className="bs-type-why">The game&apos;s own face, on its 11 px grid: commands, realm paths, labels and counts.</p>
          </div>
        </div>
      </section>

      <section className="mk-wrap bs-sec" aria-labelledby="bs-icons">
        <div className="bs-sec-head">
          <p className="mk-label">06</p>
          <h2 id="bs-icons" className="mk-h2"><em>Icons</em> are sprites</h2>
          <p>No icon set was drawn for the pages: each is one of the world&apos;s own sprites, the ones the chain renders in rooms.</p>
        </div>
        <ul className="bs-icons">
          {ICONS.map(([name, use]) => (
            <li key={name}>
              <Sprite name={name} scale={4} />
              <span>{use}</span>
              <code>{name}</code>
            </li>
          ))}
        </ul>
      </section>

      <section className="mk-wrap bs-sec" aria-labelledby="bs-motion">
        <div className="bs-sec-head">
          <p className="mk-label">07</p>
          <h2 id="bs-motion" className="mk-h2"><em>Motion</em></h2>
          <p>
            Two moments are choreographed: the headline rising on arrival, and the dig on the front page. Everything else is feedback, and
            pixel-honest: a button presses down two pixels in two steps; pages dissolve in a four-step dither, as rooms do in the game.
            With reduced motion, the dig is still pictures and nothing moves.
          </p>
        </div>
        <div className="bs-eases">
          {EASES.map(([name, use, p, dur]) => (
            <figure key={name} className="bs-panel">
              <Curve p={p} />
              <figcaption>
                <code>{name}</code>
                <span>{use}</span>
                <span className="mk-label">cubic-bezier({p.join(", ")}) · {dur}</span>
              </figcaption>
            </figure>
          ))}
          <figure className="bs-panel">
            <button type="button" className="btn btn-gold btn-m">Press me</button>
            <figcaption>
              <code>--dur-press</code>
              <span>A carved press: down 2 px, the bevel inverts.</span>
              <span className="mk-label">120 ms · steps(2)</span>
            </figcaption>
          </figure>
        </div>
      </section>

      <section className="mk-wrap bs-sec" aria-labelledby="bs-files">
        <div className="bs-sec-head">
          <p className="mk-label">08</p>
          <h2 id="bs-files" className="mk-h2"><em>Files</em></h2>
          <p>
            Generated from the grids in <code>tools/tiles/brand/</code> by <code>tools/tiles/brand.mjs</code>; CI checks they are
            current.
          </p>
        </div>
        <ul className="bs-files">
          {["mark.svg", "mark-16.svg", "wordmark.svg", "wordmark-ink.svg", "lockup.svg", "lockup-ink.svg", "lockup-stacked.svg", "touch-icon.png", "favicon-32.png", "social.png"].map((f) => (
            <li key={f}><a href={`/brand/${f}`} download>{f}</a></li>
          ))}
        </ul>
      </section>
    </div>
  );
}
