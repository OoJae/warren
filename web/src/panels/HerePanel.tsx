import type { ReactNode } from "react";
import { Link } from "wouter";
import type { Room } from "../world/types.ts";
import { tintOf } from "../scene/tints.ts";
import { cleanName } from "../text/sanitize.ts";
import { playerRoute } from "../world/links.ts";
import { AiBadge } from "../ui/Badge.tsx";
import { Panel } from "../ui/Frame.tsx";
import { Avatar } from "./Avatar.tsx";

/**
 * Who is here (docs/design-web.md §5.7): newest first, you marked, [AI]
 * badges, and each person's swatch in the colour the scene draws them in.
 */
export function HerePanel(props: { room: Room; self: string | null; visible: boolean }): ReactNode {
  const { room, self } = props;
  const others = room.hereCount - room.here.length;
  return (
    <Panel title="Here" count={props.visible ? room.hereCount : null} id="here">
      {!props.visible ? (
        <p className="muted">Nobody can be seen in an unlisted room.</p>
      ) : room.here.length === 0 ? (
        <p className="muted">Nobody is here right now. Rooms fill up as players walk through.</p>
      ) : (
        <ul className="people">
          {room.here.map((p) => {
            const href = playerRoute(p.name);
            const name = <bdi>{cleanName(p.name)}</bdi>;
            return (
              <li key={p.name} className={p.name === self ? "person me" : "person"}>
                {/* the scene's tint for this name (scene.ts people): a pure function of the name, the same in every room */}
                <Avatar tint={tintOf(p.name)} />
                {href ? <Link href={href} className="person-name">{name}</Link> : <span className="person-name">{name}</span>}
                {p.agent ? <AiBadge /> : null}
                {p.name === self ? <span className="you">you</span> : null}
              </li>
            );
          })}
          {others > 0 || room.hereMore ? (
            <li className="person more">
              and {String(Math.max(others, 0))}
              {room.hereMore ? " or more" : ""} others
            </li>
          ) : null}
        </ul>
      )}
    </Panel>
  );
}
