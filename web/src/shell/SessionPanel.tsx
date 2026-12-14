// The session panel (docs/design-web.md §4.8, §5.9): the grant's raw
// values and what is left, Renew, Revoke, wallet mode, Disconnect (with an
// optional revoke), Leave the Warren (typed confirmation, master-signed),
// and for a burner its 24 words and Forget.

import { type ReactNode, useEffect, useRef, useState } from "react";
import { navigate } from "wouter/use-browser-location";
import { gnot } from "@warren/session-signer/core";
import { queryClient } from "../app/queryClient.ts";
import { network } from "../config/networks.ts";
import { chainNowOf, chipState, leftNow, span } from "../session/describe.ts";
import { messageOf } from "../session/start.ts";
import { clearBurner, markBurner } from "../session/burnerHint.ts";
import { usePlay } from "../session/store.ts";
import type { PlayControl, SessionNumbers } from "../session/types.ts";
import { useTerminal } from "../terminal/store.ts";
import { printWorld } from "../terminal/outlet.ts";
import { cleanName } from "../text/sanitize.ts";
import { shortAddr } from "../text/format.ts";
import { Button } from "../ui/Button.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { keys, usePlayer } from "../world/queries.ts";
import { dateOf } from "./GrantTerms.tsx";
import { useNow } from "./useNow.ts";

const system = (text: string): void => { useTerminal.getState().append([{ lane: "client", kind: "system", text }]); };

function Numbers(props: { info: SessionNumbers; now: number }): ReactNode {
  const { info, now } = props;
  const t = chainNowOf(info, now);
  const left = leftNow(info, now);
  return (
    <dl className="facts session-facts">
      <div><dt>Left today</dt><dd data-testid="session-left">{gnot(left)} <span className="muted">of {gnot(info.spendLimit)} GNOT</span></dd></div>
      <div><dt>Refills</dt><dd>{info.refillsAt === null ? <span className="muted">never</span> : left === info.spendLimit ? <span className="muted">full now</span> : info.refillsAt <= t ? "now" : `in ${span(info.refillsAt - t)}`}</dd></div>
      <div><dt>Expires</dt><dd>{info.expiresAt <= t ? <span className="warn-text">expired</span> : `in ${span(info.expiresAt - t)}`} <span className="muted">({dateOf(info.expiresAt)})</span></dd></div>
      <div><dt>Session key</dt><dd><code title={info.address}>{shortAddr(info.address)}</code></dd></div>
    </dl>
  );
}

function Raw(props: { info: SessionNumbers }): ReactNode {
  const { info } = props;
  return (
    <details className="raw">
      <summary>Raw grant (as the chain holds it)</summary>
      <dl className="raw-list">
        <div><dt>AllowPaths</dt><dd><code>{info.allowPaths.join(", ")}</code></dd></div>
        <div><dt>SpendLimit</dt><dd><code>{info.spendLimit.toString()}ugnot</code></dd></div>
        <div><dt>SpendPeriod</dt><dd><code>{info.spendPeriod}</code> <span className="muted">{info.spendPeriod === 86_400 ? "= refills every day" : ""}</span></dd></div>
        <div><dt>SpendUsed</dt><dd><code>{info.spendUsed.toString()}ugnot</code></dd></div>
        <div><dt>ExpiresAt</dt><dd><code>{info.expiresAt}</code></dd></div>
      </dl>
    </details>
  );
}

/** Hold to reveal; never logged, never sent. */
function Words(props: { control: PlayControl }): ReactNode {
  const [words, setWords] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const loading = useRef(false);
  const show = (): void => {
    setShown(true);
    if (words === null && !loading.current && props.control.burnerWords) {
      loading.current = true;
      void props.control.burnerWords().then(setWords, () => { setWords(""); }).finally(() => { loading.current = false; });
    }
  };
  const hide = (): void => { setShown(false); };
  return (
    <div className="words">
      <Button
        variant="wood"
        size="s"
        onPointerDown={show}
        onPointerUp={hide}
        onPointerLeave={hide}
        onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") show(); }}
        onKeyUp={hide}
        onBlur={hide}
      >
        Hold to see my 24 words
      </Button>
      <p className={`words-box ${shown ? "" : "words-hidden"}`} aria-live="off">
        {shown ? (words ?? "…") : "•••• •••• •••• •••• •••• ••••"}
      </p>
      <p className="muted small">Write them down to keep this player: they import into Adena or gnokey (m/44&apos;/118&apos;/0&apos;/0/0).</p>
    </div>
  );
}

export function SessionPanel(): ReactNode {
  const play = usePlay();
  const open = play.dialog === "session";
  const control = play.control;
  const me = usePlayer(play.master).data ?? null;
  const now = useNow(5_000);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [alsoRevoke, setAlsoRevoke] = useState(true);
  const [confirm, setConfirm] = useState("");
  const [forget, setForget] = useState("");
  const st = chipState(play.mode, play.session, now);
  const session = play.session;
  const sessionMode = play.mode === "session";
  const info = session.s === "active" || session.s === "stale" ? session.info : null;
  // live sessions of this world the chain holds but this browser has no key for (another browser, a lost key)
  const [orphans, setOrphans] = useState(0);
  useEffect(() => {
    if (!open || !control?.grantsSessions) return;
    let live = true;
    control.orphans().then((n) => { if (live) setOrphans(n); }, () => undefined);
    return () => { live = false; };
  }, [open, control, session.s]);
  const canRevoke = session.s === "active" || session.s === "stale" || orphans > 0;

  const act = (what: string, fn: () => Promise<void>): void => {
    if (busy) return;
    setBusy(what);
    setError(null);
    fn().catch((e: unknown) => { setError(messageOf(e)); }).finally(() => { setBusy(null); });
  };

  const revoke = (): void => {
    act("revoke", async () => {
      if (!control) return;
      await control.revoke();
      setOrphans(0);
      system("Play sessions revoked on chain. Their key is gone from this browser; renew to play without pop-ups again.");
    });
  };

  const disconnect = (): void => {
    act("disconnect", async () => {
      const revoking = sessionMode && alsoRevoke && session.s !== "none";
      try {
        await control?.disconnect(revoking);
        system(revoking ? "Disconnected, and the play session is revoked." : info && sessionMode ? `Disconnected. The play session stays in this browser: connect again to resume or revoke it. On chain it lapses by itself on ${dateOf(info.expiresAt)}.` : "Disconnected. You're a ghost again.");
      } catch (e) {
        system(`Disconnected. The revoke did not go through (${messageOf(e)}); the session's key stays in this browser, so connect again to revoke it. It lapses by itself${info ? ` on ${dateOf(info.expiresAt)}` : ""}.`);
      }
      usePlay.getState().leave();
    });
  };

  const leave = (): void => {
    act("leave", async () => {
      if (!control || !me) return;
      const lines = await control.leave();
      if (control.wallet === "burner") markBurner("");
      printWorld(lines, { self: me.name, arrive: null });
      system(`${cleanName(me.name)} left the Warren: the name is free, the things you carried are gone, and the deposit came back.`);
      void queryClient.invalidateQueries({ queryKey: keys.player(control.master) });
      void queryClient.invalidateQueries({ queryKey: keys.world() });
      usePlay.getState().openDialog("join");
    });
  };

  const forgetBurner = (): void => {
    act("forget", async () => {
      if (!control?.forgetBurner) return;
      await control.forgetBurner();
      clearBurner();
      usePlay.getState().leave();
      system("The burner key is gone from this browser.");
      navigate("/play");
    });
  };

  const leaveWord = me ? `leave ${me.name}` : "";
  return (
    <Dialog open={open} title="Your session" onClose={play.closeDialog} wide>
      <div className="session-head">
        <span className={`chip-dot dot-${st.tone}`} aria-hidden="true" />
        <p className="session-state" data-testid="session-state">{st.text}</p>
      </div>
      <p className="muted small">
        {me ? <>Playing as <b className="gold">{cleanName(me.name)}</b> · </> : "No player yet · "}
        main account <code title={play.master ?? ""}>{play.master ? shortAddr(play.master) : ""}</code> on {network.label}
      </p>

      {sessionMode && info ? (
        <>
          <Numbers info={info} now={now} />
          <Raw info={info} />
        </>
      ) : null}
      {sessionMode ? (
        <div className="dialog-actions">
          <Button variant="gold" size="s" disabled={busy !== null} onClick={() => { play.openDialog("grant"); }}>
            {session.s === "active" ? "Renew" : "Start a session"}
          </Button>
          {canRevoke ? (
            <Button variant="wood" size="s" disabled={busy !== null} onClick={revoke}>{busy === "revoke" ? "Revoking…" : orphans > 0 ? `Revoke all (${String(orphans + (session.s === "none" ? 0 : 1))})` : "Revoke"}</Button>
          ) : null}
          <Button variant="ghost" size="s" disabled={busy !== null || !control} onClick={() => { control?.useWalletMode(); system(session.s === "active" ? "Wallet mode: Adena will ask you to approve every command. The play session is still live on chain: revoke it from this panel if you are done with it." : "Wallet mode: Adena will ask you to approve every command."); }}>
            Approve every command instead
          </Button>
        </div>
      ) : null}
      {orphans > 0 ? (
        <p className="small warn-text" data-testid="orphans">
          {orphans === 1 ? "One other play session" : `${String(orphans)} other play sessions`} of this world {orphans === 1 ? "is" : "are"} live on chain without a key in this browser (another browser, or a key it lost). Revoke all ends them in one approval.
        </p>
      ) : null}
      {play.mode === "wallet" ? (
        <div className="dialog-actions">
          {canRevoke ? <Button variant="wood" size="s" disabled={busy !== null} onClick={revoke}>{busy === "revoke" ? "Revoking…" : "Revoke the play session"}</Button> : null}
          <Button variant="gold" size="s" disabled={busy !== null || !control} onClick={() => { control?.useSessionMode(); if (usePlay.getState().session.s !== "active") play.openDialog("grant"); }}>
            Try a session
          </Button>
        </div>
      ) : null}
      {play.mode === "burner" && control ? <Words control={control} /> : null}

      <h3 className="dialog-h3">Stop playing here</h3>
      {sessionMode && session.s !== "none" ? (
        <label className="check">
          <input type="checkbox" checked={alsoRevoke} onChange={(e) => { setAlsoRevoke(e.target.checked); }} /> Also revoke the play session (one approval)
        </label>
      ) : null}
      <div className="dialog-actions">
        <Button variant="wood" size="s" disabled={busy !== null} onClick={disconnect}>{busy === "disconnect" ? "Disconnecting…" : "Disconnect"}</Button>
      </div>

      {me && control ? (
        <details className="danger">
          <summary>Leave the Warren</summary>
          <p className="small">
            Leaving frees the name <b>{cleanName(me.name)}</b>, burns everything you carry and refunds the Join deposit.
            {sessionMode ? " The play session is revoked in the same approval." : ""} Your main key signs it. Type <code>{leaveWord}</code> to confirm.
          </p>
          <div className="confirm-row">
            <input className="field-input" aria-label={`Type ${leaveWord} to confirm`} value={confirm} onChange={(e) => { setConfirm(e.target.value); }} autoComplete="off" spellCheck={false} />
            <Button variant="wood" size="s" disabled={confirm.trim() !== leaveWord || busy !== null} onClick={leave}>{busy === "leave" ? "Leaving…" : "Leave"}</Button>
          </div>
        </details>
      ) : null}
      {play.mode === "burner" && control?.forgetBurner ? (
        <details className="danger">
          <summary>Forget this key</summary>
          <p className="small">
            Deletes the burner from this browser. Without its 24 words, the player{me ? ` ${cleanName(me.name)}` : ""} and its things are gone for good.
            {me ? " Leave first to get the Join deposit back." : ""} Type <code>forget</code> to confirm.
          </p>
          <div className="confirm-row">
            <input className="field-input" aria-label="Type forget to confirm" value={forget} onChange={(e) => { setForget(e.target.value); }} autoComplete="off" spellCheck={false} />
            <Button variant="wood" size="s" disabled={forget.trim() !== "forget" || busy !== null} onClick={forgetBurner}>Forget</Button>
          </div>
        </details>
      ) : null}
      {error ? <p className="dialog-error" role="alert">{error}</p> : null}
    </Dialog>
  );
}
