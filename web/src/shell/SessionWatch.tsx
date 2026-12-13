// Re-checks the play session on chain every minute while playing with one
// (docs/design-web.md §3.7), and when the tab comes back into view, so the
// chip's allowance and expiry stay the chain's numbers.

import { type ReactNode, useEffect } from "react";
import { CHECK_EVERY_MS } from "../session/types.ts";
import { usePlay } from "../session/store.ts";

export function SessionWatch(): ReactNode {
  const control = usePlay((s) => s.control);
  const active = usePlay((s) => s.status === "playing" && s.mode === "session");
  useEffect(() => {
    if (!control || !active) return;
    const check = (): void => { if (document.visibilityState === "visible") void control.refresh().catch(() => undefined); };
    const t = setInterval(check, CHECK_EVERY_MS);
    document.addEventListener("visibilitychange", check);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", check); };
  }, [control, active]);
  return null;
}
