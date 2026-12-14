// Starting to play (docs/design-web.md §1.3): connect a wallet, then open
// whatever it still needs (Join, a session grant, funding), or play at once
// when it needs nothing. The chain libraries arrive here, with import().

import { FRAMED_MESSAGE, framed } from "../app/framed.ts";
import { WarrenTxError, gnot } from "@warren/session-signer/core";
import { navigate } from "wouter/use-browser-location";
import { queryClient } from "../app/queryClient.ts";
import { network } from "../config/networks.ts";
import { useTerminal } from "../terminal/store.ts";
import type { LineInit } from "../terminal/types.ts";
import { printWorld } from "../terminal/outlet.ts";
import { cleanName } from "../text/sanitize.ts";
import { reads } from "../world/client.ts";
import { roomRoute } from "../world/links.ts";
import { keys } from "../world/queries.ts";
import { retrying } from "../ui/chunks.ts";
import type { Player } from "../world/types.ts";
import { type PlayDialogId, usePlay } from "./store.ts";
import { clearBurner, markBurner } from "./burnerHint.ts";
import type { GrantChoice, PlayControl, PlayHooks } from "./types.ts";

type Engine = typeof import("../play/engine.ts");
let engineP: Promise<Engine> | null = null;

/** The play engine chunk (signer, vault, Adena adapter). */
/** Signing never starts inside another page's frame (WS-9). */
function topLevelOnly(): void {
  if (framed) throw new Error(FRAMED_MESSAGE);
}

export function engine(): Promise<Engine> {
  // retried (ui/chunks.ts); a failure is not kept, so the next command asks again
  engineP ??= retrying(() => import("../play/engine.ts")).catch((e: unknown) => {
    engineP = null;
    throw e;
  });
  return engineP;
}

const say = (lines: readonly LineInit[]): void => { useTerminal.getState().append(lines); };
const system = (text: string): void => { say([{ lane: "client", kind: "system", text }]); };

/** A failure in words a person can act on. */
export function messageOf(e: unknown): string {
  if (e instanceof WarrenTxError) return e.message;
  if (e instanceof Error && e.name === "VaultError") return "This browser could not open its key store (private mode, or storage is full).";
  return "Something went wrong talking to the wallet or the chain. Try again.";
}

function hooks(): PlayHooks {
  return {
    onSession: (v) => { usePlay.getState().setSession(v); },
    onWalletChange: (kind, value) => {
      const s = usePlay.getState();
      if (kind === "account" && value !== "" && value !== s.master) {
        // Another account: drop the in-memory signer; the vault keeps this account's session for later.
        s.leave();
        system("Adena switched to another account, so you stopped playing here. Press Play to continue as that account.");
        return;
      }
      if (kind === "network" && value !== "" && value !== network.chainId) {
        // Each DoContract names Warren's chain and endpoint (networkInfo), and Adena approves it there without
        // changing its own selected network (Adena v1.24.0 source, approve-transaction-main; not run in the extension).
        system(`Adena moved to ${cleanName(value)}. Warren stays on ${network.label}: your play session keeps working, and what you approve in Adena for Warren still goes to ${network.label}.`);
      }
      void s.control?.refresh().catch(() => undefined);
    },
  };
}

/** Where a connected control goes next: a dialog, or (null) play now. */
async function nextStep(control: PlayControl): Promise<{ next: PlayDialogId | null; me: Player | null }> {
  const me = await reads.player(control.master).catch(() => null);
  if (!me) {
    if (control.wallet === "burner") {
      const { BURNER_READY_UGNOT } = await engine();
      const bal = (await control.balance().catch(() => null)) ?? 0n;
      return { next: bal >= BURNER_READY_UGNOT ? "join" : "burner", me };
    }
    return { next: "join", me };
  }
  if (control.port.mode === "session" && control.port.session === null) return { next: "grant", me };
  return { next: null, me };
}

function welcome(control: PlayControl, me: Player): void {
  const how = control.port.mode === "session" ? "Your play session is active: no pop-ups." : control.port.mode === "burner" ? "Your burner key signs every command." : "Adena will ask you to approve each command.";
  system(`Welcome back, ${cleanName(me.name)}. ${how}`);
  queryClient.setQueryData(keys.player(control.master), me);
  navigate(roomRoute(me.slug));
}

async function settle(control: PlayControl, notice: string | null): Promise<void> {
  const { next, me } = await nextStep(control);
  if (control.wallet === "burner") markBurner(me?.name ?? "");
  const building = usePlay.getState().purpose === "build";
  usePlay.getState().connected({ wallet: control.wallet, adapter: control.adapter, port: control.port, control }, next);
  if (notice) system(notice);
  if (building) {
    // The Workshop needs the main key only: no Join or session grant now (Play offers them later), and no move.
    if (next === "join" || next === "grant") usePlay.getState().closeDialog();
    return;
  }
  if (me && next === null) welcome(control, me);
  else if (me && next === "grant") navigate(roomRoute(me.slug));
}

/** Play with Adena: connect (one pop-up unless already connected), then Join or a grant, or play. */
export async function startAdena(): Promise<void> {
  const play = usePlay.getState();
  play.connecting();
  try {
    topLevelOnly();
    const e = await engine();
    const { control, notice } = await e.connectAdena(network, hooks());
    await settle(control, notice);
  } catch (err) {
    usePlay.getState().failed(messageOf(err));
  }
}

/** Play with this browser's burner; false when it has none yet (the dialog asks first). */
export async function resumeBurner(): Promise<boolean> {
  topLevelOnly();
  const e = await engine();
  const b = await e.loadBurner(network);
  if (!b) {
    clearBurner();
    return false;
  }
  usePlay.getState().connecting();
  try {
    await settle(e.burnerControl(network, b, hooks()), null);
  } catch (err) {
    usePlay.getState().failed(messageOf(err));
  }
  return true;
}

/** Make a burner (after the person agreed to the terms) and move to its funding step. */
export async function createBurner(): Promise<PlayControl> {
  topLevelOnly();
  const e = await engine();
  const b = await e.createBurner(network);
  markBurner("");
  const control = e.burnerControl(network, b, hooks());
  usePlay.getState().connected({ wallet: "burner", adapter: control.adapter, port: control.port, control }, "burner");
  return control;
}

/** After funding: Join, or play when this key already has a player. */
export async function burnerFunded(control: PlayControl): Promise<void> {
  await settle(control, null);
}

/** Join (with a session grant when the wallet grants sessions). */
export async function join(control: PlayControl, name: string, grant: GrantChoice | null): Promise<void> {
  const r = await control.join(name, grant);
  if (control.wallet === "burner") markBurner(name);
  // joined without a session (chosen, or Adena could not make one): one approval per command
  if (!r.granted && control.grantsSessions && control.port.mode === "session") control.useWalletMode();
  const spawn = (await reads.world().catch(() => null))?.spawn ?? "";
  const room = spawn !== "" ? await reads.room(spawn).catch(() => null) : null;
  usePlay.getState().playing(control.adapter, control.port, control);
  void queryClient.invalidateQueries({ queryKey: keys.player(control.master) });
  void queryClient.invalidateQueries({ queryKey: keys.world() });
  if (room) {
    queryClient.setQueryData(keys.room(room.slug), room);
    navigate(roomRoute(room.slug));
  }
  if (r.twoApprovals) system(r.granted ? "Adena took two approvals: one to join, one for the play session." : "Adena can't make play sessions here, so it will ask you to approve each command (wallet mode).");
  if (r.lines.length > 0) printWorld(r.lines, { self: name, arrive: room?.slug ?? null });
  const how = control.port.mode === "session" ? "Every command you type is now a transaction, signed by your play session: no pop-ups."
    : control.port.mode === "burner" ? "Every command you type is now a transaction, signed by your burner key."
      : "Every command you type is now a transaction; Adena asks you to approve each one.";
  say([{ lane: "client", kind: "hint", text: `${how} Try look, 'hello, or a direction.` }]);
}

/** Grant (or renew) the play session. */
export async function grant(control: PlayControl, choice: GrantChoice): Promise<void> {
  await control.grant(choice);
  const s = usePlay.getState();
  if (s.status !== "playing") {
    s.playing(control.adapter, control.port, control);
    const me = await reads.player(control.master).catch(() => null);
    if (me) navigate(roomRoute(me.slug));
  } else {
    s.closeDialog();
  }
  system(`Play session ready: up to ${gnot(choice.spendLimitUgnot)} GNOT a day for ${String(choice.days)} ${choice.days === 1 ? "day" : "days"}. No pop-ups from here.`);
}

/** Play without a session: Adena asks for every command (§4.9). */
export function walletMode(control: PlayControl): void {
  control.useWalletMode();
  const s = usePlay.getState();
  if (s.status !== "playing") s.playing(control.adapter, control.port, control);
  else s.closeDialog();
  system("Wallet mode: Adena will ask you to approve every command. Open the session chip to try a session again.");
}
