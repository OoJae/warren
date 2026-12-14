// Join (docs/design-web.md §1.3, §5.10): a name with live checks (pattern,
// reserved, taken), the simulated cost, and for Adena the session it grants
// in the same approval. A world refusal shows here, before any pop-up.

import { type ReactNode, useEffect, useState } from "react";
import { WarrenTxError, gnot } from "@warren/session-signer/core";
import { network } from "../config/networks.ts";
import { usePlay } from "../session/store.ts";
import { join, messageOf } from "../session/start.ts";
import { type CostPreview, GRANT_DEFAULT, type GrantChoice } from "../session/types.ts";
import { bytes } from "../text/format.ts";
import { Button } from "../ui/Button.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { reads } from "../world/client.ts";
import { nameProblem } from "../world/validate.ts";
import { GrantTerms } from "./GrantTerms.tsx";
import { TwinNote } from "./Twin.tsx";

type Check =
  | { readonly s: "idle" }
  | { readonly s: "bad"; readonly why: string }
  | { readonly s: "checking" }
  | { readonly s: "ok"; readonly cost: CostPreview }
  | { readonly s: "refused"; readonly why: string };

/**
 * What joining costs, as one statement: this Join's gas and deposit, then a
 * whole quest as measured. Most of the deposit comes back on Leave: the
 * world's gas goldens store 2,524 B for a Join and 296 B for a Join then a
 * Leave, so Leave frees 2,228 B of the 2,524 (gno/p/nym-warren001/worldgas/
 * v1/filetests, z_gas_join and z_gas_leave; gno test, not a live chain). The
 * quest is the Star Chart played on Onyx on 14 December 2026: its first 18
 * transactions, Join included (README, "A tour with receipts").
 */
export function costText(c: CostPreview): string {
  const est = c.estimate ? "about " : "";
  return `Joining costs ${est}${gnot(c.feeUgnot)} GNOT in gas and locks ${est}${gnot(c.depositUgnot)} GNOT of deposit for the ${bytes(c.bytes)} it stores, most of it returned if you leave; on the Onyx testnet the whole Star Chart quest, Join included, took 0.26 GNOT in fees and locked 1.15 GNOT of deposit.${c.estimate ? " (An estimate: this account has not signed anything yet.)" : ""}`;
}

/**
 * What the dialog says instead when the account holds too little GNOT to
 * join (CostPreview.short): what it holds, and what a Join needs on it.
 */
export function shortText(c: CostPreview): string | null {
  const s = c.short;
  if (s === undefined) return null;
  return `This account holds ${gnot(s.holdsUgnot)} GNOT, and joining needs about ${gnot(s.needsUgnot)} GNOT on it: about ${gnot(c.depositUgnot)} GNOT of deposit for what a Join stores, most of it returned if you leave, and up to ${gnot(s.probeUgnot)} GNOT of gas while the Join is checked (it burns about ${gnot(c.feeUgnot)}).`;
}

export function JoinDialog(): ReactNode {
  const open = usePlay((s) => s.dialog === "join");
  const control = usePlay((s) => s.control);
  const close = usePlay((s) => s.closeDialog);
  const [name, setName] = useState("");
  const [remote, setRemote] = useState<{ readonly key: string; readonly check: Check } | null>(null);
  const [choice, setChoice] = useState<GrantChoice>(GRANT_DEFAULT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // the Join failed for want of GNOT (mainnet then offers the testnet twin)
  const [broke, setBroke] = useState(false);
  const sessions = control?.grantsSessions ?? false;
  const n = name.trim().toLowerCase();
  const why = n === "" ? "" : nameProblem(n);
  // what the remote check is for: the name, and the grant it is priced with
  const key = `${n}|${sessions ? `${choice.spendLimitUgnot.toString()}/${String(choice.days)}` : "-"}`;

  // The pattern is checked at once (below); taken (PlayerJSON) and the simulated cost after a pause.
  useEffect(() => {
    if (!open || !control || n === "" || why !== "") return;
    let live = true;
    const t = setTimeout(() => {
      const settle = (c: Check): void => { if (live) setRemote({ key, check: c }); };
      reads.player(n).then(async (taken) => {
        if (taken) { settle({ s: "refused", why: `“${n}” is taken. Try another name.` }); return; }
        settle({ s: "ok", cost: await control.previewJoin(n, sessions ? choice : null) });
      }).catch((e: unknown) => { settle({ s: "refused", why: messageOf(e) }); });
    }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [open, control, n, why, key, sessions, choice]);

  const check: Check = n === "" ? { s: "idle" }
    : why !== "" ? { s: "bad", why: `A name needs ${why}.` }
      : remote?.key === key ? remote.check : { s: "checking" };
  const short = check.s === "ok" ? shortText(check.cost) : null;
  // the name is free and the account can pay for it
  const ready = check.s === "ok" && short === null;

  const submit = (useSession: boolean): void => {
    if (!control || !ready || busy) return;
    setBusy(true);
    setError(null);
    setBroke(false);
    join(control, name.trim().toLowerCase(), useSession && sessions ? choice : null)
      .catch((e: unknown) => { setError(messageOf(e)); setBroke(e instanceof WarrenTxError && e.action === "faucet"); })
      .finally(() => { setBusy(false); });
  };

  const status = check.s === "bad" || check.s === "refused" ? <p className="field-msg field-bad" role="alert">{check.why}</p>
    : check.s === "checking" ? <p className="field-msg muted">Checking with the world…</p>
      : check.s === "ok" ? (
        short !== null ? <p className="field-msg field-bad">Free to take, but not with this balance. {short}</p>
          : <p className="field-msg field-ok">✓ Free to take. {costText(check.cost)}</p>
      )
        : <p className="field-msg muted">3 to 16 of a–z, 0–9, _ and -, starting with a letter.</p>;

  return (
    <Dialog open={open} title="Join the Warren" onClose={close} wide>
      <p className="dialog-lede">
        Choose the name the world will know you by on {network.label}. It is yours until you leave.
      </p>
      <form className="join-form" onSubmit={(e) => { e.preventDefault(); submit(true); }}>
        <label className="field">
          <span className="field-label">Name</span>
          <input
            className="field-input"
            value={name}
            onChange={(e) => { setName(e.target.value); }}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={16}
            aria-describedby="join-status"
            // eslint-disable-next-line jsx-a11y/no-autofocus -- the dialog's one field
            autoFocus
          />
        </label>
        <div id="join-status" aria-live="polite">{status}</div>
        {sessions ? (
          <>
            <h3 className="dialog-h3">Approve once, then play without pop-ups</h3>
            <GrantTerms choice={choice} onChoice={setChoice} />
          </>
        ) : (
          <p className="grant-text">Your burner key signs the Join and every command after it, silently. {network.key === "sandbox" ? "Sandbox" : "Testnet"} GNOT only.</p>
        )}
        <div className="dialog-actions">
          <Button variant="gold" type="submit" disabled={!ready || busy}>
            {busy ? "Waiting for approval…" : sessions ? "Join and start a play session" : "Join"}
          </Button>
          {sessions ? (
            <Button variant="ghost" disabled={!ready || busy} onClick={() => { submit(false); }} title="Join only; Adena will ask you to approve every command">
              Join; approve every command
            </Button>
          ) : null}
        </div>
        {sessions ? <p className="muted small">One approval in Adena joins you and grants the session together.</p> : null}
      </form>
      {error ? <p className="dialog-error" role="alert">{error}</p> : null}
      {/* an estimate: the chain could not simulate for this account (it has never signed, or holds no GNOT or too little) */}
      {broke || (check.s === "ok" && check.cost.estimate) ? <TwinNote /> : null}
    </Dialog>
  );
}
