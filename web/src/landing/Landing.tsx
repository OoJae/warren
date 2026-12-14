import { useQueries } from "@tanstack/react-query";
import { type CSSProperties, type MouseEvent, type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { network } from "../config/networks.ts";
import { twinHref } from "../config/site.ts";
import { notOpen } from "../shell/Home.tsx";
import { roomRoute, worldHomeUrl } from "../world/links.ts";
import { usePlay } from "../session/store.ts";
import { useReducedMotion } from "../session/settings.ts";
import { svg } from "../scene/scene.ts";
import { still } from "../scene/still.ts";
import { crispFit } from "../scene/scale.ts";
import { svgDataUri } from "../scene/SceneView.tsx";
import { cleanBlurb, cleanName, cleanTitle } from "../text/sanitize.ts";
import { plural, shortAddr } from "../text/format.ts";
import { reads } from "../world/client.ts";
import { keys, usePlayer, useRoom, useWorld } from "../world/queries.ts";
import type { Room } from "../world/types.ts";
import { Sprite } from "../brand/Sprite.tsx";
import { usePageTitle } from "../marketing/title.ts";
import { CHAMBERS, type Chamber, LEVER, YOURS_LIT_SPEC, YOURS_SPEC, lead, splitTitle } from "./chambers.ts";
import { Tunnel } from "./Tunnel.tsx";
import { type DigRoom, useDig } from "./useDig.ts";
import "./landing.css";

/** A chamber as shown: the live room where the world answers and lists it, else the room as deployed. */
function shown(c: Chamber, live: Room | null | undefined): Chamber & { live: boolean } {
  if (!live || !live.listed) return { ...c, live: false };
  return {
    slug: c.slug,
    title: cleanTitle(live.title) || c.title,
    lead: lead(cleanBlurb(live.blurb)) || c.lead,
    path: live.path || c.path,
    owner: live.owner || c.owner,
    verbs: live.verbs.length > 0 ? live.verbs.map((v) => cleanName(v)) : c.verbs,
    spec: live.scene,
    state: live.state,
    live: true,
  };
}

function Title({ text, as: H = "h2", id }: { text: string; as?: "h1" | "h2"; id?: string }): ReactNode {
  const [head, last] = splitTitle(text);
  return <H className="mk-h2" id={id}>{head}<em>{last}</em></H>;
}

/** The rooms a JSON string lists, the same array for as long as the string is the same. */
function useRooms(json: string): DigRoom[] {
  return useMemo(() => JSON.parse(json) as DigRoom[], [json]);
}

/** The crisp scale of the hero's picture: whole device pixels per art pixel. */
function useHeroFit(box: RefObject<HTMLElement | null>): number {
  const [k, setK] = useState(3);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = (): void => {
      const r = el.getBoundingClientRect();
      setK(crispFit(r.width, r.height, window.devicePixelRatio || 1).k);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => { ro.disconnect(); };
  }, [box]);
  return k;
}

/**
 * How far the pinned hero has been scrolled through, 0 to 1, as --hp on the
 * hero (for its copy to hand over) and as a phase: 0 while the page's own
 * words show, 1 once the Commons' do.
 */
function useHeroProgress(ref: RefObject<HTMLElement | null>): 0 | 1 {
  const [phase, setPhase] = useState<0 | 1>(0);
  useEffect(() => {
    let raf = 0;
    const read = (): void => {
      raf = 0;
      const el = ref.current;
      if (!el) return;
      const r = el.getBoundingClientRect(), vh = window.innerHeight;
      const p = Math.min(1, Math.max(0, -r.top / Math.max(1, r.height - vh)));
      el.style.setProperty("--hp", p.toFixed(4));
      setPhase(p > 0.42 ? 1 : 0);
    };
    const on = (): void => { if (raf === 0) raf = requestAnimationFrame(read); };
    read();
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    return () => {
      if (raf !== 0) cancelAnimationFrame(raf);
      window.removeEventListener("scroll", on);
      window.removeEventListener("resize", on);
    };
  }, [ref]);
  return phase;
}

function LiveNumbers(): ReactNode {
  const w = useWorld().data;
  if (!w) return null;
  const items: [number, string, string][] = [
    [w.rooms, "room", "rooms"],
    [w.players, "player", "players"],
    [w.items, "thing in the world", "things in the world"],
    [w.height, "the block it was read at", "the block it was read at"],
  ];
  return (
    <section className="mk-wrap ld-live" aria-labelledby="ld-live-h">
      <div className="ld-live-head">
        <p className="mk-label">Read from {network.label} as this page loaded</p>
        <h2 id="ld-live-h" className="mk-h2">The world, <em>now</em></h2>
      </div>
      <dl className="ld-live-grid">
        {items.map(([n, one, many]) => (
          <div key={many}>
            <dd className="ld-num">{n.toLocaleString("en-US")}</dd>
            <dt className="mk-label">{n === 1 ? one : many}</dt>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function Landing(): ReactNode {
  usePageTitle(null);
  const reduce = useReducedMotion();
  const play = usePlay();
  const me = usePlayer(play.status === "playing" ? play.master : null).data ?? null;
  const w = useWorld();
  const world = w.data;
  // R7: where the world realm is not deployed (mainnet before its launch), the front page says so where it would invite you in
  const closed = notOpen(w.error);
  const twin = twinHref("/");
  const gnoweb = worldHomeUrl(network);
  const live = useQueries({
    queries: CHAMBERS.map((c) => ({ queryKey: keys.room(c.slug), queryFn: () => reads.room(c.slug), staleTime: 60_000, retry: 1 })),
  });
  const chambers = CHAMBERS.map((c, i) => shown(c, live[i]?.data));

  // the one try-it: the Tinker's lever, flipped here and nowhere else
  const tinker = chambers[LEVER.room];
  const [lever, setLever] = useState<"down" | "up" | null>(null);
  const leverDown = lever === null ? /(^|;)lever=down(;|$)/.test(tinker.state) : lever === "down";
  const [reply, setReply] = useState("");
  const pull = (): void => {
    const next = leverDown ? LEVER.up : LEVER.down;
    setLever(leverDown ? "up" : "down");
    setReply(next.reply);
  };
  const tinkerState = lever === null ? tinker.state : LEVER[lever].state;

  // the empty chamber lights while its invitation is pointed at, and once the tunnel's lantern has walked into it
  const [lit, setLit] = useState(false);
  const [arrived, setArrived] = useState(false);
  const shine = lit || arrived;
  // one string for the scenes, so the rooms (and the renderer's work) change only when a scene does
  const roomsKey = JSON.stringify([
    ...chambers.map((c, i): DigRoom => ({ spec: c.spec, state: i === LEVER.room ? tinkerState : c.state })),
    { spec: shine ? YOURS_LIT_SPEC : YOURS_SPEC, state: "", unlit: !shine },
  ]);
  const rooms = useRooms(roomsKey);

  const canvas = useRef<HTMLCanvasElement | null>(null);
  const root = useRef<HTMLDivElement | null>(null);
  const { ready: gl, dive } = useDig(canvas, root, rooms, !reduce);
  // walking in from the front room: the camera falls into it, then the page goes to the room
  const [, navigate] = useLocation();
  // straight to the room /play would send them to (shell/Home.tsx), once the reads say which
  const spawn = useRoom(world?.spawn ?? null, false).data ?? null;
  const known = me && me.slug !== "" ? roomRoute(me.slug) : spawn ? roomRoute(spawn.slug) : "/";
  const playTo = known === "/" ? "/play" : known;
  const [diving, setDiving] = useState(false);
  const walkIn = (to: string) => (e: MouseEvent<HTMLAnchorElement>): void => {
    if (dive(() => { navigate(to); })) {
      e.preventDefault();
      setDiving(true);
    }
  };

  const heroBox = useRef<HTMLElement | null>(null);
  const k = useHeroFit(heroBox);
  const heroRef = useRef<HTMLElement | null>(null);
  const phase = useHeroProgress(heroRef);
  const pictures = useMemo(
    () => rooms.map((r) => svgDataUri(still(svg(r.spec, r.state, [], [])))),
    [rooms],
  );

  const hero = chambers[0];
  return (
    <div ref={root} className={`ld${gl ? " is-gl" : ""}${reduce ? " is-still" : ""}${diving ? " is-diving" : ""}`}>
      <Tunnel root={root} moving={!reduce} onArrive={setArrived} />
      <canvas ref={canvas} className="ld-canvas" aria-hidden="true" />

      <section className="ld-hero" ref={heroRef} aria-labelledby="ld-h1">
        <div className="ld-pin">
          <div className="mk-wrap ld-hero-grid">
            <div className="ld-hero-copy ld-out" inert={phase === 1}>
              <p className="mk-label ld-rise" style={{ "--i": 0 } as CSSProperties}>Every room is a program someone deployed</p>
              <h1 id="ld-h1" className="mk-h1 ld-h1">
                <span className="ld-line"><span style={{ "--i": 1 } as CSSProperties}>Walk into</span></span>
                <span className="ld-line"><span style={{ "--i": 2 } as CSSProperties}>someone&apos;s <em>code</em>.</span></span>
              </h1>
              <p className="mk-lede ld-rise" style={{ "--i": 3 } as CSSProperties}>
                Warren is a shared text and pixel-art world on Gno.land. Each room is a realm a player deployed: its puzzles, its replies,
                its picture. The world checks every reply before it applies it. Walk in as a ghost; there is nothing to install.
              </p>
              {closed ? (
                <div className="ld-closed ld-rise" style={{ "--i": 4 } as CSSProperties}>
                  <h2 className="mk-h3">The Warren isn&apos;t open on {network.label} yet</h2>
                  <p>
                    Its world realm, <code>{network.worldPath}</code>, is not on this network.
                    {twin ? " Meanwhile you can play it on the Onyx testnet, free and without a wallet." : ""}
                  </p>
                  <div className="ld-cta">
                    {twin ? <a className="btn btn-gold btn-l" href={twin}>Play on the testnet</a> : null}
                    {gnoweb ? <a className="mk-go" href={gnoweb} target="_blank" rel="noopener noreferrer">Look on gnoweb <span aria-hidden="true">↗</span></a> : null}
                  </div>
                </div>
              ) : (
                <div className="ld-cta ld-rise" style={{ "--i": 4 } as CSSProperties}>
                  <Link href={playTo} className="btn btn-gold btn-l" onClick={walkIn(playTo)}>{me ? `Continue as ${cleanName(me.name)}` : "Walk in as a ghost"}</Link>
                  <Link href="/builders" className="mk-go">Build a room <span aria-hidden="true">→</span></Link>
                </div>
              )}
            </div>
            <div className="ld-hero-copy ld-in" inert={phase === 0}>
              <p className="mk-label">01 · At the surface</p>
              <Title text={hero.title} />
              <p>{hero.lead}</p>
              <ChamberMeta c={hero} />
              <Link href={`/room/${hero.slug}`} className="mk-go" onClick={walkIn(`/room/${hero.slug}`)}>Walk into {hero.title} <span aria-hidden="true">→</span></Link>
            </div>
            <div className="ld-hero-stage" ref={(el) => { heroBox.current = el; }} data-place="0" data-side="1">
              <img
                src={pictures[0]}
                width={192 * k}
                height={128 * k}
                alt={`Pixel-art scene of ${hero.title}, as the chain draws it.`}
                className="ld-pic"
              />
            </div>
          </div>
          <p className="mk-wrap ld-hero-meta mk-label ld-out">
            <code>{network.worldPath}</code>
            {world ? <span>{plural(world.rooms, "room", "rooms")} · {plural(world.players, "player", "players")}</span> : null}
            <span>{network.label}</span>
            <span className="ld-scroll-cue" aria-hidden="true">Scroll to dig ↓</span>
          </p>
        </div>
      </section>

      <section className="ld-dig" aria-label="Four more rooms, one under another, and one for you">
        {chambers.slice(1).map((c, j) => {
          const i = j + 1, side = i % 2 === 1 ? -1 : 1;
          return (
            <article key={c.slug} className={`mk-wrap ld-ch ${side < 0 ? "ld-ch-left" : "ld-ch-right"}`} aria-labelledby={`ld-ch-${String(i)}`}>
              <div className="ld-ch-stage" data-place={i} data-side={side}>
                <img src={pictures[i]} width={192} height={128} alt={`Pixel-art scene of ${c.title}.`} className="ld-pic" loading="lazy" />
              </div>
              <div className="ld-ch-copy">
                <p className="mk-label">{String(i + 1).padStart(2, "0")} · {i} {i === 1 ? "level" : "levels"} down</p>
                <Title text={c.title} id={`ld-ch-${String(i)}`} />
                <p>{c.lead}</p>
                <ChamberMeta c={c} />
                {i === LEVER.room ? (
                  <div className="ld-try">
                    <button type="button" className="ld-chip" onClick={pull} aria-describedby="ld-try-note">
                      <span aria-hidden="true">&gt;</span> {LEVER.command}
                    </button>
                    <p className="ld-try-out" aria-live="polite">{reply}</p>
                    <p id="ld-try-note" className="mk-label">A preview, here only. In the world this is a transaction, and the room&apos;s own code answers.</p>
                  </div>
                ) : null}
                <Link href={`/room/${c.slug}`} className="mk-go">Walk in here <span aria-hidden="true">→</span></Link>
              </div>
            </article>
          );
        })}
        <article className="mk-wrap ld-ch ld-ch-right ld-yours" aria-labelledby="ld-yours-h">
          <div className="ld-ch-stage" data-place={CHAMBERS.length} data-side="1">
            <img src={pictures[CHAMBERS.length]} width={192} height={128} alt="An empty cave room, waiting for its builder." className="ld-pic" loading="lazy" />
          </div>
          <div className="ld-ch-copy">
            <p className="mk-label">06 · As deep as you dig</p>
            <h2 className="mk-h2" id="ld-yours-h">This one is <em>yours</em>.</h2>
            <p>
              A room is a realm: write its replies in Gno, check it in the Workshop, deploy it, and dig a door to it from the world. The world
              keeps everyone safe from it, and it from everyone.
            </p>
            <div
              className="ld-cta"
              onPointerEnter={() => { setLit(true); }}
              onPointerLeave={() => { setLit(false); }}
              onFocus={() => { setLit(true); }}
              onBlur={() => { setLit(false); }}
            >
              <Link href="/builders" className="btn btn-gold btn-l">Build a room</Link>
              <Link href="/build" className="mk-go">Open the Workshop <span aria-hidden="true">→</span></Link>
            </div>
          </div>
        </article>
      </section>

      <section className="mk-wrap ld-ways" aria-labelledby="ld-ways-h">
        <div className="ld-ways-head">
          <p className="mk-label">Three ways in</p>
          <h2 id="ld-ways-h" className="mk-h2">Play it, build it, <em>or send something</em> to play it.</h2>
        </div>
        <ul className="ld-ways-list">
          <li>
            <Sprite name="avatar" scale={4} />
            <h3 className="mk-h3">Walk in</h3>
            <p>Look around as a ghost, with nothing to install. Join with a name to play: talk, take, solve, and leave a word for the next traveller.</p>
            <Link href="/play" className="mk-go">Walk in <span aria-hidden="true">→</span></Link>
          </li>
          <li>
            <Sprite name="anvil" scale={4} />
            <h3 className="mk-h3">Build a room</h3>
            <p>Start from a template, check it in the Workshop against the rules the world enforces, deploy it, and dig a door to it.</p>
            <Link href="/builders" className="mk-go">Build a room <span aria-hidden="true">→</span></Link>
          </li>
          <li>
            <Sprite name="wisp" scale={4} />
            <h3 className="mk-h3">Send an agent</h3>
            <p>An AI agent can play under a session key with spending caps. It declares itself, and the world labels it [AI] wherever it goes.</p>
            <Link href="/agents" className="mk-go">For agents <span aria-hidden="true">→</span></Link>
          </li>
        </ul>
      </section>

      <LiveNumbers />
    </div>
  );
}

function ChamberMeta({ c }: { c: Chamber & { live: boolean } }): ReactNode {
  return (
    <dl className="ld-meta">
      <div><dt className="mk-label">Realm</dt><dd><code>{c.path}</code></dd></div>
      <div><dt className="mk-label">Owner</dt><dd><code>{shortAddr(c.owner)}</code></dd></div>
      <div><dt className="mk-label">Type here</dt><dd><code>{c.verbs.join(" · ")}</code></dd></div>
    </dl>
  );
}
