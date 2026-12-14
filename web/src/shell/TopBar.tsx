import { type ReactNode, useState } from "react";
import { Link, useLocation } from "wouter";
import { network } from "../config/networks.ts";
import { CODE_COMMIT_WHY, codeCommit } from "../config/site.ts";
import { usePlay } from "../session/store.ts";
import { useSettings } from "../session/settings.ts";
import { useBurnerHint } from "../session/burnerHint.ts";
import { useWorld } from "../world/queries.ts";
import { Button } from "../ui/Button.tsx";
import { Mark, Wordmark } from "../brand/Mark.tsx";
import { SessionChip } from "./SessionChip.tsx";


function Settings(): ReactNode {
  const s = useSettings();
  const [open, setOpen] = useState(false);
  return (
    <div className="settings">
      <button type="button" className="icon-btn" aria-expanded={open} aria-controls="settings-menu" aria-label="Settings" onClick={() => { setOpen(!open); }}>
        <span aria-hidden="true">⚙</span>
      </button>
      {open ? (
        <div className="menu" id="settings-menu">
          <label className="check"><input type="checkbox" checked={s.typewriter} onChange={(e) => { s.set({ typewriter: e.target.checked }); }} /> Typewriter</label>
          <label className="check"><input type="checkbox" checked={s.pixelFont} onChange={(e) => { s.set({ pixelFont: e.target.checked }); }} /> Pixel font in the terminal</label>
          <label className="check"><input type="checkbox" checked={s.motion === "reduce"} onChange={(e) => { s.set({ motion: e.target.checked ? "reduce" : "system" }); }} /> Reduce motion</label>
          <label className="check"><input type="checkbox" checked={s.receipts} onChange={(e) => { s.set({ receipts: e.target.checked }); }} /> Receipts</label>
        </div>
      ) : null}
    </div>
  );
}

export function TopBar(): ReactNode {
  const world = useWorld().data;
  const commit = codeCommit();
  const play = usePlay();
  const burner = useBurnerHint((s) => s.hint);
  const [loc] = useLocation();
  return (
    <header className="topbar">
      <Link href="/" className="wordmark" aria-label="Warren, home">
        <Mark size={16} scale={2} className="wordmark-icon" />
        <Wordmark scale={2} className="wordmark-text" />
      </Link>
      <span className={`net net-${network.key}`} title={`${network.label} (${network.chainId})`}>
        <span className="net-dot" aria-hidden="true" />
        <span className="net-long">{network.label}</span>
        <span className="net-short">{network.shortLabel}</span>
        {/* the world here runs older code than this repository's: a link, since a touch screen shows no title */}
        {commit !== null ? (
          <a className="net-code" href={CODE_COMMIT_WHY} target="_blank" rel="noopener noreferrer" title={`The world on ${network.label} runs the code of commit ${commit}: why, in the README`}>
            code {commit}
          </a>
        ) : null}
      </span>
      {world ? (
        <p className="counts" aria-label="The world right now">
          <span><b>{world.rooms}</b> {world.rooms === 1 ? "room" : "rooms"}</span>
          <span><b>{world.players}</b> {world.players === 1 ? "player" : "players"}</span>
          <span><b>{world.items}</b> {world.items === 1 ? "thing" : "things"}</span>
        </p>
      ) : <p className="counts" />}
      <nav className="nav" aria-label="Main">
        <Link href="/map" className={loc === "/map" ? "nav-a nav-on" : "nav-a"}>Map</Link>
        <Link href="/build" className={loc.startsWith("/build") ? "nav-a nav-on" : "nav-a"}>Build</Link>
        <Link href="/how-it-works" className="nav-a nav-wide">How it works</Link>
      </nav>
      <Settings />
      {play.status === "playing" || play.status === "connected" ? (
        <SessionChip />
      ) : network.instantPlay && burner !== null && play.status === "ghost" ? (
        // a returning burner player goes straight back to their key and player
        <Button variant="gold" className="play-btn" onClick={() => { play.openDialog("burner"); }}
          aria-label={burner !== "" ? `Continue playing as ${burner}` : "Continue with this browser's key"}
          title="This browser keeps your key: press to go on playing">
          {burner !== "" ? <>Continue <span className="play-as">as {burner}</span></> : "Continue"}
        </Button>
      ) : (
        <Button variant="gold" className="play-btn" onClick={() => { play.openDialog(); }} disabled={play.status === "connecting"}>
          {play.status === "connecting" ? "Connecting…" : "Play"}
        </Button>
      )}
    </header>
  );
}
