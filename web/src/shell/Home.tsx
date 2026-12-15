import { type ReactNode, useEffect } from "react";
import { useLocation } from "wouter";
import { network } from "../config/networks.ts";
import { usePlay } from "../session/store.ts";
import { usePlayer, useRoom, useWorld } from "../world/queries.ts";
import { roomRoute, worldHomeUrl } from "../world/links.ts";
import { ReadError } from "../chain/rpc.ts";
import { twinHref } from "../config/site.ts";
import { NotFound } from "./NotFound.tsx";

/** "/play" → the spawn room, or a joined player's room. */
export function Home(): ReactNode {
  const [, navigate] = useLocation();
  const w = useWorld();
  const play = usePlay();
  const me = usePlayer(play.status === "playing" ? play.master : null).data ?? null;
  const spawn = useRoom(w.data?.spawn ?? null, false).data ?? null;
  useEffect(() => {
    if (me && me.slug !== "") navigate(roomRoute(me.slug), { replace: true });
    else if (spawn) navigate(roomRoute(spawn.slug), { replace: true });
  }, [me, spawn, navigate]);
  if (notOpen(w.error)) return <NotOpen />;
  if (w.isError) return <NotFound title={`Can't reach ${network.label}`} detail="The chain did not answer. Retrying…" />;
  return (
    <div className="room-layout">
      <div className="stage">
        <div className="scene-wrap">
          <div className="frame frame-empty" aria-busy="true">
            <div className="scene-loading">Lighting the lanterns…</div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Whether any of these read errors says the world realm is not on this network. */
export function notOpen(...errors: readonly unknown[]): boolean {
  return errors.some((e) => e instanceof ReadError && e.notDeployed);
}

/** R7: the world is not deployed on this network yet. Every page says so the same way. */
export function NotOpen(): ReactNode {
  const twin = twinHref("/");
  const gnoweb = worldHomeUrl(network);
  return (
    <div className="page page-narrow nothing">
      <div className="nothing-art" aria-hidden="true"><span>⌂</span></div>
      <h1>The Warren isn&apos;t open on {network.label} yet</h1>
      <p className="muted">Its world realm, {network.worldPath}, is not on this network. Check back soon.</p>
      {twin ? <p>Meanwhile you can play it on the Onyx testnet, free and without a wallet.</p> : null}
      <p className="nothing-actions">
        {twin ? <a className="btn btn-gold btn-m" href={twin}>Play on the testnet</a> : null}
        {gnoweb ? <a className="btn btn-wood btn-m" href={gnoweb} target="_blank" rel="noopener noreferrer">Look on gnoweb ↗</a> : null}
      </p>
    </div>
  );
}
