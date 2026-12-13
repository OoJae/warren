// The play session grant (docs/design-web.md §3.7, §5.10): one Adena
// approval for a joined player with no valid session, or to renew one that
// expired, was revoked or ran out. Renewing revokes the old key in the same
// approval.

import { type ReactNode, useState } from "react";
import { network } from "../config/networks.ts";
import { usePlay } from "../session/store.ts";
import { grant, messageOf, walletMode } from "../session/start.ts";
import { GRANT_DEFAULT, type GrantChoice, type SessionView } from "../session/types.ts";
import { Button } from "../ui/Button.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { GrantTerms } from "./GrantTerms.tsx";

function lede(v: SessionView): string {
  if (v.s === "stale") {
    switch (v.why) {
      case "expired": return "Your play session expired. Approve a new one to keep playing without pop-ups.";
      case "revoked": return "Your play session was revoked, or this browser's key no longer matches it. Approve a new one to keep playing.";
      case "wrong-scope": return "The play session found here could reach more than the Warren world, so Warren set it aside. Approve one scoped to the world.";
      case "key-lost": return "This browser lost its play session key. Approve a new one to keep playing.";
    }
  }
  if (v.s === "active" && v.info.left === 0n) return "Today's allowance is used up. Approve a new session (with a bigger allowance if you like) to keep playing now.";
  if (v.s === "active") return "Renew your play session: a fresh key and new limits. The old key is revoked in the same approval.";
  return "You have a player here but no play session in this browser. Approve one to play without pop-ups.";
}

export function GrantDialog(): ReactNode {
  const open = usePlay((s) => s.dialog === "grant");
  const control = usePlay((s) => s.control);
  const session = usePlay((s) => s.session);
  const close = usePlay((s) => s.closeDialog);
  const [choice, setChoice] = useState<GrantChoice>(GRANT_DEFAULT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const approve = (): void => {
    if (!control || busy) return;
    setBusy(true);
    setError(null);
    grant(control, choice).catch((e: unknown) => { setError(messageOf(e)); }).finally(() => { setBusy(false); });
  };

  return (
    <Dialog open={open} title={session.s === "active" ? "Renew your play session" : "Start a play session"} onClose={close} wide>
      <p className="dialog-lede">{lede(session)}</p>
      <GrantTerms choice={choice} onChoice={setChoice} />
      <div className="dialog-actions">
        <Button variant="gold" disabled={!control || busy} onClick={approve}>
          {busy ? "Waiting for Adena…" : "Approve in Adena"}
        </Button>
        <Button variant="ghost" disabled={!control || busy} onClick={() => { if (control) walletMode(control); }}>
          Approve every command instead
        </Button>
      </div>
      <p className="muted small">One approval on {network.label}. The session key never leaves this browser.</p>
      {error ? <p className="dialog-error" role="alert">{error}</p> : null}
    </Dialog>
  );
}
