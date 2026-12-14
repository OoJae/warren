// Play on testnet without a wallet (docs/design-web.md §2.3): a throwaway
// key made in this browser after the person agrees to what it is, then a
// guided faucet step while the page watches the balance. On the sandbox the
// faucet is one button (SandboxFaucet), and the key is the chain's: after a
// nightly wipe the chain id is new, and so is the key.

import { type ReactNode, useEffect, useState } from "react";
import { gnot } from "@warren/session-signer/core";
import { network } from "../config/networks.ts";
import { usePlay } from "../session/store.ts";
import { burnerFunded, createBurner, messageOf, resumeBurner } from "../session/start.ts";
import { Button } from "../ui/Button.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { SANDBOX_BUILD } from "../sandbox/booted.ts";
import { SandboxFaucet } from "./SandboxFaucet.tsx";

/** §2.3, verbatim; on the sandbox, one more sentence: the nightly wipe. */
export const BURNER_TERMS = `We'll make a throwaway key in this browser. It works only on ${network.key === "local" ? "this local test chain" : `the ${network.label}`}, whose GNOT are free and worthless. It is as safe as this browser tab: anything that can run code on this page could use it. Clearing this site's data deletes it, and your player with it (you can save its 24 words first). Never send real funds to it.${network.key === "sandbox" ? " The sandbox is wiped every night, your player with it; after a wipe this page makes you a new key for the new chain." : ""}`;

const READY = 1_000_000n;

function Funding(props: { address: string; balance: bigint | null }): ReactNode {
  const [copied, setCopied] = useState(false);
  return (
    <div className="fund">
      <p className="dialog-lede">Your key is ready. It needs a little {network.key === "sandbox" ? "sandbox" : "testnet"} GNOT to pay for its commands.</p>
      <div className="fund-addr">
        <code className="addr-full" data-testid="burner-address">{props.address}</code>
        <Button variant="wood" size="s" onClick={() => { void navigator.clipboard.writeText(props.address).then(() => { setCopied(true); }); }}>
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      {SANDBOX_BUILD ? <SandboxFaucet address={props.address} /> : network.faucetUrl ? (
        <ol className="steps">
          <li><a className="btn btn-gold btn-m" href={network.faucetUrl} target="_blank" rel="noopener noreferrer">Get free testnet GNOT ↗</a></li>
          <li>Choose the <b>{network.label}</b> faucet and paste your address.</li>
          <li>Solve the captcha and ask for 100 GNOT.</li>
          <li>Come back: this page moves on by itself.</li>
        </ol>
      ) : (
        <p className="muted">This is a local chain with no faucet: send the address some GNOT from a dev key (gnodev&apos;s test1 has plenty).</p>
      )}
      <p className="fund-watch" role="status" aria-live="polite">
        <span className="spinner" aria-hidden="true" /> Watching for funds… {props.balance !== null ? `${gnot(props.balance)} GNOT so far` : "nothing yet"}
      </p>
    </div>
  );
}

export function BurnerDialog(): ReactNode {
  const open = usePlay((s) => s.dialog === "burner");
  const control = usePlay((s) => (s.wallet === "burner" ? s.control : null));
  const close = usePlay((s) => s.closeDialog);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  /**
   * Whether this browser holds a burner (checked when the dialog opens).
   * "unreadable": the check failed. That never offers a new key: a key the
   * vault could not read this time may still be there (WS-10).
   */
  const [held, setHeld] = useState<"unknown" | "none" | "unreadable">("unknown");
  const [attempt, setAttempt] = useState(0);
  const [balance, setBalance] = useState<bigint | null>(null);
  const [error, setError] = useState<string | null>(null);
  const phase = control ? "fund" : held === "none" ? "terms" : held === "unreadable" ? "stuck" : "checking";

  // On open: a burner this browser already holds goes straight on.
  useEffect(() => {
    if (!open || control || held !== "unknown") return;
    let live = true;
    resumeBurner().then(
      (had) => { if (live && !had) setHeld("none"); },
      (e: unknown) => { if (live) { setError(messageOf(e)); setHeld("unreadable"); } },
    );
    return () => { live = false; };
  }, [open, control, held, attempt]);

  // Funding: poll the balance every 3 s and move on at 1 GNOT.
  useEffect(() => {
    if (!open || phase !== "fund" || !control) return;
    let live = true;
    const tick = async (): Promise<void> => {
      const b = await control.balance().catch(() => null);
      if (!live) return;
      setBalance(b);
      if (b !== null && b >= READY) {
        live = false;
        await burnerFunded(control).catch((e: unknown) => { setError(messageOf(e)); });
      }
    };
    void tick();
    const t = setInterval(() => { void tick(); }, 3000);
    return () => { live = false; clearInterval(t); };
  }, [open, phase, control]);

  const make = (): void => {
    setBusy(true);
    setError(null);
    createBurner().catch((e: unknown) => { setError(messageOf(e)); }).finally(() => { setBusy(false); });
  };

  return (
    <Dialog open={open} title="Play without a wallet" onClose={close} wide>
      {phase === "checking" ? <p className="muted">Looking for a key in this browser…</p> : null}
      {phase === "terms" ? (
        <>
          <p className="terms">{BURNER_TERMS}</p>
          <label className="check terms-check">
            <input type="checkbox" checked={agreed} onChange={(e) => { setAgreed(e.target.checked); }} /> I understand
          </label>
          <div className="dialog-actions">
            <Button variant="gold" disabled={!agreed || busy} onClick={make}>{busy ? "Making your key…" : "Make my key"}</Button>
            <Button variant="ghost" onClick={close}>Not now</Button>
          </div>
        </>
      ) : null}
      {phase === "stuck" ? (
        <>
          <p className="dialog-lede">Warren could not open the key this browser keeps for you.</p>
          <p className="muted small">It has not made a new one: that would hide the old key and the player on it. Try again, or close this and reload the page.</p>
          <div className="dialog-actions">
            <Button variant="gold" onClick={() => { setError(null); setHeld("unknown"); setAttempt((n) => n + 1); }}>Try again</Button>
            <Button variant="ghost" onClick={close}>Not now</Button>
          </div>
        </>
      ) : null}
      {phase === "fund" && control ? <Funding address={control.master} balance={balance} /> : null}
      {error ? <p className="dialog-error" role="alert">{error}</p> : null}
    </Dialog>
  );
}
