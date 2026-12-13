import type { ReactNode } from "react";
import { Link } from "wouter";
import type { Item, Room, RoomSummary } from "../world/types.ts";
import { clean, cleanName, cleanNote, cleanTitle } from "../text/sanitize.ts";
import { roomRoute } from "../world/links.ts";
import { Panel } from "../ui/Frame.tsx";
import { useCommands } from "../terminal/controller.tsx";

function Maker(props: { issuer: string; directory: readonly RoomSummary[] | null }): ReactNode {
  const r = props.directory?.find((d) => d.path === props.issuer);
  if (!r) return <span className="maker">{props.issuer}</span>;
  if (!r.listed) return <span className="maker">{r.slug} (unlisted)</span>;
  return <Link href={roomRoute(r.slug)} className="maker">{cleanTitle(r.title)}</Link>;
}

function ItemRow(props: { item: Item; directory: readonly RoomSummary[] | null; verb: "examine" | "take"; ghost: boolean }): ReactNode {
  const { item } = props;
  const cmd = useCommands();
  return (
    <li className="item">
      <span className="item-glyph" aria-hidden="true">◆</span>
      <span className="item-main">
        <button type="button" className="tok tok-item item-name" onClick={() => { cmd.run(`${props.ghost ? "examine" : props.verb} ${item.name}`); }} title={cleanNote(item.note)}>
          {clean(item.name, 32)}
        </button>
        <span className="item-meta">
          {cleanName(item.kind)} · from <Maker issuer={item.issuer} directory={props.directory} />
        </span>
      </span>
    </li>
  );
}

/** What you carry and what lies on the floor (docs/design-web.md §5.7). */
export function BagPanel(props: { room: Room; inventory: readonly Item[] | null; directory: readonly RoomSummary[] | null; visible: boolean }): ReactNode {
  const inv = props.inventory;
  const ghost = inv === null;
  return (
    <Panel
      title={ghost ? "On the floor" : "Bag"}
      count={ghost ? (props.visible && props.room.floor.length > 0 ? props.room.floor.length : null) : inv.length}
      id="bag"
      className={ghost && (!props.visible || props.room.floor.length === 0) ? "panel-quiet" : ""}
    >
      {!ghost ? (
        inv.length === 0 ? <p className="muted">You carry nothing yet.</p> : (
          <ul className="items">{inv.map((it) => <ItemRow key={it.serial} item={it} directory={props.directory} verb="examine" ghost={false} />)}</ul>
        )
      ) : null}
      {!ghost && props.room.floor.length > 0 ? <h3 className="sub-h">On the floor</h3> : null}
      {props.visible && props.room.floor.length > 0 ? (
        <ul className="items">{props.room.floor.map((it) => <ItemRow key={it.serial} item={it} directory={props.directory} verb="take" ghost={ghost} />)}</ul>
      ) : ghost ? (
        <p className="muted">{props.visible ? "nothing here" : "Withheld until the room is listed."}</p>
      ) : null}
    </Panel>
  );
}
