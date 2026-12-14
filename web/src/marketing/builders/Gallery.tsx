import { useQueries } from "@tanstack/react-query";
import { type ReactNode, useMemo } from "react";
import { Link } from "wouter";
import { network } from "../../config/networks.ts";
import { useReducedMotion } from "../../session/settings.ts";
import { svg } from "../../scene/scene.ts";
import { still } from "../../scene/still.ts";
import { svgDataUri } from "../../scene/SceneView.tsx";
import { shortAddr } from "../../text/format.ts";
import { cleanTitle } from "../../text/sanitize.ts";
import { reads } from "../../world/client.ts";
import { keys, useDirectory } from "../../world/queries.ts";
import type { Room, RoomSummary } from "../../world/types.ts";
import { isAddr } from "../../world/validate.ts";
import { galleryRooms } from "./content.ts";
import { Pic } from "./Pic.tsx";

/**
 * Rooms already built, read live: the directory (RoomsJSON), its listed
 * rooms, each drawn from its RoomJSON by the client's port of the world's
 * renderer. Nothing is shown that the chain did not answer: while it reads,
 * or if it cannot, a quiet status line.
 */
export function Gallery(): ReactNode {
  const dir = useDirectory();
  const rooms = useMemo(() => galleryRooms(dir.data ?? [], network.worldPath), [dir.data]);
  const live = useQueries({
    queries: rooms.map((r) => ({ queryKey: keys.room(r.slug), queryFn: () => reads.room(r.slug), staleTime: 60_000, retry: 1 })),
  });
  const reduce = useReducedMotion();

  if (dir.isPending) return <p className="bd-status" role="status">Reading the rooms from {network.label}…</p>;
  if (dir.isError) return <p className="bd-status" role="status">The rooms could not be read just now.</p>;
  if (rooms.length === 0) return <p className="bd-status">No room is listed yet.</p>;
  return (
    <ul className="bd-rooms" aria-label="Rooms read live from the chain">
      {rooms.map((r, i) => <RoomCard key={r.slug} summary={r} room={live[i]?.data ?? null} reduce={reduce} />)}
    </ul>
  );
}

function RoomCard({ summary, room, reduce }: { summary: RoomSummary; room: Room | null; reduce: boolean }): ReactNode {
  // chain text: cleaned, and rendered only as text
  const title = cleanTitle(summary.title) || summary.slug;
  const src = useMemo(() => {
    if (!room?.listed) return null;
    const s = svg(room.scene, room.state, [], []);
    return svgDataUri(reduce ? still(s) : s);
  }, [room, reduce]);
  return (
    <li className="bd-room">
      <Pic src={src} alt={`Pixel-art scene of ${title}.`} className="bd-room-pic" />
      <div className="bd-room-text">
        {/* summary.slug passed isSlug in galleryRooms, so it passes isRoomRef */}
        <h3 className="bd-room-h"><Link href={`/room/${summary.slug}`} className="bd-room-a">{title}</Link></h3>
        {isAddr(summary.owner) ? (
          <p className="bd-room-owner"><span className="mk-label">Owner</span> <code>{shortAddr(summary.owner)}</code></p>
        ) : null}
      </div>
    </li>
  );
}
