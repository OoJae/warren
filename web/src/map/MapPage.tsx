// The world map (docs/design-web.md §5.8): MapSVG as an image, scaled crisp,
// one transparent button per room over it, and the room directory below.

import { type ReactNode, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { network } from "../config/networks.ts";
import { svgDataUri } from "../scene/SceneView.tsx";
import { useCrispFit } from "../scene/useCrispFit.ts";
import { still } from "../scene/still.ts";
import { useReducedMotion } from "../session/settings.ts";
import { reads } from "../world/client.ts";
import { keys, useDirectory, useMapSvg, useWorld } from "../world/queries.ts";
import { mapGeometry, viewBoxOf } from "../world/mapGeometry.ts";
import type { RoomSummary } from "../world/types.ts";
import { cleanTitle } from "../text/sanitize.ts";
import { describeEntry, roomNames } from "./journal.ts";
import { roomRoute } from "../world/links.ts";
import { isSlug } from "../world/validate.ts";
import { Panel } from "../ui/Frame.tsx";
import { NotOpen, notOpen } from "../shell/Home.tsx";

type Sort = "visits" | "solves" | "title" | "here";

function Directory(props: { rooms: readonly RoomSummary[]; spawnPath: string | null }): ReactNode {
  const [sort, setSort] = useState<Sort>("visits");
  const rows = useMemo(() => {
    const r = [...props.rooms];
    const title = (x: RoomSummary): string => (x.listed || x.path === props.spawnPath ? x.title : `~${x.slug}`);
    r.sort((a, b) => sort === "title" ? title(a).localeCompare(title(b)) : sort === "here" ? b.count - a.count : sort === "solves" ? b.solves - a.solves : b.visits - a.visits);
    return r;
  }, [props.rooms, props.spawnPath, sort]);
  const th = (s: Sort, label: string): ReactNode => (
    <th scope="col" aria-sort={sort === s ? (s === "title" ? "ascending" : "descending") : "none"}>
      <button type="button" className={sort === s ? "sort sort-on" : "sort"} onClick={() => { setSort(s); }}>{label}</button>
    </th>
  );
  return (
    <table className="dir">
      <thead>
        <tr>
          {th("title", "Room")}
          {th("here", "Here")}
          {th("visits", "Visits")}
          {th("solves", "Solves")}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const shown = r.listed || r.path === props.spawnPath;
          return (
            <tr key={r.path} className={shown ? "" : "row-unlisted"}>
              <td>
                {shown && isSlug(r.slug) ? <Link href={roomRoute(r.slug)}>{cleanTitle(r.title)}</Link> : <span className="muted">{r.slug} (unlisted)</span>}
                {!r.placed && shown ? <span className="muted"> · off the map</span> : null}
              </td>
              <td>{r.count > 0 ? <b className="here-n">{r.count}</b> : <span className="muted">0</span>}</td>
              <td>{r.visits}</td>
              <td>{r.solves}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Journal(props: { rooms: readonly RoomSummary[] | undefined; spawnPath: string | null }): ReactNode {
  const q = useQuery({ queryKey: keys.journal(), queryFn: () => reads.journal(), refetchInterval: 60_000 });
  const entries = (q.data ?? []).slice(-12).reverse();
  const names = useMemo(() => roomNames(props.rooms ?? [], props.spawnPath), [props.rooms, props.spawnPath]);
  return (
    <Panel title="Changes to the world" id="journal">
      {entries.length === 0 ? <p className="muted">Nothing yet.</p> : (
        <ol className="journal">
          {entries.map((e, i) => (
            <li key={`${String(e.h)}-${String(i)}`}><span className="h">#{e.h}</span> {describeEntry(e, names)}</li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

export function MapPage(): ReactNode {
  const worldQ = useWorld();
  const world = worldQ.data ?? null;
  const svgQ = useMapSvg(true);
  const dir = useDirectory(true);
  const reduce = useReducedMotion();
  const [, navigate] = useLocation();
  const box = useRef<HTMLDivElement>(null);
  const svgText = svgQ.data ?? "";
  const vb = viewBoxOf(svgText);
  const fit = useCrispFit(box, null, 3, vb?.w ?? 336, vb?.h ?? 336);
  const k = fit.k;
  const width = fit.width;
  const geo = useMemo(() => (dir.data && world ? mapGeometry(dir.data, world.spawn) : null), [dir.data, world]);
  // the map is drawn around the spawn (WorldJSON.spawn), wherever governance has put it
  const spawnTitle = dir.data?.find((r) => r.path === world?.spawn)?.title ?? null;
  const overlay = geo && vb && geo.w === vb.w && geo.h === vb.h ? geo : null;
  const src = useMemo(() => (svgText ? svgDataUri(reduce ? still(svgText) : svgText) : null), [svgText, reduce]);

  if (notOpen(worldQ.error, svgQ.error, dir.error)) return <NotOpen />;
  return (
    <div className="page map-page">
      <div className="map-col" ref={box}>
        <h1 className="page-title">The Warren</h1>
        <p className="muted">Every room around {spawnTitle !== null ? cleanTitle(spawnTitle) : "the spawn"}, where newcomers arrive. A room is a realm someone deployed; click one to walk in as a ghost.</p>
        <div className="frame map-frame">
          {src && vb ? (
            <div className="map" style={{ width: `${String(width)}px`, height: `${String(fit.height)}px` }}>
              <img src={src} alt={`Map of ${String(geo?.areas.length ?? 0)} rooms around the spawn`} width={width} height={fit.height} />
              {overlay ? overlay.areas.map((a) => (
                <button
                  key={a.slug}
                  type="button"
                  className="map-hit"
                  style={{ left: `${String(a.x * k)}px`, top: `${String(a.y * k)}px`, width: `${String(a.w * k)}px`, height: `${String(a.h * k)}px` }}
                  aria-label={`${cleanTitle(a.title)}${a.count > 0 ? `, ${String(a.count)} here` : ""}`}
                  title={cleanTitle(a.title)}
                  onClick={() => { navigate(roomRoute(a.slug)); }}
                />
              )) : null}
            </div>
          ) : (
            <div className="scene-loading">{svgQ.isError ? `Can't reach ${network.label}.` : "Unrolling the map…"}</div>
          )}
        </div>
      </div>
      <div className="map-side">
        <Panel title="Rooms" count={dir.data?.length ?? null} id="directory">
          {dir.data ? <Directory rooms={dir.data} spawnPath={world?.spawn ?? null} /> : <p className="muted">{dir.isError ? `Can't reach ${network.label}.` : "Loading the directory…"}</p>}
        </Panel>
        <Journal rooms={dir.data} spawnPath={world?.spawn ?? null} />
      </div>
    </div>
  );
}
