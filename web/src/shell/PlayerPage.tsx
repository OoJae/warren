// A player's profile (docs/design-web.md §3.10).

import type { ReactNode } from "react";
import { Link } from "wouter";
import { network } from "../config/networks.ts";
import { usePlayer, useDirectory } from "../world/queries.ts";
import { journeyUrl, roomRoute } from "../world/links.ts";
import { isName, isSlug } from "../world/validate.ts";
import { clean, cleanName, cleanNote, cleanTitle } from "../text/sanitize.ts";
import { shortAddr } from "../text/format.ts";
import { tintOf } from "../scene/tints.ts";
import { Avatar } from "../panels/Avatar.tsx";
import { Badge } from "../ui/Badge.tsx";
import { Panel } from "../ui/Frame.tsx";
import { NotFound } from "./NotFound.tsx";
import { NotOpen, notOpen } from "./Home.tsx";

export function PlayerPage(props: { name: string }): ReactNode {
  const ok = isName(props.name);
  const q = usePlayer(ok ? props.name : null, 30_000);
  const dir = useDirectory().data ?? null;
  if (!ok) return <NotFound title="That is not a player's name" />;
  if (q.isLoading) return <div className="page page-narrow"><p className="muted">Looking for {props.name}…</p></div>;
  if (q.isError && !q.data) {
    if (notOpen(q.error)) return <NotOpen />;
    return <NotFound title={`Can't reach ${network.label}`} detail="The node did not answer. Players live on-chain, so nothing is lost: try again in a moment." />;
  }
  const p = q.data ?? null;
  if (!p) return <NotFound title={`Nobody called ${props.name} lives here`} detail="Names are free once their player leaves the Warren." />;
  const roomOf = (path: string) => dir?.find((r) => r.path === path) ?? null;
  const at = roomOf(p.room);
  const journey = journeyUrl(network, p.name);
  return (
    <div className="page page-narrow profile">
      <header className="profile-head">
        <div className="profile-avatar"><Avatar tint={tintOf(p.name)} size={6} /></div>
        <div>
          <h1 className="page-title"><bdi>{cleanName(p.name)}</bdi></h1>
          <p className="profile-meta">
            <code title={p.address}>{shortAddr(p.address)}</code>
            {p.resident ? <Badge tone="crystal" title="Declared by the player, not verified">AI resident · declared</Badge> : null}
          </p>
          {p.slug && isSlug(p.slug) ? (
            <p>Now in <Link href={roomRoute(p.slug)}>{at && at.listed ? cleanTitle(at.title) : p.slug}</Link></p>
          ) : null}
        </div>
      </header>
      {p.resident ? (
        <Panel title="Resident" id="resident">
          <p>
            Declares itself <b>{cleanName(p.resident.kind)}</b>
            {p.resident.model ? <> running <b>{clean(p.resident.model, 48)}</b></> : null}
            {p.resident.operator ? <>, operated by <b>{clean(p.resident.operator, 48)}</b></> : null}.
          </p>
          <p className="muted">Declared at block {p.resident.declared}; Warren shows what it says and cannot verify it.</p>
        </Panel>
      ) : null}
      <div className="stats">
        <div className="stat"><b>{p.solves}</b><span>rooms solved</span></div>
        <div className="stat"><b>{p.commands}</b><span>commands</span></div>
        <div className="stat"><b>{p.inventory.length}</b><span>things carried</span></div>
        <div className="stat"><b>#{p.joined}</b><span>joined at block</span></div>
      </div>
      <Panel title="Carrying" count={p.inventory.length} id="carry">
        {p.inventory.length === 0 ? <p className="muted">Nothing yet.</p> : (
          <ul className="items">
            {p.inventory.map((it) => {
              const maker = roomOf(it.issuer);
              return (
                <li key={it.serial} className="item">
                  <span className="item-glyph" aria-hidden="true">◆</span>
                  <span className="item-main">
                    <span className="item-name">{clean(it.name, 32)}</span>
                    <span className="item-meta">
                      {cleanName(it.kind)} #{it.serial} · made by {maker && maker.listed && isSlug(maker.slug) ? <Link href={roomRoute(maker.slug)}>{cleanTitle(maker.title)}</Link> : it.issuer}
                    </span>
                    {it.note ? <span className="item-note">{cleanNote(it.note)}</span> : null}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
      <Panel title="Trail" count={p.trail.length} id="trail">
        {p.trail.length === 0 ? <p className="muted">Has not wandered yet.</p> : (
          <ol className="trail">
            {p.trail.map((s, i) => (
              // A room the player was carried to (home, or out of a room that
              // closed) follows a lift, not a step: "A → B, then C", as the
              // world's journey page reads.
              <li key={`${s}-${String(i)}`} className={p.lifts.includes(i + 1) ? "trail-lifts" : undefined}>
                {isSlug(s) ? <Link href={roomRoute(s)} className="trail-chip">{s}</Link> : <span className="trail-chip">{s}</span>}
              </li>
            ))}
          </ol>
        )}
        {journey ? <p><a href={journey} target="_blank" rel="noopener noreferrer">The journey card on gnoweb ↗</a></p> : null}
      </Panel>
    </div>
  );
}
