import { QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, Suspense, lazy } from "react";
import { Route, Router, Switch, useLocation } from "wouter";
import { SANDBOX_BUILD } from "../sandbox/booted.ts";
import { useSettings } from "../session/settings.ts";
import { TopBar } from "../shell/TopBar.tsx";
import { SandboxBanner } from "../shell/SandboxBanner.tsx";
import { PlayDialog } from "../shell/PlayDialog.tsx";
import { JoinDialog } from "../shell/JoinDialog.tsx";
import { GrantDialog } from "../shell/GrantDialog.tsx";
import { BurnerDialog } from "../shell/BurnerDialog.tsx";
import { AskDialog } from "../ui/ask.tsx";
import { SessionPanel } from "../shell/SessionPanel.tsx";
import { SessionWatch } from "../shell/SessionWatch.tsx";
import { Home } from "../shell/Home.tsx";
import { RoomPage } from "../shell/RoomPage.tsx";
import { PlayerPage } from "../shell/PlayerPage.tsx";
import { NotFound } from "../shell/NotFound.tsx";
import { MapPage } from "../map/MapPage.tsx";
import { COMMAND_INPUT_ID } from "../terminal/Prompt.tsx";

import { isMarketing } from "../marketing/routes.ts";
import { aroundNav } from "../ui/transition.ts";
import { ChunkBoundary } from "../ui/ChunkBoundary.tsx";
import { orReload, retrying } from "../ui/chunks.ts";
import { queryClient } from "./queryClient.ts";

// The brand's pages (the front page, how it works, building, agents, the brand) are a chunk of their own, outside the game's shell.
// Each page's chunk is loaded with retries (ui/chunks.ts), then one reload of the page, then ChunkBoundary's message.
const Marketing = lazy(() => retrying(() => import("../marketing/Marketing.tsx")).catch(orReload<typeof import("../marketing/Marketing.tsx")>));

// The Workshop (its templates, lint and editor) is a chunk of its own: most visitors never build.
const BuildPage = lazy(() =>
  retrying(() => import("../shell/BuildPage.tsx"))
    .catch(orReload<typeof import("../shell/BuildPage.tsx")>)
    .then((m) => ({ default: m.BuildPage })),
);

function Building(): ReactNode {
  return (
    <ChunkBoundary>
      <Suspense fallback={<div className="page page-narrow"><p className="muted" role="status">Opening the Workshop…</p></div>}>
        <BuildPage />
      </Suspense>
    </ChunkBoundary>
  );
}

function Routes(): ReactNode {
  return (
    <Switch>
      <Route path="/play"><Home /></Route>
      <Route path="/room/:slug">{(p) => <RoomPage key="room" slug={p.slug} />}</Route>
      <Route path="/player/:name">{(p) => <PlayerPage name={p.name} />}</Route>
      <Route path="/map"><MapPage /></Route>
      <Route path="/build"><Building /></Route>
      <Route path="/build/*"><Building /></Route>
      <Route><NotFound /></Route>
    </Switch>
  );
}

/** Skip to the command line where there is one (a room), else to the page's content (A2). */
function SkipLink(): ReactNode {
  const [loc] = useLocation();
  return loc.startsWith("/room/")
    ? <a className="skip" href={`#${COMMAND_INPUT_ID}`}>Skip to command line</a>
    : <a className="skip" href="#main">Skip to content</a>;
}

export function App(): ReactNode {
  return (
    <Router aroundNav={aroundNav}>
      <Shells />
    </Router>
  );
}

function Shells(): ReactNode {
  const pixelFont = useSettings((s) => s.pixelFont);
  const [loc] = useLocation();
  if (isMarketing(loc)) {
    return (
      <QueryClientProvider client={queryClient}>
        <ChunkBoundary>
          <Suspense fallback={<div className="mk-boot" aria-busy="true" />}>
            <Marketing />
          </Suspense>
        </ChunkBoundary>
      </QueryClientProvider>
    );
  }
  return (
    <QueryClientProvider client={queryClient}>
      <div className={`app ${pixelFont ? "" : "plain-terminal"} ${SANDBOX_BUILD ? "has-banner" : ""}`}>
        <SkipLink />
        <TopBar />
        {SANDBOX_BUILD ? <SandboxBanner /> : null}
        <main className="main" id="main" tabIndex={-1}>
          <Routes />
        </main>
        <PlayDialog />
        <JoinDialog />
        <GrantDialog />
        <BurnerDialog />
        <AskDialog />
        <SessionPanel />
        <SessionWatch />
      </div>
    </QueryClientProvider>
  );
}
