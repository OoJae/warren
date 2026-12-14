// What the terminal shows (docs/design-web.md §5.6). Two lanes: world output
// (untrusted) and client lines, which carry a gutter glyph drawn by CSS that
// chain text can never produce.

export type Lane = "world" | "client";
/**
 * "narration" is a room's echo (`» text`, kit.Reply.Echo): the room's voice,
 * drawn with its own mark and rule and never with a speaker's name, so a room
 * cannot make its words read as a player's speech, a solve or the world's.
 */
export type WorldKind = "title" | "prose" | "exits" | "items" | "people" | "say" | "emote" | "solved" | "move" | "room" | "refusal" | "narration";
export type ClientKind = "echo" | "receipt" | "system" | "error" | "hint" | "warn";
export type LineKind = WorldKind | ClientKind;

/** What clicking a token does. Built from RoomJSON and validated values only, never from output text. */
export type Act =
  | { readonly go: string }
  | { readonly examine: string }
  | { readonly take: string }
  | { readonly player: string }
  | { readonly href: string }
  | { readonly route: string }
  | { readonly run: string }
  /** open a play dialog (Join, Renew, the session panel…) */
  | { readonly dialog: "play" | "join" | "grant" | "burner" | "session" };

export interface Token {
  readonly text: string;
  readonly act?: Act;
  /** " [AI]" after a declared AI resident's name: drawn as the AI badge (the text still matches the world's line). */
  readonly ai?: true;
}

export interface Speaker {
  readonly name: string;
  readonly agent: boolean;
}

export interface Line {
  readonly id: number;
  readonly lane: Lane;
  readonly kind: LineKind;
  readonly text: string;
  readonly tokens?: readonly Token[];
  /** say / emote / solved: who (rendered as a name button, with an [AI] badge) */
  readonly who?: Speaker;
  /** echo: pending while the chain answers, then a compact receipt */
  readonly pending?: boolean;
  readonly receipt?: string;
  /** typewriter: reveal this line */
  readonly fresh?: boolean;
  /** arrived from the live log */
  readonly live?: boolean;
  /** a ghost trial's line: simulated, never saved; drawn with the trial label (src/terminal/trial.ts) */
  readonly trial?: true;
}

export type LineInit = Omit<Line, "id">;
