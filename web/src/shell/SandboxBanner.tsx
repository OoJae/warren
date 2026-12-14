// The strip under the top bar on a sandbox build (docs/design-web.md §3.3):
// wiped nightly and when next, being reset, or reset since this page loaded
// with a Reload button. It polls the sandbox's /health every minute, every
// 10 s while the sandbox is not up.

import { type ReactNode, useEffect } from "react";
import { network } from "../config/networks.ts";
import { bannerView } from "../sandbox/banner.ts";
import { pollHealth, useSandbox } from "../sandbox/store.ts";
import { Button } from "../ui/Button.tsx";
import { useNow } from "./useNow.ts";

/** The banner's height in px (base.css, --banner-h): the room's scene leaves room for it. */
export const BANNER_H = 28;

export function SandboxBanner(): ReactNode {
  const s = useSandbox();
  const now = useNow(30_000);
  const boot = s.boot;
  const view = boot ? bannerView({ boot, latest: s.latest, unreachable: s.unreachable, rpc503: s.rpc503, now: new Date(now) }) : null;
  const fast = view?.kind === "resetting" || view?.kind === "down";
  useEffect(() => {
    const t = setInterval(() => { void pollHealth(network.rpcUrl); }, fast ? 10_000 : 60_000);
    return () => { clearInterval(t); };
  }, [fast]);
  if (!view) return null;
  return (
    <div className={`sandbox-banner sandbox-${view.kind}`} role="status" aria-live="polite" title={view.text}>
      <span className="sandbox-tag">Sandbox</span>
      <span className="sandbox-text">
        <span className="sandbox-long">{view.text}</span>
        <span className="sandbox-short">{view.short}</span>
      </span>
      {view.reload ? (
        <Button variant="gold" size="s" className="sandbox-reload" onClick={() => { window.location.reload(); }}>Reload</Button>
      ) : null}
    </div>
  );
}
