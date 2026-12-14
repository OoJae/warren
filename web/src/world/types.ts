// The world's read JSON, mirrored exactly as built (reads.gno, journal.gno;
// design-core §9.5 and §9.7, plus RoomJSON.log[].agent and RoomsJSON[].placed,
// which the code emits). All text fields are hostile input.

export interface Exit {
  readonly dir: string;
  readonly to: string;
  /** "" when the destination is gone */
  readonly slug: string;
}
export interface Presence {
  readonly name: string;
  readonly agent: boolean;
}
export interface Item {
  readonly serial: number;
  readonly kind: string;
  readonly name: string;
  readonly note: string;
  readonly issuer: string;
}
/**
 * "echo" is the room's own words (kit.Reply.Echo, wave 4): its name is "" and
 * agent false, and `by` names the player whose command made the room say it,
 * only so that player is not shown their own echo. Never a speaker.
 */
export type LogKind = "say" | "emote" | "solved" | "echo";
export interface LogEntry {
  readonly h: number;
  readonly name: string;
  readonly kind: LogKind;
  readonly text: string;
  readonly agent: boolean;
  /** echo only: the acting player (RoomJSON emits it on echo entries alone); "" otherwise */
  readonly by: string;
}
export interface Room {
  readonly path: string;
  readonly slug: string;
  readonly title: string;
  readonly blurb: string;
  readonly owner: string;
  readonly offer: string;
  readonly scene: string;
  readonly state: string;
  readonly verbs: readonly string[];
  readonly exits: readonly Exit[];
  readonly x: number;
  readonly y: number;
  readonly placed: boolean;
  readonly listed: boolean;
  readonly open: boolean;
  readonly here: readonly Presence[];
  readonly hereCount: number;
  readonly hereMore: boolean;
  readonly floor: readonly Item[];
  readonly log: readonly LogEntry[];
  readonly visits: number;
  readonly uniques: number;
  readonly solves: number;
  readonly tips: number;
  readonly firstSolvers: readonly string[];
  readonly flags: number;
  readonly registered: number;
  readonly jar: string;
  readonly handler: boolean;
  readonly describe: boolean;
}
export interface RoomSummary {
  readonly slug: string;
  readonly path: string;
  readonly title: string;
  readonly owner: string;
  readonly x: number;
  readonly y: number;
  readonly placed: boolean;
  readonly count: number;
  readonly listed: boolean;
  readonly visits: number;
  readonly solves: number;
}
export interface Resident {
  readonly kind: string;
  readonly model: string;
  readonly operator: string;
  readonly session: string;
  readonly declared: number;
}
/** One room of a player's record (PlayerJSON.progress), in the order they first came. */
export interface Progress {
  readonly room: string;
  readonly visits: number;
  readonly solved: boolean;
  /** what the room keeps for them, "key=value" */
  readonly flags: readonly string[];
}
export interface Player {
  readonly name: string;
  readonly address: string;
  readonly room: string;
  readonly slug: string;
  readonly inventory: readonly Item[];
  readonly solves: number;
  /** rooms only, oldest first */
  readonly trail: readonly string[];
  /**
   * indices in trail of the rooms the player was carried to (home, or out of
   * a room that closed), where no line leads: [] when the world is older
   * than wave 4 and sends no `lifts`
   */
  readonly lifts: readonly number[];
  readonly resident: Resident | null;
  readonly joined: number;
  readonly last: number;
  readonly commands: number;
  /**
   * every room the player has been in: null when the world sends no
   * `progress`, as the world on Onyx does (it runs 3b45dfc, from before the
   * freeze pass added the field)
   */
  readonly progress: readonly Progress[] | null;
}
export interface World {
  readonly version: string;
  readonly path: string;
  readonly admin: string;
  readonly spawn: string;
  readonly policy: string;
  readonly successor: string;
  readonly offeredPolicy: string;
  readonly offeredSuccessor: string;
  readonly rooms: number;
  readonly players: number;
  readonly items: number;
  readonly height: number;
}
export interface JournalEntry {
  readonly h: number;
  readonly type: string;
  readonly attrs: Readonly<Record<string, string>>;
}
export interface FlagReport {
  readonly h: number;
  readonly name: string;
  readonly reason: string;
}

export interface Reads {
  world(): Promise<World>;
  /** RoomJSON: by slug or path; null for an unknown room */
  room(ref: string): Promise<Room | null>;
  /** RoomsJSON: 100 a page */
  rooms(page: number): Promise<RoomSummary[]>;
  /** PlayerJSON: by name or address */
  player(who: string): Promise<Player | null>;
  mapSvg(): Promise<string>;
  journal(): Promise<JournalEntry[]>;
  flags(ref: string): Promise<FlagReport[] | null>;
  /** SceneSVG: used only to check the local renderer's parity */
  sceneSvg(ref: string): Promise<string>;
}
