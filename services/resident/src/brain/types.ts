import type { BrainKind, Declaration } from "../config.ts";
import type { Observation } from "../observe.ts";

/** Who the resident is: its player name and its trade. */
export interface Persona {
  /** The player name in the world (lowercase). */
  readonly name: string;
  /** Its name as it introduces itself ("Wick"). */
  readonly display: string;
}

export function personaOf(name: string): Persona {
  return { name, display: name.charAt(0).toUpperCase() + name.slice(1) };
}

/**
 * Why a model gave no decision this turn. The resident then says nothing:
 *
 *   transient    the API could not answer now (rate limit, overload, network): the
 *                same situation is offered again later, after a pause;
 *   content      the model answered, but not with something the resident may use
 *                (a refusal, a cut-off or off-schema answer, or one written by
 *                another model than the declared one): the situation is let go;
 *   bad-request  the API refused the request itself: let go; five in a row stop the run;
 *   fatal        the key or the model is not usable (no credentials, authentication,
 *                permission, no such model, or the API answers as another model
 *                than the declared one): the run stops.
 */
export type FailureKind = "transient" | "content" | "bad-request" | "fatal";

export interface Failure {
  readonly kind: FailureKind;
  readonly reason: string;
}

/** One decision: a single world command, or "" to wait. */
export interface Decision {
  /** Exactly one command, still to be validated against the allowlist; "" means wait. */
  readonly command: string;
  /** A short travelogue note about the current room, or "". */
  readonly note: string;
  /** Which brain decided ("claude-opus-5-5", "scripted"). */
  readonly source: string;
  /** Why, in a few words, for the journal. */
  readonly why: string;
  /** Set when the brain could not decide: the command is then "". */
  readonly failure?: Failure;
}

export interface Brain {
  readonly name: string;
  readonly kind: BrainKind;
  /** The kind and model the resident's on-chain declaration must name for this brain to speak. */
  readonly declaration: Declaration;
  decide(obs: Observation, signal?: AbortSignal): Promise<Decision>;
  /**
   * Once, before the first decision: whether the brain can be used at all
   * (null if it can). A fatal failure stops the run before it starts.
   */
  check?(signal?: AbortSignal): Promise<Failure | null>;
}
