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

/** One decision: a single world command, or "" to wait. */
export interface Decision {
  /** Exactly one command, still to be validated against the allowlist; "" means wait. */
  readonly command: string;
  /** A short travelogue note about the current room, or "". */
  readonly note: string;
  /** Which brain decided ("claude-opus-5-5", "scripted", "scripted (fallback: ...)"). */
  readonly source: string;
  /** Why, in a few words, for the journal. */
  readonly why: string;
}

export interface Brain {
  readonly name: string;
  decide(obs: Observation): Promise<Decision>;
}
