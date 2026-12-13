// The command pipeline for a player (docs/design-web.md §3.8): route,
// simulate (refusals cost nothing and nothing is broadcast), size gas,
// confirm a large deposit, sign and send, then hand the output back.
// Queueing and display are the caller's (terminal controller).

import {
  DEPOSIT_CONFIRM_UGNOT, type Simulation, type TxOutcome, WarrenTxError, callMessage, probeGas,
} from "@warren/session-signer/core";
import type { CommandSigner, PlayPort } from "../wallet/types.ts";
import { type Cmd, needsMaster, parse } from "./grammar.ts";

export interface CommandResult {
  readonly command: string;
  /** world output, untrusted, split on line breaks */
  readonly lines: readonly string[];
  /** null when refused at simulation */
  readonly outcome: TxOutcome | null;
  readonly refusal: WarrenTxError | null;
  /** which signer answered */
  readonly route: "session" | "master";
  readonly ms: number;
  /** set when the command was not sent because the player declined a deposit */
  readonly declined?: boolean;
}

export interface PipelineDeps {
  readonly port: PlayPort;
  readonly worldPath: string;
  /** Ask before a deposit over the threshold: true to go on. */
  confirmDeposit(ugnot: bigint, bytes: number): Promise<boolean>;
  readonly now?: () => number;
}

export interface Route {
  readonly kind: "session" | "master";
  /** null: a session-mode player whose session lapsed (renew first; never one approval per command by surprise) */
  readonly signer: CommandSigner | null;
  /** shown when a command goes to the wallet although a session exists */
  readonly why: string | null;
}

/** Why give and drop go to the main key (design-core §9.2: the world refuses them from a session). */
export const MASTER_ONLY_WHY = "give and drop need your main key: a session key could give away what you hold.";

/** `join <name>` (an account with no player yet): the world's Join, not Do. */
export function joinName(cmd: Cmd): string | null {
  return cmd.verb === "join" && cmd.args.length === 1 ? (cmd.args.at(0) ?? null) : null;
}

/**
 * §3.8 step 2: give and drop need the master key; everything else goes to
 * the session, or to the master when it plays without one (burner, wallet
 * mode, mock). A session player whose session lapsed gets no signer.
 */
export function route(cmd: Cmd, port: PlayPort): Route {
  if (joinName(cmd) !== null) return { kind: "master", signer: port.wallet, why: null };
  if (needsMaster(cmd)) {
    return { kind: "master", signer: port.wallet, why: port.mode === "session" ? MASTER_ONLY_WHY : null };
  }
  if (port.session) return { kind: "session", signer: port.session, why: null };
  if (port.mode === "session") return { kind: "session", signer: null, why: null };
  return { kind: "master", signer: port.wallet, why: null };
}

/** The local refusal for a command typed while the play session is not active. */
export function lapsedSession(): WarrenTxError {
  return new WarrenTxError({
    code: "session-missing", action: "renew",
    message: "Your play session isn't active, so nothing was sent. Renew it to keep playing (one approval).",
  });
}

/** A committed Do's world output, split on line breaks. */
export function linesOf(outcome: TxOutcome): string[] {
  return outcome.returns.flatMap((r) => r.split("\n"));
}

function bytesOf(sim: Simulation): number {
  let n = 0;
  for (const e of sim.events) if (e.kind === "deposit" && e.bytes > 0) n += e.bytes;
  return n;
}

/** Run one Do command through the chain. Never throws for chain refusals: they come back as `refusal`. */
export async function runCommand(command: string, deps: PipelineDeps): Promise<CommandResult> {
  const now = deps.now ?? (() => performance.now());
  const t0 = now();
  const cmd = parse(command);
  const r = route(cmd, deps.port);
  const name = joinName(cmd);
  const msg = name !== null
    ? callMessage(deps.port.master, deps.worldPath, "Join", [name])
    : callMessage(deps.port.master, deps.worldPath, "Do", [command]);
  const done = (x: Omit<CommandResult, "command" | "route" | "ms">): CommandResult => ({ command, route: r.kind, ms: now() - t0, ...x });

  const signer = r.signer;
  if (signer === null) return done({ lines: [], outcome: null, refusal: lapsedSession() });

  let sim: Simulation;
  try {
    sim = await signer.simulate(msg, probeGas(deps.port.allowanceLeft()));
  } catch (e) {
    if (e instanceof WarrenTxError) return done({ lines: [], outcome: null, refusal: e });
    throw e;
  }
  if (sim.depositUgnot > DEPOSIT_CONFIRM_UGNOT) {
    const go = await deps.confirmDeposit(sim.depositUgnot, bytesOf(sim));
    if (!go) return done({ lines: [], outcome: null, refusal: null, declined: true });
  }
  try {
    const outcome = await signer.send(msg, sim, "");
    return done({ lines: linesOf(outcome), outcome, refusal: null });
  } catch (e) {
    if (e instanceof WarrenTxError) return done({ lines: [], outcome: null, refusal: e });
    throw e;
  }
}
