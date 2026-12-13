// Who is playing, and through what (docs/design-web.md §3.7, §3.11). No
// secrets live here: the control's signers keep keys in their closures and
// the vault keeps them encrypted.

import { create } from "zustand";
import type { PlayMode, PlayPort, WalletAdapter, WalletKind } from "../wallet/types.ts";
import type { PlayControl, SessionView } from "./types.ts";

/**
 * ghost: no wallet. connecting: a wallet is being asked. connected: a wallet
 * is connected but cannot play yet (no player, no session, no funds).
 * playing: commands go to the chain.
 */
export type PlayStatus = "ghost" | "connecting" | "connected" | "playing";

/** The dialog on top, if any. */
export type PlayDialogId = "play" | "join" | "grant" | "burner" | "session";

/** Why a wallet is being connected: to play, or (the Workshop) only to sign a deploy and a Dig. */
export type Purpose = "play" | "build";

export interface PlayState {
  readonly status: PlayStatus;
  readonly wallet: WalletKind | null;
  readonly adapter: WalletAdapter | null;
  readonly port: PlayPort | null;
  /** the engine's control (Adena, burner); null for the mock */
  readonly control: PlayControl | null;
  /** the master address while connected */
  readonly master: string | null;
  readonly mode: PlayMode | null;
  readonly session: SessionView;
  readonly dialog: PlayDialogId | null;
  /** while connected: the step still needed before playing (reopened by "play") */
  readonly pending: PlayDialogId | null;
  readonly error: string | null;
  readonly purpose: Purpose;
  readonly openDialog: (d?: PlayDialogId) => void;
  /** Connect a wallet for the Workshop: no Join, no session, and the page stays where it is. */
  readonly startBuilding: () => void;
  readonly closeDialog: () => void;
  readonly connecting: () => void;
  /** a wallet is connected; `next` is the dialog it needs before it can play */
  readonly connected: (c: { wallet: WalletKind; adapter: WalletAdapter; port: PlayPort; control: PlayControl | null }, next: PlayDialogId | null) => void;
  readonly playing: (adapter: WalletAdapter, port: PlayPort, control?: PlayControl | null) => void;
  readonly setSession: (v: SessionView) => void;
  readonly failed: (message: string) => void;
  readonly leave: () => void;
}

const NONE: SessionView = { s: "none" };

export const usePlay = create<PlayState>()((set, get) => ({
  status: "ghost",
  wallet: null,
  adapter: null,
  port: null,
  control: null,
  master: null,
  mode: null,
  session: NONE,
  dialog: null,
  pending: null,
  error: null,
  purpose: "play",
  openDialog: (d = "play") => { set({ dialog: d, error: null, ...(d === "play" ? { purpose: "play" as const } : {}) }); },
  startBuilding: () => { set({ dialog: "play", error: null, purpose: "build" }); },
  closeDialog: () => {
    // closing the connecting step's dialog leaves the wallet connected; "play" again reopens it
    set({ dialog: null, error: null });
  },
  connecting: () => { set({ status: "connecting", error: null }); },
  connected: (c, next) => {
    set({
      status: next === null ? "playing" : "connected", wallet: c.wallet, adapter: c.adapter, port: c.port,
      control: c.control, master: c.port.master, mode: c.port.mode, dialog: next, pending: next, error: null,
    });
  },
  playing: (adapter, port, control = null) => {
    set({ status: "playing", wallet: adapter.kind, adapter, port, control: control ?? get().control, master: port.master, mode: port.mode, dialog: null, pending: null, error: null });
  },
  setSession: (v) => {
    const port = get().port;
    set({ session: v, mode: port?.mode ?? null });
  },
  failed: (message) => {
    const s = get();
    // a failure while connecting drops back to a ghost; a later one (a declined grant) keeps the wallet
    if (s.status === "connecting") set({ status: "ghost", wallet: null, adapter: null, port: null, control: null, master: null, mode: null, session: NONE, pending: null, error: message });
    else set({ error: message });
  },
  leave: () => {
    set({ status: "ghost", wallet: null, adapter: null, port: null, control: null, master: null, mode: null, session: NONE, dialog: null, pending: null, error: null });
  },
}));
