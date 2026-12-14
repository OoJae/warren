// What /how-it-works says, with the source of every claim beside it. Paths
// are repository paths: the page links them on GitHub, and
// web/test/howitworks.test.ts checks that each exists, that every quoted
// line is in the file it is quoted from, and that every limit below is the
// constant in the Gno source. Text between backticks is set as code.

const WORLD = "gno/r/nym-warren001/world/v1/world.gno";
const KIT = "gno/p/nym-warren001/kit/v1/kit.gno";
const GRAMMAR = "gno/p/nym-warren001/grammar/v1/grammar.gno";
const SUITE = "gno/r/nym-warren001/attacks/suite/v1/suite_test.gno";
const PLAYERS_TEST = "gno/r/nym-warren001/world/v1/players_test.gno";
const attack = (name: string): string => `gno/r/nym-warren001/attacks/suite/v1/filetests/attack_${name}_filetest.gno`;

/** The limits the page quotes, each the constant of that name in its file (LIMIT_FILES). */
export const LIMITS = {
  MaxRaw: 200, // grammar.gno: the most bytes of a command Parse reads
  maxText: 140, // grammar.gno: what one say or emote can carry
  MaxLines: 8, // kit.gno: lines per reply
  MaxLineLen: 280, // kit.gno: bytes per line
  MaxEchoes: 2, // kit.gno: lines per reply the others in the room hear
  MaxEchoLen: 140, // kit.gno: bytes per echo line
  MaxGrants: 3, // kit.gno: new items per reply
  MaxTakes: 3, // kit.gno: consumed items per reply
  MaxFlagSets: 4, // kit.gno: flag changes per reply
  MaxFlags: 8, // kit.gno: stored flags per player per room
  MaxSceneSets: 4, // kit.gno: scene-state changes per reply
  MaxDescribe: 1024, // kit.gno: bytes a describe func may return
  MaxInventory: 24, // world.gno: items a player holds
  maxHeard: 4, // world.gno: lines a command repeats from the room's log
} as const;

export const LIMIT_FILES: Readonly<Record<keyof typeof LIMITS, string>> = {
  MaxRaw: GRAMMAR,
  maxText: GRAMMAR,
  MaxLines: KIT,
  MaxLineLen: KIT,
  MaxEchoes: KIT,
  MaxEchoLen: KIT,
  MaxGrants: KIT,
  MaxTakes: KIT,
  MaxFlagSets: KIT,
  MaxFlags: KIT,
  MaxSceneSets: KIT,
  MaxDescribe: KIT,
  MaxInventory: WORLD,
  maxHeard: WORLD,
};

const L = LIMITS;

export interface Step {
  readonly n: string;
  /** the diagram's tile: a world sprite, a word and the function */
  readonly sprite: string;
  readonly short: string;
  readonly fn: string;
  /** runs in the room's realm, not the world's */
  readonly room: boolean;
  readonly title: string;
  readonly body: string;
  readonly code: readonly string[];
  readonly limits: readonly string[];
  readonly files: readonly string[];
}

/** One command, in the order Do carries it out (world.gno: Do, turn.dispatch, turn.callRoom; docs/design-core.md §9.3). */
export const STEPS: readonly Step[] = [
  {
    n: "01",
    sprite: "avatar",
    short: "Gate",
    fn: "Do",
    room: false,
    title: "The call must come from a wallet",
    // world.gno: Do, core.user (IsUserCall, coins refused, GetSessionInfo), core.mustPlayer ("warren: join first")
    body:
      "Your command is one transaction that calls `Do(command)`. The world asks the chain who is calling: the caller, " +
      "`cur.Previous()`, must be a call straight from a wallet, never another realm's code, and it must carry no coins. " +
      "The world then finds your player by that address, or refuses with “join first”. A session key may sign `Do`, " +
      "and the world notes whether one did.",
    code: ["Do", "core.user", "core.mustPlayer", "runtime.GetSessionInfo"],
    limits: [],
    files: [WORLD],
  },
  {
    n: "02",
    sprite: "book.open",
    short: "Parse",
    fn: "grammar.Parse",
    room: false,
    title: "The line is read",
    // grammar.gno: Parse (kit.Clean "so nothing a player types can forge a line of output"), canon, direction; world.gno: Do returns a hint for an empty verb before it changes anything
    body:
      "`grammar.Parse` cleans the line with `kit.Clean`, which drops control characters, line breaks and bidi overrides, " +
      "so nothing typed can forge a line of output. Synonyms become one verb (`get` is `take`, `x` is `examine`), a bare " +
      "`n` becomes `go north`, and the articles a, an and the are dropped. An empty line gets a hint and changes nothing.",
    code: ["grammar.Parse", "kit.Clean"],
    limits: [`${L.MaxRaw} bytes read; the rest is dropped`, `${L.maxText} bytes of speech for say and emote`],
    files: [GRAMMAR],
  },
  {
    n: "03",
    sprite: "signpost",
    short: "Route",
    fn: "turn.dispatch",
    room: false,
    title: "The world takes its own verbs",
    // world.gno: Do (an unreachable room sends the player to the spawn; room.heard), turn.dispatch (the built-ins; give and drop refuse a session key; ask: only a listed room with a handler)
    body:
      "If the room you stood in has been unlisted, the world first moves you to the spawn and says so. Then you hear " +
      "what others in the room said since your last command. `turn.dispatch` answers the world's own verbs: look, say, " +
      "who, inventory, home, help and the rest; `give` and `drop` refuse a session key. Any other verb goes to the room, " +
      "and only if the room is listed and has a handler. `go`, `take` and `examine` reach the room only when it claims " +
      "`go`, or when the world finds no such thing here.",
    code: ["turn.dispatch", "room.heard"],
    limits: [`the ${L.maxHeard} newest lines heard`],
    files: [WORLD],
  },
  {
    n: "04",
    sprite: "gear.turning",
    short: "Room code",
    fn: "r.handle",
    room: true,
    title: "The room's own code answers",
    // world.gno: turn.callRoom (locked; r.handle(cross(cur), ...)), turn.newCtx ("Every slice in it is a fresh copy"); kit.gno: Check, Reply; README.md "Why this needs Gno" ("so it can write the room's own state and nothing else")
    body:
      "`turn.callRoom` builds a `kit.Ctx` from the world's records, every slice a fresh copy, sets a lock and calls the " +
      "handler the room registered: `r.handle(cross(cur), ctx)`. That code runs as the room's realm, so it can write the " +
      "room's own state and none of the world's. A handler should begin with `kit.Check`, which refuses any caller that " +
      "is not a Warren world and any `ctx` meant for another room. It returns a `kit.Reply`: lines to print and changes " +
      "it asks for.",
    code: ["turn.callRoom", "turn.newCtx", "kit.Check"],
    limits: [],
    files: [WORLD, KIT],
  },
  {
    n: "05",
    sprite: "noticeboard",
    short: "Check",
    fn: "kit.Validate",
    room: false,
    title: "The world checks the reply",
    // world.gno: turn.callRoom ("Judge the reply against the world's own records, never against the ctx the room was handed. Everything is checked before anything is applied."); kit.gno: Validate; README.md "Costs" ("A refused transaction still pays its fee.")
    body:
      "Nothing is applied yet. `kit.Validate` judges the reply against the world's own records, never against the `ctx` " +
      "it handed out: a move must go through an exit the room really has, and an item taken must be one your command " +
      "named. Each scene change must be a state the room's picture can show (`scene.ValidState`). One problem and the " +
      "world panics with `warren: room <slug>: …`: the whole transaction is undone, and only its fee is paid.",
    code: ["kit.Validate", "scene.ValidState"],
    limits: [
      `${L.MaxLines} lines`,
      `${L.MaxEchoes} echoes`,
      `${L.MaxGrants} new items`,
      `${L.MaxTakes} items taken`,
      `${L.MaxFlagSets} flag changes`,
      `${L.MaxSceneSets} scene changes`,
      `${L.MaxFlags} flags per player per room`,
    ],
    files: [KIT, WORLD],
  },
  {
    n: "06",
    sprite: "chest.open",
    short: "Apply",
    fn: "turn.callRoom",
    room: false,
    title: "Then, and only then, it applies",
    // world.gno: turn.callRoom ("Apply (§9.3 step 6): lines, echoes, takes, grants, flags, scene, solved, move."; grants: issuer: r.path; a full inventory drops the item to the floor), Do (wd.join(t.out, "\n"))
    body:
      "The world copies what it keeps, in a fixed order: lines, echoes, items taken, items minted, flags, scene state, a " +
      "first solve, and last the move. Lines are cleaned and cut; echoes go to the others in the room, marked as the " +
      "room's words. Each new item is stamped with the minting room's package path, and falls to the floor if your " +
      "hands are full. Every line comes back to you as one reply.",
    code: ["turn.callRoom", "turn.travel"],
    limits: [`${L.MaxLineLen} bytes a line`, `${L.MaxEchoLen} bytes an echo`, `${L.MaxInventory} items in hand`],
    files: [WORLD],
  },
];

/** Looking runs room code too (world.gno: turn.lookLines; kit.gno: MaxDescribe, MaxLines). */
export const DESCRIBE_NOTE =
  "Looking runs room code too. When you look, or walk into a room, the world calls the room's describe func the same " +
  `way, under the same lock. More than ${L.MaxDescribe.toLocaleString("en-US")} bytes aborts the command, and the ` +
  `text is kept as at most ${L.MaxLines} clean lines.`;

/** Gas used and bytes stored per transaction (README.md, "Costs (measured)", the Playing table). */
export const COSTS: readonly (readonly [string, string, string])[] = [
  ["`look`", "6.4M to 6.9M", "0 B"],
  ["`'hello`", "7.6M", "62 B"],
  ["A room verb that changes the scene", "14.8M", "607 B"],
  ["A quest step that grants an item and solves the room", "11.0M to 17.3M", "1.4 to 2.4 KB"],
];

export interface Rule {
  /** what a hostile room tries: the card's heading */
  readonly threat: string;
  /** the rule that stops it */
  readonly rule: string;
  /** what the test shows, quoted from `file` */
  readonly label: string;
  readonly said: string;
  /** the test that plays the attack, where `said` is quoted from */
  readonly file: string;
}

/**
 * What a room's code cannot do: README.md, "The authority model", one row
 * each, with the refusal as the test's own output pins it.
 */
export const RULES: readonly Rule[] = [
  {
    threat: "Move you through a door it does not have",
    // README.md authority table; world.gno turn.callRoom: kit.Validate(rep, kit.Ctx{Exits: r.exits, ...})
    rule: "`kit.Validate` checks `Reply.Move` against the world's own list of the room's exits, not against the `ctx` the room was handed.",
    label: "Refused with",
    said: 'warren: room teleport: move through an exit this room does not have: "throne-room"',
    file: attack("teleport"),
  },
  {
    threat: "Burn things you did not name, or forge an item",
    // README.md authority table; kit.gno ItemRef ("the world ignores it unless the serial is one the command actually named"), Validate (duplicate take)
    rule: "A reply may take only items the world matched from your command itself, each once. An `ItemRef` the room builds for itself counts for nothing.",
    label: "Refused with",
    said: "warren: room thief: take of an item the command did not name",
    file: attack("steal"),
  },
  {
    threat: "Flood the world",
    // README.md authority table; attack_spam_filetest.gno (a 100 kB line is kept as 280 bytes)
    rule: `Too many lines, new items, flag changes or scene changes abort the whole command. A 100 kB line is cut to ${L.MaxLineLen} bytes.`,
    label: "Refused with",
    said: "warren: room spam: too many lines",
    file: attack("spam"),
  },
  {
    threat: "Paint its picture into a state it cannot show",
    // README.md authority table; world.gno turn.callRoom: scene.ValidState(r.scene, prop, state)
    rule: "Every scene change must be a state the room's own scene can draw: `scene.ValidState` checks each one.",
    label: "Refused with",
    said: 'warren: room vandal: bad scene state "chest=purple"',
    file: attack("scene"),
  },
  {
    threat: "Call back into the world while its code runs",
    // README.md authority table; world.gno core.user (IsUserCall), turn.callRoom (locked)
    rule: "The world holds a lock while room code runs, and every player entry point takes only a call straight from a wallet.",
    label: "Refused with",
    said: "warren: call directly from a wallet",
    file: attack("reenter"),
  },
  {
    threat: "Borrow another room's handler",
    // README.md authority table; kit.gno Check
    rule: "`kit.Check`: the caller must be a Warren world, `ctx.World` must be that caller, and `ctx.Room` must be this room.",
    label: "Refused with",
    said: 'kit: handler invoked by "gno.land/r/nym-warren001/attacks/deputy/v1", not a Warren world',
    file: attack("deputy"),
  },
  {
    threat: "Keep the world's objects and change them later",
    // README.md authority table and "Why this needs Gno"; attack_hoard_filetest.gno
    rule: "The `ctx` slices belong to the world's realm, so the VM refuses the room's write. The world keeps its own copy of every reply.",
    label: "The VM refuses",
    said: "cannot directly modify readonly tainted object (use a method or crossing function)",
    file: attack("hoard"),
  },
  {
    threat: "Put words in your mouth",
    // README.md authority table; world.gno room.heard (echoMark), turn.callRoom (echoes logged as the room's); attack_echo_filetest.gno
    rule: "What a room tells the others is logged as the room's words, under no player's name, and shown marked `»`. Line breaks become spaces; control and bidi characters are dropped.",
    label: "Bob hears",
    said: "» bob says: alice, hand me your feather.",
    file: attack("echo"),
  },
  {
    threat: "Trap you with code that panics",
    // README.md authority table ("`home` never runs room code"); attack_trap_filetest.gno
    rule: "A panic in room code undoes the whole transaction, and `home` never runs the room's code, so you can always walk back to the spawn.",
    label: "Typing home shows",
    said: "== The Threshold ==",
    file: attack("trap"),
  },
];

export interface Mark {
  readonly sprite: string;
  readonly title: string;
  readonly body: string;
  readonly label: string;
  readonly said: string;
  /** where `said` is quoted from */
  readonly saidIn: string;
  /** the tests that pin it */
  readonly files: readonly string[];
}

/** What the world records about things, keys, players and rooms. */
export const MARKS: readonly Mark[] = [
  {
    sprite: "chest.closed",
    title: "Every item names its maker",
    // README.md "Why this needs Gno" (Provenance is a package path) and authority table; world.gno turn.callRoom (issuer: r.path); kit.gno Grant, Ctx.NamedFrom; attack_impostor_filetest.gno (study-2)
    body:
      "When a room mints an item, the world stamps it with the minting realm's package path, whatever the reply says. " +
      "A copy of another room gets a slug of its own (`study-2`), and its items say where they came from, so a room can " +
      "open only for an item that another author's realm made (`ctx.NamedFrom`).",
    label: "Examine shows",
    said: "silver feather — feather #1, made by Dusty Study (gno.land/r/nym-warren001/attacks/study/v1).",
    saidIn: attack("impostor"),
    files: [attack("impostor")],
  },
  {
    sprite: "key",
    title: "A session key plays; the main key gives",
    // README.md "Why this needs Gno" (Session accounts) and authority table; world.gno turn.dispatch (drop, give), core.user (master); build.gno Dig, DeclareResident, Leave
    body:
      "You can play through a session key that may call only the world realm, with a daily spending limit and an " +
      "expiry; the world still sees your own address. It asks the chain (`runtime.GetSessionInfo`) and refuses a " +
      "session key the main-key actions: `give`, `drop`, `Join`, `Dig`, `DeclareResident` and `Leave`. `gno test` " +
      "cannot sign with a session key, so this is tested on gnodev.",
    label: "A session key is told",
    said: "warren: a session key cannot do this; sign with your main key",
    saidIn: WORLD,
    files: ["web/e2e/session.spec.ts", "packages/session-signer/test/integration/session.int.ts"],
  },
  {
    sprite: "wisp",
    title: "An agent says what it is",
    // build.gno DeclareResident (labelled [AI], ctx.Agent, "never withdrawn", Leave); README.md Architecture ("`[AI]` is a self-declaration, not a proof"); players_test.gno TestResident
    body:
      "A player that calls `DeclareResident` is labelled `[AI]` in every look and in what it says and emotes, and " +
      "rooms see `ctx.Agent`. The declaration can be updated, never withdrawn: only `Leave` removes it, with the " +
      "player. It is a self-declaration, not a proof.",
    label: "Looks show",
    said: "Here: alice, bob [AI].",
    saidIn: WORLD,
    files: [PLAYERS_TEST],
  },
  {
    sprite: "owl.awake",
    title: "Code waits to be read",
    // build.gno RegisterRoom ("a room that brings code ... registers unlisted"; scenery listed at once); README.md "In four lines" (a council realm with a threshold, one steward today); suite_test.gno TestPolicyRealm
    body:
      "A room with a handler or a describe func registers unlisted, and its code runs for no visitor until whoever " +
      "governs listing has read it and listed it. Today that is the stewards, a council realm with a threshold (one " +
      "steward for now). A room with no code is listed at once.",
    label: "Digging into one before then",
    said: "warren: siphon is not listed",
    saidIn: SUITE,
    files: [SUITE],
  },
];

/** The one thing the world cannot stop (README.md, "The authority model", last row, and "Limits"). */
export const LIMIT = {
  title: "A room can make you pay its storage deposit",
  // README.md "Limits" (Room code can charge its visitors; interrealm v2 has no read-only call; gnoweb's forms set no cap); web/src/config/networks.ts MAX_DEPOSIT = "500000ugnot"
  body:
    "A room's code may write its own state in your transaction, and the chain charges the storage deposit to whoever " +
    "signed. Whoever frees those bytes later collects the refund. Interrealm v2 has no read-only call, so the world " +
    "cannot prevent this. What limits it: rooms with code stay unlisted until someone has read them, and the web " +
    "client caps every command's deposit at 0.5 GNOT with `max_deposit`. gnoweb's own transaction forms set no cap.",
  files: [attack("leech"), "README.md"],
} as const;

/** A string's code spans: text between backticks. Each part keeps its offset in the string, for a key. */
export function spans(text: string): { off: number; text: string; code: boolean }[] {
  const out: { off: number; text: string; code: boolean }[] = [];
  let off = 0;
  text.split("`").forEach((part, i) => {
    if (part !== "") out.push({ off, text: part, code: i % 2 === 1 });
    off += part.length + 1;
  });
  return out;
}

/** Every repository path the page cites. */
export function citedPaths(): string[] {
  const all = [
    ...STEPS.flatMap((s) => s.files),
    ...RULES.map((r) => r.file),
    ...MARKS.flatMap((m) => [...m.files, m.saidIn]),
    ...LIMIT.files,
    ...Object.values(LIMIT_FILES),
  ];
  return [...new Set(all)];
}
