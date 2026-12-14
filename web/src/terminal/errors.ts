// A failed command in the terminal (docs/design-web.md §4.7): Warren's own
// words in the client lane, then what the person can do about it.
//
// Chain text a room can control never reaches the client lane (whose gutter
// glyphs room text cannot draw): the world's refusals show in the world's
// lane, a room's panic as quoted room text under a fixed client line. And the
// actions a refusal suggests (join, raise the allowance) come from chain
// state, not from words: a room that panics "warren: join first" or "unable
// to lock deposit: session not allowed" offers nothing to click.

import { MAX_DEPOSIT_UGNOT, type WarrenTxError } from "@warren/session-signer/core";
import { network } from "../config/networks.ts";
import { twinHref } from "../config/site.ts";
import { chainNowOf, leftNow } from "../session/describe.ts";
import type { SessionView } from "../session/types.ts";
import { clean } from "../text/sanitize.ts";
import type { LineInit, Token } from "./types.ts";

export interface ErrorContext {
  /** The play session as last read (re-read after session errors). */
  readonly session?: SessionView;
  /** Whether this account has a player (PlayerJSON(master) is not null); null or absent when unknown. */
  readonly joined?: boolean | null;
  /** An unconfirmed command is being looked up by hash (the page will say if it lands). */
  readonly following?: boolean;
  readonly nowMs?: number;
}

/** Room for one more command's fee and its largest deposit, in ugnot. */
const ONE_COMMAND_UGNOT = MAX_DEPOSIT_UGNOT + 100_000n;

const hint = (text: string, tokens?: readonly Token[]): LineInit => (tokens ? { lane: "client", kind: "hint", text, tokens } : { lane: "client", kind: "hint", text });

/** "at 14:05", "tomorrow at 09:00": when spending refills, in this device's time. */
export function refillText(v: SessionView | undefined, nowMs = Date.now()): string | null {
  if (v?.s !== "active" || v.info.refillsAt === null) return null;
  const inS = v.info.refillsAt - chainNowOf(v.info, nowMs);
  if (inS <= 0) return null;
  const at = new Date(nowMs + inS * 1000);
  const time = at.toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit" });
  return at.toDateString() === new Date(nowMs).toDateString() ? `at ${time}` : `tomorrow at ${time}`;
}

/** Whether the session, as the chain last reported it, really cannot pay for one more command. */
export function allowanceShort(v: SessionView | undefined, nowMs = Date.now()): boolean {
  return v?.s === "active" && leftNow(v.info, nowMs) < ONE_COMMAND_UGNOT;
}

/** A failure in plain words, then what the person can do about it. */
export function errorLines(e: WarrenTxError, ctx: ErrorContext = {}): LineInit[] {
  const now = ctx.nowMs ?? Date.now();
  const out: LineInit[] = [];
  if (e.code === "world-refusal") {
    // The world's own refusal (the signer checked the VM's trace): the world's lane.
    out.push({ lane: "world", kind: "refusal", text: clean(e.message, 400) });
  } else if (e.code === "room-panic") {
    const said = e.worldText ?? "";
    const lead = e.hash === null ? "This room's code failed, so nothing happened. It cost you nothing." : "This room's code failed, so nothing happened.";
    out.push({ lane: "client", kind: "error", text: said === "" ? lead : `${lead} It said:` });
    if (said !== "") out.push({ lane: "world", kind: "room", text: clean(said, 280) });
  } else {
    out.push({ lane: "client", kind: "error", text: clean(e.message, 400) });
  }
  switch (e.action) {
    case "join":
      if (ctx.joined === false) out.push(hint("Choose a name to join first.", [{ text: "Choose a name to " }, { text: "join", act: { dialog: "join" } }, { text: " first." }]));
      break;
    case "sign-master": out.push(hint("That needs your main key, not the play session.")); break;
    case "renew": out.push(hint("Renew the play session to go on (one approval).", [{ text: "" }, { text: "Renew the play session", act: { dialog: "grant" } }, { text: " to go on (one approval)." }])); break;
    case "raise": {
      if (!allowanceShort(ctx.session, now)) break;
      const when = refillText(ctx.session, now);
      const lead = when ? `It refills ${when}. ` : "";
      out.push(hint(`${lead}Or raise the allowance now (one approval).`, [{ text: `${lead}Or ` }, { text: "raise the allowance now", act: { dialog: "grant" } }, { text: " (one approval)." }]));
      break;
    }
    case "faucet": {
      if (network.faucetUrl) out.push(hint(`Free testnet GNOT: ${network.faucetUrl}`, [{ text: "Free testnet GNOT: " }, { text: network.faucetUrl, act: { href: network.faucetUrl } }]));
      // the sandbox's own faucet, one click in the burner dialog: once per address between two nightly wipes
      if (network.key === "sandbox") out.push(hint("Ask the sandbox's faucet: one drip per address between two nightly wipes.", [{ text: "Ask the " }, { text: "sandbox's faucet", act: { dialog: "burner" } }, { text: ": one drip per address between two nightly wipes." }]));
      // mainnet has no faucet: the testnet twin, where a throwaway key plays for free
      const twin = twinHref("/");
      if (twin !== null) out.push(hint("You can play free on the testnet instead, without a wallet.", [{ text: "You can " }, { text: "play free on the testnet", act: { href: twin } }, { text: " instead, without a wallet." }]));
      break;
    }
    case "reconnect": out.push(hint("Reconnect your wallet to go on.", [{ text: "" }, { text: "Reconnect your wallet", act: { dialog: "play" } }, { text: " to go on." }])); break;
    case "revoke-old": out.push(hint("Revoke old sessions in Adena (Session Accounts), or Warren's own from the session panel, then try again.", [{ text: "Revoke old sessions in Adena (Session Accounts), or Warren's own from the " }, { text: "session panel", act: { dialog: "session" } }, { text: ", then try again." }])); break;
    default: break;
  }
  if (e.code === "unknown" && e.detail !== "") out.push({ lane: "client", kind: "system", text: `details: ${clean(e.detail, 300)}` });
  if (e.code === "unconfirmed" && e.sentHash !== null && ctx.following === true) out.push({ lane: "client", kind: "system", text: "Warren keeps looking for it and will say here if it lands." });
  if (e.hash !== null) out.push({ lane: "client", kind: "system", text: "It reached a block and failed there, so its gas was paid." });
  return out;
}
