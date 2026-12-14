// The main view (docs/design-web.md §5.4): the scene as hero, the room's
// doorways, the terminal, and the side panel (a bottom tab bar on phones).

import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { network } from "../config/networks.ts";
import { Scene } from "../scene/SceneView.tsx";
import { BIG_TYPE, deskReserve, useCrispFit } from "../scene/useCrispFit.ts";
import { usePlay } from "../session/store.ts";
import { useFx } from "../live/fx.ts";
import { useReducedMotion } from "../session/settings.ts";
import { CommandProvider, useCommands } from "../terminal/controller.tsx";
import { Terminal } from "../terminal/Terminal.tsx";
import { HerePanel } from "../panels/HerePanel.tsx";
import { BagPanel } from "../panels/BagPanel.tsx";
import { RoomPanel } from "../panels/RoomPanel.tsx";
import { useDirectory, usePlayer, useRoom, useWorld } from "../world/queries.ts";
import type { Room, RoomSummary } from "../world/types.ts";
import { cleanName, cleanTitle } from "../text/sanitize.ts";
import { dirGlyph, plural, shortAddr } from "../text/format.ts";
import { accountUrl, ghostPageUrl, roomRoute, sourceUrl } from "../world/links.ts";
import { isSlug } from "../world/validate.ts";
import { DecodeError } from "../world/decode.ts";
import { NotFound } from "./NotFound.tsx";
import { NotOpen, notOpen } from "./Home.tsx";
import { useMedia, useVisualViewportHeight } from "./useMedia.ts";

function ExitBar(props: { room: Room; directory: readonly RoomSummary[] | null; spawnPath: string | null }): ReactNode {
  const cmd = useCommands();
  const { room } = props;
  const visible = room.listed || room.path === props.spawnPath;
  if (!visible) {
    // An unlisted room's exits are withheld; the way home never is.
    const spawn = props.directory?.find((d) => d.path === props.spawnPath);
    const home = spawn ? cleanTitle(spawn.title) : "the spawn";
    return (
      <nav className="exits" aria-label="Exits">
        <button type="button" className="exit" onClick={() => { cmd.run("home"); }} title={`Back to ${home}`}>
          <span className="exit-glyph" aria-hidden="true">⌂</span>
          <span className="exit-dir">home</span>
          <span className="exit-to">{home}</span>
        </button>
      </nav>
    );
  }
  return (
    <nav className="exits" aria-label="Exits">
      {room.exits.length === 0 ? <span className="muted">No way out but home.</span> : null}
      {room.exits.map((e) => {
        const dest = props.directory?.find((d) => d.path === e.to) ?? null;
        const closed = e.slug === "" || (dest !== null && !dest.listed && dest.path !== props.spawnPath);
        const label = closed ? "closed" : dest ? cleanTitle(dest.title) : e.slug;
        return (
          <button
            key={e.dir}
            type="button"
            className={`exit ${closed ? "exit-closed" : ""}`}
            onClick={() => { cmd.act({ go: e.dir }); }}
            title={closed ? "That way is closed" : `Go ${e.dir} to ${label}`}
          >
            <span className="exit-glyph" aria-hidden="true">{dirGlyph(e.dir)}</span>
            <span className="exit-dir">{cleanName(e.dir)}</span>
            <span className="exit-to">{label}</span>
          </button>
        );
      })}
    </nav>
  );
}

function Plate(props: { room: Room; visible: boolean; directory: readonly RoomSummary[] | null }): ReactNode {
  const { room, visible } = props;
  const owner = accountUrl(network, room.owner);
  const src = sourceUrl(network, room.path);
  return (
    <div className="plate">
      <h1 className="plate-title">{visible ? cleanTitle(room.title) : `${room.slug} (unlisted)`}</h1>
      <p className="plate-meta">
        <span>built by {owner ? <a href={owner} target="_blank" rel="noopener noreferrer" title={room.owner}><code>{shortAddr(room.owner)}</code></a> : <code>{shortAddr(room.owner)}</code>}</span>
        {room.handler || room.describe
          ? (src ? <a className="plate-code" href={src} target="_blank" rel="noopener noreferrer" title="Read the code that answers here">has code ↗</a> : <span className="plate-code">has code</span>)
          : <span>scenery</span>}
        {/* not every room has something to solve, so nothing is said until someone has (J15) */}
        {room.solves > 0 ? <span>solved {room.solves}×</span> : null}
        <span>{plural(room.visits, "visit", "visits")}</span>
      </p>
    </div>
  );
}

function Peek(props: { room: Room }): ReactNode {
  const play = usePlay();
  const me = usePlayer(play.status === "playing" ? play.master : null).data ?? null;
  if (!me || me.slug === "" || me.slug === props.room.slug) return null;
  return (
    <p className="peek" role="status">
      You&apos;re peeking as a ghost. You are in <b>{me.slug}</b>. <Link href={roomRoute(me.slug)}>Return</Link>
    </p>
  );
}

type Tab = "here" | "bag" | "room";

function Side(props: { room: Room; visible: boolean; isSpawn: boolean; directory: readonly RoomSummary[] | null; only?: Tab }): ReactNode {
  const play = usePlay();
  const cmd = useCommands();
  const me = usePlayer(play.status === "playing" ? play.master : null).data ?? null;
  const show = (t: Tab): boolean => props.only === undefined || props.only === t;
  return (
    <>
      {show("here") ? <HerePanel room={props.room} self={cmd.self} visible={props.visible} /> : null}
      {show("bag") ? <BagPanel room={props.room} inventory={me ? me.inventory : null} directory={props.directory} visible={props.visible} /> : null}
      {show("room") ? <RoomPanel room={props.room} visible={props.visible} isSpawn={props.isSpawn} /> : null}
    </>
  );
}

function Sparkle(): ReactNode {
  const stamp = useFx((s) => s.sparkle);
  const reduce = useReducedMotion();
  // The stamp of the last sparkle that finished; a newer one shows for 900 ms.
  const [done, setDone] = useState(0);
  useEffect(() => {
    if (stamp === 0) return;
    const t = setTimeout(() => { setDone(stamp); }, 900);
    return () => { clearTimeout(t); };
  }, [stamp]);
  return stamp !== 0 && stamp !== done && !reduce ? <div key={stamp} className="sparkle" aria-hidden="true" /> : null;
}

/** The height of the doorways under the scene: one row, or two in a room with many. */
function useExitsHeight(col: RefObject<HTMLElement | null>, slug: string): number {
  const [h, setH] = useState(36);
  useLayoutEffect(() => {
    const el = col.current?.querySelector(".exits");
    if (!el) return;
    const measure = (): void => { setH(Math.round(el.getBoundingClientRect().height)); };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => { ro.disconnect(); };
  }, [col, slug]);
  return h;
}

function Stage(props: { room: Room; isSpawn: boolean; directory: readonly RoomSummary[] | null; spawnPath: string | null; mobile: boolean; offline: boolean }): ReactNode {
  const col = useRef<HTMLDivElement>(null);
  const exitsH = useExitsHeight(col, props.room.slug);
  const big = useMedia(BIG_TYPE);
  // Leave room for the top bar, padding, frame, plate, doorways and a
  // terminal that holds a room's greeting (docs/design-web.md §5.5); on
  // phones, also the tab bar.
  const fit = useCrispFit(col, props.mobile ? 52 + 8 + 8 + 20 + 46 + 16 + 230 + 50 : deskReserve(exitsH, big));
  const visible = props.room.listed || props.isSpawn;
  return (
    <div className="stage" ref={col}>
      {props.offline ? <p className="offline" role="status">Can&apos;t reach {network.label}: this is the room as last seen. Retrying…</p> : null}
      <Peek room={props.room} />
      <div className="scene-wrap">
        <div className="frame">
          <Scene room={props.room} fit={fit} isSpawn={props.isSpawn} />
          <Sparkle />
        </div>
        <Plate room={props.room} visible={visible} directory={props.directory} />
      </div>
      <ExitBar room={props.room} directory={props.directory} spawnPath={props.spawnPath} />
      <Terminal />
    </div>
  );
}

function MobileTabs(props: { room: Room; visible: boolean; isSpawn: boolean; directory: readonly RoomSummary[] | null }): ReactNode {
  const [tab, setTab] = useState<Tab | null>(null);
  const tabs: { id: Tab; label: string; n: number | null }[] = [
    { id: "here", label: "Here", n: props.visible ? props.room.hereCount : null },
    { id: "bag", label: "Things", n: props.visible ? props.room.floor.length : null },
    { id: "room", label: "Room", n: null },
  ];
  return (
    <>
      {tab !== null ? (
        <div className="sheet" role="region" aria-label={tabs.find((t) => t.id === tab)?.label}>
          <button type="button" className="sheet-close" onClick={() => { setTab(null); }} aria-label="Close panel">▾</button>
          <Side room={props.room} visible={props.visible} isSpawn={props.isSpawn} directory={props.directory} only={tab} />
        </div>
      ) : null}
      <nav className="tabbar" aria-label="Panels">
        {tabs.map((t) => (
          <button key={t.id} type="button" className={tab === t.id ? "tab tab-on" : "tab"} aria-pressed={tab === t.id} onClick={() => { setTab(tab === t.id ? null : t.id); }}>
            {t.label}
            {t.n !== null && t.n > 0 ? <span className="tab-n">{t.n}</span> : null}
          </button>
        ))}
        <Link href="/map" className="tab">Map</Link>
      </nav>
    </>
  );
}

/** The room's shape before its data (A12): frame, plaque, doorways and terminal where they will be. */
function Loading(): ReactNode {
  return (
    <div className="room-layout room-loading" aria-busy="true">
      <div className="stage">
        <div className="scene-wrap">
          <div className="frame frame-empty">
            <div className="scene-loading" role="status">Lighting the lanterns…</div>
          </div>
          <div className="plate" aria-hidden="true"><span className="plate-title skel skel-plate" /></div>
        </div>
        <div className="exits" aria-hidden="true">
          <span className="exit skel skel-exit" />
          <span className="exit skel skel-exit" />
          <span className="exit skel skel-exit" />
        </div>
        <div className="terminal skel-term" aria-hidden="true" />
      </div>
      <aside className="side skel-side" aria-hidden="true" />
    </div>
  );
}

export function RoomPage(props: { slug: string }): ReactNode {
  const { slug } = props;
  const q = useRoom(isSlug(slug) ? slug : null);
  const worldQ = useWorld();
  const world = worldQ.data ?? null;
  const directory = useDirectory().data ?? null;
  const mobile = useMedia("(max-width: 767px)");
  useVisualViewportHeight(mobile);
  const room = q.data && q.data.slug === slug ? q.data : (q.data ?? null);

  useEffect(() => {
    document.title = room && (room.listed || room.path === world?.spawn) ? `${cleanTitle(room.title)} · Warren` : "Warren";
  }, [room, world?.spawn]);

  if (!isSlug(slug)) return <NotFound />;
  if (!room && notOpen(q.error, worldQ.error)) return <NotOpen />;
  if (q.isError && !room) {
    if (q.error instanceof DecodeError) return <NotFound title="This room's data didn't make sense to us" detail={q.error.message} />;
    const page = ghostPageUrl(network, slug);
    return (
      <NotFound title={`Can't reach ${network.label}`} detail="The node did not answer. The rooms live on-chain, so nothing is lost: try again in a moment, or read this room on gnoweb.">
        <button type="button" className="btn btn-wood btn-m" onClick={() => { void q.refetch(); }} disabled={q.isFetching}>{q.isFetching ? "Trying…" : "Try again"}</button>
        {page ? <a className="btn btn-ghost btn-m" href={page} target="_blank" rel="noopener noreferrer">gnoweb ↗</a> : null}
      </NotFound>
    );
  }
  if (q.data === null) return <NotFound title={`There is no room called ${slug}`} />;
  if (!room) return <Loading />;
  const isSpawn = room.path === world?.spawn;
  const visible = room.listed || isSpawn;
  return (
    <CommandProvider slug={slug}>
      <div className={`room-layout ${mobile ? "is-mobile" : ""}`}>
        <Stage room={room} isSpawn={isSpawn} directory={directory} spawnPath={world?.spawn ?? null} mobile={mobile} offline={q.isError} />
        {mobile ? (
          <MobileTabs room={room} visible={visible} isSpawn={isSpawn} directory={directory} />
        ) : (
          <aside className="side" aria-label="About this room">
            <Side room={room} visible={visible} isSpawn={isSpawn} directory={directory} />
          </aside>
        )}
      </div>
    </CommandProvider>
  );
}
