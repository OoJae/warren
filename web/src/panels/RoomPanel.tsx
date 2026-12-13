import { type ReactNode, useState } from "react";
import { network } from "../config/networks.ts";
import type { Room } from "../world/types.ts";
import { ghostPageUrl, playerRoute, roomRecordUrl, sourceUrl } from "../world/links.ts";
import { cleanName, cleanTitle } from "../text/sanitize.ts";
import { shortAddr } from "../text/format.ts";
import { Badge } from "../ui/Badge.tsx";
import { Panel } from "../ui/Frame.tsx";
import { Link } from "wouter";
import { usePlay } from "../session/store.ts";
import { useCommands } from "../terminal/controller.tsx";

function Copy(props: { text: string; label: string }): ReactNode {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="copy"
      aria-label={`Copy ${props.label}`}
      onClick={() => {
        void navigator.clipboard.writeText(props.text).then(() => {
          setDone(true);
          setTimeout(() => { setDone(false); }, 1200);
        });
      }}
    >
      {done ? "copied" : "copy"}
    </button>
  );
}

const TIPS: readonly { label: string; ugnot: bigint }[] = [
  { label: "0.1", ugnot: 100_000n },
  { label: "1", ugnot: 1_000_000n },
  { label: "5", ugnot: 5_000_000n },
];

/** The room's record (docs/design-web.md §5.7). */
export function RoomPanel(props: { room: Room; visible: boolean; isSpawn: boolean }): ReactNode {
  const { room, visible } = props;
  const playing = usePlay((s) => s.status === "playing");
  const cmd = useCommands();
  const code = room.handler || room.describe;
  const src = sourceUrl(network, room.path);
  const page = ghostPageUrl(network, room.slug);
  const record = roomRecordUrl(network, room.slug);
  return (
    <Panel title="Room" id="room-info">
      <p className="room-name">{visible ? cleanTitle(room.title) : `${room.slug} (unlisted)`}</p>
      <div className="badges">
        {props.isSpawn ? <Badge tone="gold" title="Where every newcomer arrives">Spawn</Badge> : null}
        {code ? (
          <Badge tone="crystal" title="Its code runs in your transaction; Warren caps what it may store at your expense at 0.5 GNOT">
            {room.listed ? "Has code · reviewed" : "Has code"}
          </Badge>
        ) : <Badge tone="stone" title="No code: scenery only">Scenery</Badge>}
        {room.open ? <Badge tone="moss" title="Builders may dig a portal from here to a room of their own">Open to builders</Badge> : null}
        {!room.listed && !props.isSpawn ? <Badge tone="ember">Unlisted</Badge> : null}
      </div>
      <dl className="facts">
        <div><dt>Owner</dt><dd><code title={room.owner}>{shortAddr(room.owner)}</code> <Copy text={room.owner} label="owner address" /></dd></div>
        <div><dt>Visits</dt><dd>{room.visits} <span className="muted">by {room.uniques} {room.uniques === 1 ? "player" : "players"}</span></dd></div>
        {room.handler ? (
          <div>
            <dt>Solved</dt>
            <dd>
              {room.solves === 0 ? <span className="muted">not yet</span> : `${String(room.solves)}×`}
              {room.firstSolvers.length > 0 ? (
                <span className="first">
                  {" first: "}
                  {room.firstSolvers.slice(0, 5).map((n, i) => {
                    const href = playerRoute(n);
                    return (
                      <span key={n}>
                        {i > 0 ? ", " : ""}
                        {href ? <Link href={href}><bdi>{cleanName(n)}</bdi></Link> : <bdi>{cleanName(n)}</bdi>}
                      </span>
                    );
                  })}
                </span>
              ) : null}
            </dd>
          </div>
        ) : null}
        <div><dt>Tips</dt><dd>{(room.tips / 1_000_000).toLocaleString("en", { maximumFractionDigits: 4 })} GNOT <span className="muted">ever</span></dd></div>
        {room.flags > 0 ? <div><dt>Flags</dt><dd className="warn-text">{room.flags}</dd></div> : null}
      </dl>
      {code ? (
        <p className="note">
          This room&apos;s own code answers your commands. Warren signs every command with a 0.5 GNOT cap on what it may store at your expense.
        </p>
      ) : null}
      <div className="room-actions">
        {src ? <a className="btn btn-wood btn-s" href={src} target="_blank" rel="noopener noreferrer">Read its code ↗</a> : null}
        {page ? <a className="btn btn-ghost btn-s" href={page} target="_blank" rel="noopener noreferrer">gnoweb page ↗</a> : null}
      </div>
      <div className="tip-row" role="group" aria-label="Tip this room">
        <span className="tip-label">Tip</span>
        {playing ? TIPS.map((t) => (
          <button
            key={t.label}
            type="button"
            className="btn btn-ghost btn-s"
            disabled={cmd.tipping}
            title={`Tip ${t.label} GNOT to the room's jar (your main key signs)`}
            onClick={() => { cmd.tip(t.ugnot); }}
          >
            {t.label}
          </button>
        )) : (
          // a ghost sees why, and the way in, rather than three dead buttons
          <span className="tip-ghost">
            the builder: <button type="button" className="tok" onClick={() => { const p = usePlay.getState(); p.openDialog(p.status === "connected" && p.pending ? p.pending : "play"); }}>play</button> first
          </span>
        )}
        {record ? <a className="tip-jar" href={record} target="_blank" rel="noopener noreferrer">jar ↗</a> : null}
      </div>
    </Panel>
  );
}
