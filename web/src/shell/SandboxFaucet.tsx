// One-click funding for a burner on the sandbox (docs/design-web.md §2.3,
// §3.3): the burner's address goes to the sandbox's own faucet, and its
// answer is shown as it said it, with how long to wait when it said. The
// burner dialog keeps watching the balance meanwhile, and moves on by itself.

import { type ReactNode, useEffect, useState } from "react";
import { gnot } from "@warren/session-signer/core";
import { network } from "../config/networks.ts";
import { type FaucetAnswer, askFaucet } from "../sandbox/faucet.ts";
import { useSandbox } from "../sandbox/store.ts";
import { Button } from "../ui/Button.tsx";

export function SandboxFaucet(props: { address: string; ask?: (address: string) => Promise<FaucetAnswer> }): ReactNode {
  const drip = useSandbox((s) => (s.latest ?? s.boot)?.dripUgnot ?? null);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<FaucetAnswer | null>(null);
  /** seconds left before the faucet takes another request from here */
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => { setWait((w) => w - 1); }, 1000);
    return () => { clearTimeout(t); };
  }, [wait]);

  const ask = props.ask ?? ((a: string) => askFaucet(network.rpcUrl, a));
  const go = (): void => {
    setBusy(true);
    void ask(props.address).then((a) => {
      setAnswer(a);
      setWait(a.retryAfterSec ?? 0);
    }).finally(() => { setBusy(false); });
  };
  const amount = drip !== null ? `${gnot(drip)} sandbox GNOT` : "sandbox GNOT";
  return (
    <div className="fund-faucet">
      <Button variant="gold" disabled={busy || wait > 0 || answer?.ok === true} onClick={go}>
        {busy ? "Asking the faucet…" : answer?.ok === true ? "Sent" : wait > 0 ? `Try again in ${String(wait)} s` : `Get ${amount}`}
      </Button>
      {answer ? (
        <p className={answer.ok ? "field-ok" : "field-bad"} role="status" data-testid="faucet-answer">{answer.message}</p>
      ) : (
        <p className="muted small">The sandbox&apos;s own faucet sends it: one drip per address between two nightly wipes.</p>
      )}
    </div>
  );
}
