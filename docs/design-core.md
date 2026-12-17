# Warren — on-chain core design (Phase 2 contract)

This is the contract every on-chain package implements. Where this document
and the code disagree, fix one of them — never leave both. The kit
(`gno/p/nym-warren001/kit/v1/kit.gno`) is already written and is normative
for every type and limit it defines.

How to read it: "waves" were build iterations. *Planned* text is the
original design; **As built** paragraphs (and §9.7 and §9.8 in full) are
normative for the code as it is. [ARCHITECTURE.md](ARCHITECTURE.md) is a
one-page guide to reading the code and why it is shaped around gas.

Toolchain: gno v1.9.0, the release mainnet and Onyx run (`$(go env GOPATH)/bin/gno`), workspace root
`gno/gnowork.toml`. Run `gno test`, `gno lint`, `gno fmt -diff` from `gno/`.
Package names must be ≥ 2 letters (`w` is rejected; `wrld` is fine).

## 1. Packages

| Path | Kind | Owner of the work |
|---|---|---|
| `gno.land/p/nym-warren001/kit/v1` | contract types, limits, `Check`, `Validate` | done (`Reply.Echo` in wave 4) |
| `gno.land/p/nym-warren001/grammar/v1` | command tokenizer, synonyms, object matching | done (wave 1) |
| `gno.land/p/nym-warren001/scene/v1` | scene-spec parser/validator + pixel-art SVG renderer | done (wave 1; review in wave 2; storage diet, new sprites, 12 arches and stable avatars in wave 4) |
| `gno.land/p/nym-warren001/mapsvg/v1` | world map + journey card SVG | done (wave 1; pen lifts in wave 4) |
| `gno.land/p/nym-warren001/templates/v1` | reusable room behaviours (Door, Riddle, …) | done (wave 1) |
| `gno.land/p/nym-warren001/kittest/v1` | transcript-test parser for room authors | done (wave 1) |
| `gno.land/p/nym-warren001/worldgas/v1` | the world's gas and render goldens: filetests only, never deployed (§9.7, Budgets) | done (wave 3) |
| `gno.land/r/nym-warren001/world/v1` | the core realm | done (wave 2; gas work and play fixes in wave 3; narration, the player-index tree, did-you-mean and four files in wave 4) |
| `gno.land/r/nym-warren001/stewards/v1` | k-of-n listing policy realm (§14) | done (wave 3) |
| `gno.land/r/nym-warren001/rooms/{commons,library,tinker,observatory,portalhall}/v1` | launch rooms (§11) | done (wave 3; narration, commons as spawn and a deposit diet in wave 4) |
| `gno.land/r/nym-warren001/home` | the namespace's front page: only `Render`, no state, drawn from the world's reads; the last package the launch deploys (§15) | done (after wave 4) |
| `gno.land/r/nym-warren001/attacks/<name>/v1` | hostile rooms used by the attack suite (§12) | done (wave 2; `ventriloquist` in wave 4) |
| `gno.land/r/nym-warren001/fixtures/{study,rogue,bare}/v1` | test rooms, never deployed | done (wave 2) |
| `gno.land/r/nym-warren001/fixtures/latecomer/v1` | an honest room that registers after a policy accepts (unlisted); used by the stewards' tests | done (wave 3) |
| `gno.land/r/nym-warren001/fixtures/forger/v1` | test only: a stall south of the Threshold that sells look-alike feathers and lenses | done (wave 3) |

Repository paths mirror package paths under `gno/` (e.g.
`gno/p/nym-warren001/scene/v1/`). Each package has a `gnomod.toml`:

```toml
module = "gno.land/p/nym-warren001/scene/v1"
gno = "0.9"
```

Every dependency must already be live on Onyx **and** mainnet. Verified live:
`p/nt/avl/v0`, `p/nt/ufmt/v0`, `p/nt/mux/v0`, `p/nt/seqid/v0`, `p/nt/svg/v0`,
`p/moul/txlink/v0`, `p/moul/md/v0`, `p/nt/markdown/foreign/v0`,
`p/nt/uassert/v0`, `p/nt/urequire/v0`, `p/nt/testutils/v0`. Check anything else with
`gnokey query vm/qpkgmeta_json -data <path> -remote <rpc>` before importing it
(Onyx `https://rpc.onyx.testnets.gno.land:443`, mainnet `https://rpc.gno.land:443`).
Prefer the standard library (`strings`, `strconv`, `encoding/base64`,
`crypto/sha256`, `encoding/hex`) over imports.

## 2. Platform rules (non-negotiable)

- **Every user action is a `MsgCall` to a crossing function with primitive
  arguments** (string, int, bool, address). `MsgRun` is closed to users.
- **Interrealm v2.** Crossing functions take `cur realm` first and are called
  as `f(cross(cur), ...)`. They can only be declared in `/r/`. `/p/` code is
  stateless after init and must not call callbacks (no "Apply class").
- **Authority is identity, never a value.** Caller identity comes from
  `cur.Previous()` only. A non-nil `*T` or a struct literal is not
  authorization. No function takes an `address` parameter to identify its
  caller.
- **Room handlers are stored crossing closures** (`func(cur realm, ctx kit.Ctx)
  kit.Reply`); the world invokes them as `h(cross(cur), ctx)`. Verified on
  Onyx in spike (a). Room code runs under the room's own authority and cannot
  write world state.
- **Copy, don't keep.** The world copies every string out of a `kit.Reply`
  into slices it allocates; it never stores a slice a room allocated.
- **Re-entrancy.** The world holds a lock while any foreign function runs.
  Code-only entry points (§9.4) refuse while it is held. User entry points
  (§9.2) require `IsUserCall()` — which is never true for a nested call — and
  then *clear* the lock, because a user call is always the outermost frame
  and a lock still set at that point can only be stale (a test's `revive`
  skips the world's deferred unlock).
- **Panics abort the whole transaction**, including the room's own writes.
  Use panics for authority/contract violations; return text for ordinary game
  outcomes ("You can't go that way.") so the transaction succeeds cheaply.
- **Sessions.** `runtime.GetSessionInfo()` returns `isSession=true` when a
  session key signed the tx; the caller (`cur.Previous().Address()`) is still
  the master. `gno test` cannot fake a session: keep the gate in one helper
  (as built, `wd.user(cur, master, coins)`, §9.7 Entry points) and cover it
  with an Onyx/integration check.
- **Coins.** Payments: `cur.Previous().IsUserCall()` + `unsafe.OriginSend()`
  (see `~/gno/examples/gno.land/r/demo/defi/atomicswap`). Per-room tip jars
  live at `cur.Sub("tips/<slug>")` addresses; pay out with
  `banker.NewBanker(banker.BankerTypeRealmSend, cur.Sub(...))` (see
  `~/gno/examples/gno.land/r/nt/commondao/v0`).
- **Fees and deposits (as built, measured on local gnodev v1.8.1).** A
  transaction's gas fee is charged in full, whatever gas it uses (refused
  transactions included), so clients send `-gas-fee` = gas-wanted / 1000
  ugnot, the minimum price: 50000ugnot for 50M. The storage deposit (100
  ugnot a byte) is charged on `/p/` packages too, for their stored code
  (wave 4: kit locked 1.35 GNOT, scene 2.10 GNOT, down from 21.8 GNOT once
  its tables became code, §5.5); it is not gas only. Test files
  (`*_test.gno`, `*_filetest.gno`) are uploaded by gnokey and cost gas to
  parse (scene 256.0M with them, 148.2M without; kit 34.5M with them) but
  add no deposit.
- **gnoweb.** Images must be `data:image/svg+xml` URIs (Render uses a
  percent-encoded one, not base64: see §10 as built); Render output ≤ 1 MiB.
  Text written by players or rooms is untrusted: escape it, and wrap room
  prose in `foreign.Foreign(...)` from `p/nt/markdown/foreign/v0`.
- Reference source for anything unclear: `~/gno` (tag v1.8.1), especially
  `gnovm/stdlibs/chain/...`, `examples/gno.land/...`, `docs/resources/gno-interrealm.md`.

## 3. kit (done)

See `kit.gno`. Key points other packages rely on:

- `kit.Spec{Owner, Title, Blurb, Scene, Verbs}` is passed to `RegisterRoom`.
- `kit.Ctx` carries `World, Room, Actor, Name, Verb, Args, Raw, Items, Held,
  Flags, Scene, Exits, Visits, Height, Agent, Session`.
- `kit.Reply{Lines, Echoes, Move, Grants, Takes, Flags, Scene, Solved}` with
  builders `Say, Then, Echo, Go, Give, Take, Set, Clear, Show, Solve, Unknown`.
- `func (r Reply) Echo(lines ...string) Reply` appends to a copy lines that
  everyone else in the room hears in the room's voice (wave 4).
  `MaxEchoes = 2` lines per reply: past it `kit.Validate` returns `too many
  echoes` and the world aborts the command (`warren: room <slug>: too many
  echoes`). `MaxEchoLen = 140` bytes per echo line: longer lines are cut.
  The world cleans each echo like a reply line (a line break becomes a
  space, then `kit.Clean`), cuts it to `MaxEchoLen`, drops empty ones, and
  writes each into the room's log ring at the acting player's storage
  deposit (measured: 93–101 B an echo; §9.7 Hearing).
- `kit.Check(ctx, cur)` is the confused-deputy guard every handler calls first.
- `kit.Validate(reply, ctx)` is the syntactic contract check the world runs on
  every reply; `kit.Clean(s, max)` sanitizes text; `kit.IsWord(s, max)`
  validates identifiers.
- As built (wave 3 gas work): `kit.Clean` has fast paths inside, one native
  `markdown.MatchCharsetN` call for printable ASCII and a rune loop that only
  looks for other text, with unchanged output (checked against the old loop
  by `TestCleanFastPath`); `kit.IsWord` is a single `MatchCharsetN` call
  (checked on every byte by `TestIsWordNative`). Pre-freeze, a third: text
  longer than `max` whose first `max` bytes are printable ASCII is cut there
  natively (`strings.TrimSpace(s[:max])`) instead of on the ~27k-gas-a-byte
  slow path, with output identical to the slow path (`TestCleanLong`: 400
  random cases and a 299-byte line against the old loop). The cut is
  mid-word: `Clean` does not look for a space. The world's and kit's
  `quote` (which shows a refused value in a message) cuts at 64 bytes on a
  rune boundary, so a quoted name never ends in half a character.
- Pre-freeze docs on the kit's limits say what a breach does: a line over
  `MaxLineLen`/an echo over `MaxEchoLen` is cut mid-word; a describe func
  returning more than `MaxDescribe` aborts every look and arrival in the
  room; a `Give` whose kind is not a word, or whose name or note is not
  already clean and within `MaxItemName`/`MaxItemNote`, makes the world
  refuse the whole command (it does not clean them for you).
- As built (wave 4 gas): every method of `kit.Reply` is stored with the type,
  and every transaction loads the types a realm's types use. `Echo` made
  `kit.Reply`'s type about 650 B larger: +15k gas on every transaction. The
  world paid this back by taking `addExit` and `addFlag` off `room`'s
  methods (§9.8).

## 4. grammar/v1

Pure functions, no state.

```go
const MaxRaw = 200

type Cmd struct {
	Verb string   // canonical verb, lowercase; "" for empty input
	Args []string // lowercase words after the verb; articles (a, an, the) removed
	Raw  string   // kit.Clean(input, MaxRaw)
	Text string   // say/emote only: the original-case remainder, kit.Clean(.., 140)
}

func Parse(input string) Cmd
func Canon(word string) string                      // verb synonym → canonical verb
func Direction(word string) (string, bool)          // "n" → "north", ...
func Mentions(args []string, name, kind string) bool
func Match(args []string, names, kinds []string) (idx int, ambiguous []int)
func Builtin(verb string) bool                      // is verb handled by the world
```

Rules:

- Strip control chars (via `kit.Clean`), trim, cap at `MaxRaw`.
- A leading `'` or `"` means `say`; a leading `:` means `emote`. `say hello`
  and `emote waves` also work. `Text` keeps the original case of the rest.
- Tokenize on whitespace, lowercase, strip trailing `.,!?;:` from each token.
- Synonyms (`Canon`): `l`→look, `x`/`inspect`→examine, `i`/`inv`→inventory,
  `get`/`grab`→take, `pick up`→take (two words), `put down`→drop, `walk`/
  `move`/`travel`→go, `?`→help. Everything else stays as typed (rooms own
  their verbs: `pull`, `read`, `answer`, ...).
- Directions: `n s e w ne nw se sw u d` and `north south east west northeast
  northwest southeast southwest up down in out`. A bare direction (or alias)
  becomes `Verb="go", Args=[canonical]`; `go n` becomes `Args=["north"]`.
  Non-compass exit names (`trapdoor`, `portal`) work with `go trapdoor`.
- `Mentions(args, name, kind)`: let `noun` be the last word of `name`
  (lowercased). True if `noun` or `kind` occurs in `args` at position p and
  either p == 0, or `args[p-1]` is a stopword (`with to on in into onto from
  at under my your and`), or `args[p-1]` is one of the words of `name`. Also
  true if the whole lowercased `name` appears as a contiguous run in `args`.
  So "use brass key" and "unlock door with key" match "brass key"; "unlock
  door key" does not.
- `Match` returns the first index whose (names[i], kinds[i]) is mentioned, plus
  the full list of indices when more than one matches.
- `Builtin` is true for: look, go, say, emote, who, inventory, examine, take,
  drop, give, home, help, and anything starting with `@`.

**As built (normative):**

- `Raw = kit.Clean(strings.TrimSpace(input), MaxRaw)`; `Text` is trimmed
  before its 140-byte cap and cut on a rune boundary.
- `Mentions` reads `name` the way `Parse` reads a command (lowercased,
  articles and trailing punctuation dropped) and lowercases `kind`, so names
  like `the Warden` or `Mr. Pickles` can match.
- `Match` returns `-1` when nothing matches; `kinds` may be shorter than
  `names`. Each candidate costs ~105k gas when not mentioned, so the world
  calls it only over items **in reach** (the room floor and the player's
  inventory), never the whole item table.
- `Canon` and `Direction` lowercase their input; `Builtin` expects canonical
  verbs (`Builtin("l")` is false).
- Punctuation-only words before the verb are skipped; a word containing `?`
  means help. A direction followed by more words keeps them (`n quickly` →
  go [north quickly]). After `go`, only the first argument is canonicalized.
- Control characters are deleted, not turned into spaces.
- `kit.Clean` keeps U+2028/U+2029, U+200E/U+200F and zero-width characters:
  renderers must escape or drop them on output. That includes `Do`'s raw
  output (a room's lines and other players' echoes reach a player as they
  are) and every JSON read: a client must strip bidi and zero-width
  characters itself, as gnoweb's pages (`StripBidiAndZeroWidth`) and the
  web client's `text/sanitize.ts` do (pre-freeze: accepted and documented,
  not changed in the frozen world).

- No API change in wave 4. "Did you mean" is deliberately not in grammar: a
  function there would grow grammar's package block, which every `Do` reads
  through `Parse`. It lives in the world (§9.7, Unknown verbs).

Tests: table tests for every synonym, direction, say/emote form, article
stripping, punctuation, unicode/control chars, `Mentions` edge cases,
ambiguity. Aim for exhaustive coverage of the rules above.

## 5. scene/v1 — pixel-art scenes

Scenes are **data, never code**: a room passes a scene spec at registration;
the world validates and stores it; Render draws it without calling the room.

### 5.1 Grid and spec grammar

The room is 12 × 8 tiles of 16 px (SVG viewBox `0 0 192 128`, rendered at
width 576 with `shape-rendering="crispEdges"`). Row 0 is the back wall;
rows 1–7 are floor. x ∈ [0,11], y ∈ [0,7].

```
spec   := clause (";" clause)*        // ≤ 512 bytes, ≤ 24 clauses, no spaces
clause := "bg=" WALL
        | "floor=" FLOOR
        | "prop=" [NAME ":"] SPRITE ["." STATE] "@" X "," Y
        | "light=" LIGHT "@" X "," Y
NAME   := [a-z][a-z0-9]{0,11}             // defaults to SPRITE; must be unique in the spec
```

`bg` and `floor` are optional (defaults `stone`, `wood`). `prop` and `light`
place sprites; `light` sprites animate (SMIL). Unknown sprites, bad states,
out-of-range or duplicate cells/names → invalid. Props may not occupy the
cells reserved for exits (§5.3).

Room-wide **scene state** is a separate string `"lever=down;chest=open"`
(name=state pairs, ≤ 24 pairs) that the world keeps and rooms change through
`Reply.Scene`. It overrides each named prop's default state.

### 5.2 API

```go
const Cols, Rows, Tile = 12, 8, 16
const MaxSpec, MaxClauses, MaxName, MaxPairs, MaxPeople = 512, 24, 12, 24, 8 // as built

func Validate(spec string) string                 // "" if valid, else the reason
func Props(spec string) []string                  // prop names, in spec order
func ValidState(spec, prop, state string) bool    // prop exists and has that state
func States(sprite string) []string               // states of a sprite, first is default
func Sprites() []string                           // every prop= and light= sprite, sorted
func Walls() []string                             // as built: the bg= choices, default first
func Floors() []string                            // as built: the floor= choices, default first
func SVG(spec, state string, exits []string, people []string) string
```

`SVG` must never panic on a spec that `Validate` accepted, must be
deterministic, and must escape any text it embeds (`& < > " '`). `people` are
display names of players present (draw at most 8 avatars + a "+N" badge).
`exits` are exit names.

### 5.3 Rendering rules

- `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 128" width="576"
  height="384" shape-rendering="crispEdges">`, then `<defs>` holding one
  `<symbol>` per sprite-state actually used, then `<use>` elements.
- Back wall: the `bg` sprite tiled across row 0. Floor: the `floor` sprite via
  a `<pattern>` filling rows 1–7 (one rect, not 84 `<use>`s).
- Exits are drawn automatically: `north` = doorway in the back wall at x=5–6;
  `south` = gap at the bottom edge x=5–6, y=7; `east` = right edge y=4;
  `west` = left edge y=4; `up` = ladder at (1,1); `down` = trapdoor at (10,6).
  Any other exit is a labelled arch on the first free slot, in list order,
  of the back-wall arches (1,0) (3,0) (8,0) (10,0), then the cells of the
  compass exits the room lacks: west (0,4), east (11,4), up (1,1), down
  (10,6), south (5,7) (6,7), north (5,0) (6,0). That is up to 12 arches.
  With more named exits than free slots, the last free slot is a gold
  "+N more" arch whose `<title>` is "N more exits: a, b, …" (it lists the
  overflow among the first 12 names; N counts them all). Repeated names are
  drawn once; empty names are skipped. All these cells are reserved (props
  can't use them).
- Avatars: one shared avatar sprite tinted per player (`color` on `<use>`
  with `currentColor` in the symbol); a tiny name label above (≤ 8 chars).
  As built (wave 4): h = `fnv1a32(name)`; home is floor cell `12 + h % 84`;
  the first 8 names are placed in hash order (stable on ties), so the order
  of the list never matters; tint = `tints[(h >> 16) % 12]`. Placement
  details are in §5.5.
- Animation: candles/torches/lanterns flicker (`<animate>` on opacity or
  fill), portals shimmer, gears rotate (`<animateTransform>`), fountains
  ripple. Keep it subtle.
- Gas: a typical scene (bg, floor, 8 props, 2 lights, 4 exits, 3 people)
  must render in ≤ 8M gas; measure with a filetest `// Gas:` golden (as
  built: ~2.9M, §5.5).

### 5.4 Art: original sprites, palette, codegen

- One custom 16-colour palette (original — not copied from any game or
  published palette), written as `tools/tiles/palette.txt`.
- ~48 original 16×16 sprites authored as text grids in
  `tools/tiles/sprites/<name>[.<state>].txt` (16 lines × 16 chars; `.` =
  transparent, `0`–`9a`–`f` = palette index). Vocabulary:
  - walls (`bg`): stone, brick, wood, cave, hedge, stars
  - floors: wood, stone, moss, tile, carpet, sand
  - props: lever(up/down), chest(closed/open), door(closed/open), book(closed/open),
    crystal(dim/glow), window(day/night), cauldron(cold/bubbling), gear(still/turning),
    portal(dormant/active), bookshelf, table, chair, rug, barrel, crate, fountain,
    telescope, globe, plant, signpost, noticeboard, anvil, pipe, clock, bed, statue,
    altar, skull, key, map, banner, mushroom, rock, well; added in wave 4:
    warden(awake/asleep), cat(asleep/awake), owl(awake/asleep), frog, mole, wisp
  - lights: candle(lit/out), torch(lit/out), lantern(lit/out)
  - fixtures: ladder, trapdoor(closed/open), arch, avatar
  - As built, the vocabulary lives in one file, `tools/tiles/vocab.mjs`,
    shared by `gen.mjs` and `sheet.mjs`: 75 sprite-states in all.
- `tools/tiles/gen.mjs` (Node, no dependencies) reads palette + grids and emits
  `gno/p/nym-warren001/scene/v1/sprites_gen.gno` and
  `web/src/scene/sprites_gen.ts`: for every sprite-state, a constant string of
  its `<symbol>` body (row-run-length `<rect>`s, one per horizontal run of one
  colour), plus the state table. Generated files start with
  `// Code generated by tools/tiles/gen.mjs. DO NOT EDIT.`
- `web/src/scene/scene.ts` is a line-for-line TypeScript port of `SVG`,
  `Validate`, `ValidState`. **Parity:** `gen.mjs` also renders a fixture set
  with the TS renderer and writes `scene/v1/parity_gen_test.gno`, a Gno test
  asserting `SVG(fixture) == <TS output>` byte-for-byte. `node
  tools/tiles/gen.mjs --check` fails if any generated file is stale.

### 5.5 As built (normative)

- Sprite files are `wall-<name>.txt` and `floor-<name>.txt` for walls and
  floors (the names `stone`/`wood` exist in both); everything else is
  `<name>[.<state>].txt`. The spec grammar is unchanged (`bg=stone` →
  `wall-stone.txt`).
- `Validate(spec)` reserves **all 12 exit cells statically** in every spec,
  because a spec cannot know which exits its room will get: (1,0) (3,0) (5,0)
  (6,0) (8,0) (10,0) (1,1) (0,4) (11,4) (10,6) (5,7) (6,7). Wall props go at
  x = 0, 2, 4, 7, 9, 11.
- Palette index `f` is the avatar tint (`currentColor`) only inside the
  avatar symbol; lit lights use indices a/b/6 only on flame pixels, which
  flicker as one group.
- A typical scene executes in ~2.9M gas (golden in
  `z_typical_filetest.gno`: 2,892,115). The heaviest legal call (24 clauses
  of the largest sprite-states, a 24-pair state, all six compass exits plus
  named ones, nine people) executes in ~10.1M gas including a `Validate`
  (10,098,855), for a 40,267-byte SVG (`z_worst_filetest.gno`). Filetests
  count execution only. Measured on local gnodev v1.8.1, a realm call costs
  5.0M (typical SVG), 10.3M (worst SVG), 2.8M (`Validate` or `ValidState`,
  typical), 2.1M (`ValidState`, one prop) and 4.0M (`ValidState`, 24
  clauses), each including the ~1.0M of any call.
- Storage diet (wave 4): the package declares no variables. Its tables are
  code (switches generated into `sprites_gen.gno`, small constants inside
  the functions), so its deposit is 20,986 B (was 217,935 B). Deploying it
  costs more gas (148.2M without tests, 128.5M before the new sprites and
  exit code, 138.3M in wave 3); every call costs about half. Repeated calls
  in one transaction cost a little more than before (the old tables loaded
  once, then stayed cached), which is why the worldgas `z_render_*` goldens,
  with 48 `Validate` calls in one run, rose about 1.3%.
- Avatar placement refines §5.3. Each person stands at home if the cell is
  free (no piece, not an exit cell, not the badge cell), has no one placed
  earlier in the eight cells around it, is not beside an arch on the floor,
  and has no piece or exit directly above it (the name label covers the
  bottom of that cell). Otherwise the first such cell within two cells of
  home (nearest, then same row, then the row behind, then left to right);
  then the first such cell scanning the floor from home. A crowded room
  falls back to the first free cell with no one around it, then the first
  free cell, then home. With more than 8 people, cell (11,7) is kept for
  the "+N" badge. The tint is `tints[(h >> 16) % 12]` from `#e0603a #5f9a4e
  #f2b84b #b07ad8 #7fb8d8 #e88aa8 #d9c9a8 #4fc0a8 #a6d64e #4f86e0 #d45fb4
  #f2efe6`, a pure function of the name, the same in every room. Two people
  may share a tint (before wave 4, eight people were given distinct tints).
- Labels (names ≤ 8 characters, exit names on arches, the badge) are drawn
  in a 3×5 pixel font (A–Z fold to a–z; letters, digits and common
  punctuation have glyphs, anything else is `?`) on a dark pill kept one
  pixel inside the canvas. Each arch's label sits in a band running from 2
  px right of the midpoint with the nearest arch to its left in that row,
  to 2 px left of the midpoint with the nearest arch to its right (or the
  canvas edge, 1 px inside); it is `(band − 1) / 4` characters long, at
  most 8. With all four back-wall arches drawn the bands are [1,38)
  [42,94) [98,150) [154,191), so two long names side by side never run
  together. A label on a floor arch can overlap the top of a prop in the
  next cell (cosmetic).
- Sleepers: in `warden.asleep`, `cat.asleep` and `owl.asleep`, palette index
  5 at x ≥ 12, y < 8 is only the "z", which blinks. The `wisp` bobs (rows
  0–13) over a fixed shadow and casts a cool pool of light like
  `crystal.glow`. The warden has no hood and does not use the player tint,
  so it cannot be taken for a player.
- Names and exit names appear as text only in `<title>` (escaped, ≤ 16
  characters). Every name SVG shows drops C0/C1 controls, U+FFFD,
  noncharacters, lone surrogates, U+061C, U+200B–U+200F, U+2028–U+202E,
  U+2060–U+2069 and U+FEFF.
- South, east and west exits are stone-rimmed burrow mouths fading to dark
  (art in `tools/tiles/gen.mjs`, not in `sprites/`); north is the arch
  three-sliced into a two-tile doorway.
- The Threshold's scene (§9.1) is the `THRESHOLD` parity fixture in
  `tools/tiles/fixtures.mjs`, so the spawn room the world ships is pinned.
- `web/src/scene/scene.ts` exports lowercase names (`validate`, `props`,
  `validState`, `states`, `sprites`, `walls`, `floors`, `svg`); the generated
  parity test pins it to the Gno renderer byte for byte.
- `light=` takes a name and a state too, which §5.1's grammar does not show:
  `light=[NAME ":"] LIGHT ["." STATE] "@" X "," Y` (`light=l2:lantern@9,2`,
  `light=candle.out@3,2`). A light written as `prop=`, or a prop as
  `light=`, is refused with the fix in the message.
- Builders' reference: `scene/v1/README.md` (wave 3) gives the grid, the
  twelve reserved cells and what each exit draws, every wall, floor, sprite
  and state, naming, and sample errors. Before it, the vocabulary was only in
  `sprites_gen.gno`.
- Scene changes cost their player more than text: the world checks each
  change with `scene.ValidState`, which re-parses the room's whole spec.
  After the wave-4 diet a `ValidState` costs 2.1M (one prop) to 4.0M (24
  clauses) on chain, against 4.4–9.0M before. Rooms with state still keep
  their specs short.

## 6. mapsvg/v1

```go
type Node struct {
	Slug, Title string
	X, Y        int  // grid coordinates, may be negative
	Count       int  // active players present
	Listed      bool
	Here        bool // highlight
}
type Edge struct{ From, To string } // slugs

func Map(nodes []Node, edges []Edge) string                     // raw SVG
func Journey(nodes []Node, trail []string, title string) string // raw SVG
```

- `Map`: auto-fit viewBox to the bounding box of nodes (cell 56 px, padding
  one cell); rooms as rounded tiles with the title (truncate 12 chars,
  escaped); edges as lines between centres; `Count > 0` shows dots or a
  number; `Here` gets an accent ring; unlisted rooms are dimmed. ≤ 200 nodes
  (render the 200 nearest the origin, deterministic). Same palette as scene.
- `Journey`: the map faded, plus the trail as a polyline and a marker that
  travels it with `<animateMotion>` (`dur` proportional to length,
  `repeatCount="indefinite"`), with a title caption. Trail ≤ 32 slugs; unknown
  slugs are skipped.
- Deterministic, escapes all text, never panics on any input. Gas: a 30-node
  map ≤ 10M.

**As built (normative):** titles wrap onto at most 2 lines of 12 *columns*
(wide CJK/emoji characters count 2); edges between neighbouring cells are
corridors, any other edge is an animated portal arc; `Count` ≥ 4 shows one pip
plus a number (≤ 999); extra constants `Cell=56, MaxNodes=200, MaxTrail=32,
MaxCoord=4096, MaxSize=800`. mapsvg cleans and escapes all text itself — the
world must pass **raw** titles, slugs and captions (pre-escaping would
double-escape), in a stable order (avl iteration order). Journey adds its own
"N rooms" count, so the title must not include one. Gas: 30-room map ≈ 7.4M.

- Pen lifts (wave 4): an empty step in `trail` lifts the pen. No line joins
  the room before it to the room after it: the path goes on with an `M`
  subpath, and the lantern leaps between the two rooms with no time spent
  on that leg. A lift as the first step, or one that lands back in the room
  the pen left, draws nothing; a trail of only leaps draws no path and
  leaves the lantern in the last room. Empty steps count toward `MaxTrail`.
  Gas: the journey filetest 7.60M → 7.70M (7,704,401).

## 7. templates/v1

Plain value types with a pure `Handle(ctx kit.Ctx) (kit.Reply, bool)` method
(`bool` = "this template handled the command"). No state, no callbacks, no
realm. State lives in the player's flags (`ctx.Flags`) or the room's scene
state (`ctx.Scene`), so rooms built only from templates are **stateless** —
they cost players no storage deposit.

```go
func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	if r, ok := hatch.Handle(ctx); ok { return r }
	if r, ok := riddle.Handle(ctx); ok { return r }
	if r, ok := templates.Walk(ctx); ok { return r }
	return kit.Unknown(ctx)
}
```

Provide:

- `Walk(ctx) (kit.Reply, bool)` — for rooms that declare `go`: handles
  `go <dir>` when `dir` is in `ctx.Exits` by returning `Move`.
- `Door{Exit, Prop, Key, Issuer string; Consume, Shared bool; Locked,
  Unlocked, Opened string}` — gates `go <Exit>` until unlocked with an item of
  kind `Key` (and issuer `Issuer` if set). `Shared`: state in scene
  (`Prop=open`, visible to all); otherwise a per-player flag. `Consume` burns
  the key.
- `ItemGate{Exit, Issuer, Kind, Refuse string}` — `go <Exit>` passes only if
  the player holds a `Kind` item minted by `Issuer` (not consumed). The
  cross-room composition showcase.
- `Container{Prop, Noun string; Contents []kit.Grant; Key, Issuer string;
  Opened, Empty string}` — `open <noun>` / `search <noun>` / `take <x> from
  <noun>`; each player can loot it once (flag).
- `Riddle{Prop, Noun, Question string; Answers []string; Reward kit.Grant;
  Right, Wrong string; Solves bool}` — `read/examine <noun>` shows the question;
  `answer <words>` checks (lowercase, articles and punctuation stripped);
  grants once per player; optional `Solved`.
- `Dialogue{NPC string; Nodes []Node}` with `Node{ID, Text string; Options
  []Option}` and `Option{Key, Text, Next string; Grant kit.Grant; Flag string}`
  — `talk to <npc>` shows the current node; `choose <key>` advances; state in
  a flag.
- `Lock{Name, Noun string; Digits int; Reward kit.Grant; Move string; Solves
  bool; Right, Wrong string}` — `dial/enter <code> on <noun>`; the code is
  per-player: `Code(room, actor, digits)` = first `digits` decimal digits of
  sha256(room + "|" + actor). Also export `func Code(room string, actor
  address, digits int) string` so *another* room can reveal clues for it.
- All player-visible strings have sensible defaults when empty. Every template
  output passes `kit.Validate`. Thorough unit tests per template, including
  "doesn't handle unrelated verbs" and per-player independence.

**As built (normative):**

- Templates print their own reward lines ("You receive the silver
  feather."). The world prints **no** line of its own per minted item (it
  emits the `Grant` event, which clients may toast).
- Scene changes made by templates are always `<Prop>=open` (Door.Shared,
  Container.Prop): only `door`, `trapdoor`, `chest` and `book` have an `open`
  state, so the world's `scene.ValidState` check aborts if a room points one
  at another sprite.
- Gates (`Door`, `ItemGate`, `Lock.Move`) panic on every `go` if their exit
  isn't a valid lowercase exit name (fail closed). They only take effect if
  the room's `Spec.Verbs` includes `go`; such rooms must end their chain with
  `templates.Walk`. Pre-freeze, a gate also fails closed on one of the ten
  abbreviations (`n s e w ne nw se sw u d`; `Exit must be an exit name,
  spelled as the world spells it (north, not n)`): the grammar turns `n`
  into `north` before a room sees it, so a gate on `n` would never match
  and the way would stand open.
- `walk`, `move` and `travel` always mean `go` (§2): `move rug` is `go
  rug`, so a room cannot have a verb `move` (use `push`, `shift` or
  `lift`). The templates' Rules doc says so.
- Flag keys used: `door-<exit>`, `loot-<noun>`, `riddle-<noun>`,
  `talk-<npc>`, `got-<kind>`, `lock-<name>`, plus `Option.Flag`. `talk` and
  `talk-*` are reserved for Dialogue. Keep a room under `kit.MaxFlags` (8).
- `Dialogue` has `const MaxOptions = 5`; talking to one character closes the
  conversation with any other.
- `Code(room, actor, digits)` keeps the `0-9` characters of
  `hex(sha256(room + "|" + actor.String()))`, left to right (JS:
  `hex.replace(/[a-f]/g, '').slice(0, n)`); `MinDigits=3`, `MaxDigits=8`.
- Extra read helpers for describe funcs: `FlagKey()`, `Door.IsOpen`,
  `Lock.IsOpen`, `Container.Looted`, `Riddle.Solved`, `ItemGate.Allows`.
- Handler cost: 0.03–1.2M gas per command per template.
- Verbs (README, Rules): `Spec.Verbs` is what `help` lists and how the
  world words its stock replies; any verb the world does not own reaches
  the handler of a listed room, declared or not (the launch rooms take
  `use`, `lower`, `raise`, a bare number and a bare guess that way). The
  world always answers `look`, `say`, `emote`, `who`, `inventory`, `drop`,
  `give`, `home`, `help` and the @-commands; a handler sees `take` only for
  `take X from Y` or things not on the floor, and `examine` only for things
  that are not items.
- On chain (wave 3, gnodev): using any template loads every template type
  (~1.1M) plus the package block and functions (0.8–1.3M), 2 to 2.4M a
  command. Build a large `Dialogue` in a function (`func warden()
  templates.Dialogue { ... }`), not a package var, which is stored as ~100
  objects that every transaction loads: an 18-node Dialogue costs ~16M a
  talk or choose built by a function, ~18M as a var.
- The world checks every grant's name and note with `kit.Clean`: printable
  ASCII almost free, other text ~2.5k gas a rune, text it must rewrite ~30k
  a byte. Keep item text short (the quest's notes are 39–60 bytes).
- The package documentation (`doc.gno`) and README show the owner as
  `owner(cur)`, the signer with a fallback to the builder's own address
  under `gno test` (§8, §11), and the README links to `doc.gno` by its
  gnoweb `$source` URL (the repository's filetest is not deployed).
- Wave 4: the README's "Telling the room" shows `kit.Reply.Echo`. Templates
  do not echo; a room wraps one to tell its big moments (the README's
  example echoes a `Riddle`'s first right answer). The README also advises
  building anything larger than a door or two in a function rather than a
  package variable, with the launch rooms' measured deposits (§11).

## 8. kittest/v1

A deployable `/p/` package (it must **not** import `testing`) that lets room
authors write transcript tests. It parses; the test loop lives in the room's
`_test.gno` (it calls the world, which `/p/` can't import).

```go
type Step struct {
	Line    int
	Actor   string   // "alice"
	Kind    string   // "do" | "join" | "dig"
	Command string   // for do: the command; for join: the name; for dig: "from dir to back"
	Expect  []string // substrings expected in order in the output
	Panics  string   // non-empty: the call must panic with a message containing this
}

func Parse(script string) []Step
func (s Step) Check(got string) string // "" if ok, else a readable diff
func Addr(name string) address         // deterministic test address for an actor name
```

Script format:

```
# comments and blank lines are ignored
alice> @join alice
alice> look
  == The Threshold ==
bob> @join bob
alice> @dig threshold east study west
alice> go east
  Dusty Study
alice> pull lever
  floor drops away
alice> teleport
  !illegal move
```

Indented lines are expectations for the previous step; `!text` means the step
must panic with `text`. Also write `gno/p/nym-warren001/kittest/v1/README.md`
with the canonical 20-line test loop (using `testing.SetRealm(
testing.NewUserRealm(kittest.Addr(s.Actor)))`, `world.Join`, `world.Dig`,
`world.Do`, and `revive` for panic steps if available in tests — verify).

**As built (normative)** — see `kittest/v1/README.md` for the canonical loop:

- `func (s Step) Check(got string, abort any) string` — `abort` is the value
  `revive` returned for the call (nil if it returned normally); Check covers
  unexpected panics, wrong panic text, a missing expected panic and missing
  or out-of-order output, and every report starts with the script line.
- `Parse` panics with `kittest: line N: <reason>` on a malformed script.
- An actor is a word (`kit.IsWord(name, 20)`, not ending in `_`) **or a
  bech32 address** (lowercased), so a script can act as a room's real owner:
  the owner must `@dig` into a new room before others can reach it.
- `@dig from dir to [back]` (back optional). Indented `#` lines are comments;
  a leading `\` makes an expectation literal.
- Verified on gno v1.8.1: `revive(fn)` returns the raw panic value; it does
  not roll back state; a panic crossing a realm boundary skips the world's
  deferred calls. **Hence the world rule in §9.2: every user entry point
  clears `locked` right after its `IsUserCall` check.**
- Testing rooms (wave 3; README). `gno test` loads packages with no signer,
  so `cur.Previous().Address()` is empty in `init` and `RegisterRoom`
  refuses it (`room owner is not a valid address`). A room uses
  `owner(cur)`: the signer, or under test only a fallback address of the
  builder's own (the launch rooms' `testOwner` is the deploy key). A room
  that another package's tests import starts `init` with `if
  world.RoomOwner(cur.PkgPath()) != "" { return }`, because `gno test`
  shares loaded packages between the packages it tests and `init` can run
  again there (never on chain). To make the deployer another account in a
  room's own tests, call `testing.SetOriginCaller` in a package-var
  initializer, which runs before `init` whatever the file (the portal
  hall's test).
- An in-package test runs as the room's realm and cannot act as the world's
  admin, so the launch rooms' tests, which dig the Threshold's exits as the
  admin, are external packages (`<room>_test`) that dig before their first
  `SetRealm`. A builder's room needs none of that: its owner digs from the
  Threshold, which is open under test. kittest has no directive for
  `SetOpen`; call `world.SetOpen(cross(cur), room, true)` as the owner
  between scripts. The README's "Testing with the launch rooms" chains the
  quest rooms for a builder's test (from the library, since the Threshold
  gives each account one exit) and substitutes `templates.Code` for the
  telescope; verified in scratch. Outside the repository, `gno mod download
  -remote-overrides gno.land=<onyx rpc>` must be run again after every new
  import, test files included.
- Wave 4: the README's "What the others hear" tests an echo with a second
  actor, and its replay under "Earlier here:" for one who walks in later.
  Each launch room's transcript tests its echoes with a bystander. Under
  `gno test` the Threshold is the spawn unless a test calls
  `world.SetSpawn`; the commons' and the observatory's tests do, as the
  launch does.

## 9. The core realm: `gno.land/r/nym-warren001/world/v1`

### 9.1 State

(The layout below is the original plan; §9.7 records what was built.)

All maps are `avl.Tree` (deterministic, lazily loaded). Per-player data stays
small: a Do should write a few hundred bytes at most.

- `rooms`: path → `*room{path, slug, title, blurb, scene, verbs []string,
  owner address, describe DescribeFn, handle VerbFn, exits []exit{dir, to},
  state string, listed, open bool, x, y int, placed bool, floor []uint64,
  log [16]entry ring, visits, uniques, solves, tips int64, firstSolvers
  []string (≤ 10), registered int64}`
- `slugs`: slug → path. Slug = last path segment that isn't `v<digits>`,
  reduced to `[a-z0-9-]`, ≤ 24 chars; on collision append `-2`, `-3`, ….
- `players`: address → `*player{addr, name, room, inv []uint64, joined,
  last int64, commands int64, prog []progress{room, visits int, flags
  []string, solved bool}, trail []string (≤ 32 slugs), resident *resident}`
- `names`: name → address.
- `items`: serial (seqid) → `*item{serial, issuer, kind, name, note, holder
  address, room string /* when on the floor */, minted int64}`.
- `cells`: "x,y" → path (map placement).
- `journal`: ring of 64 world events (register, dig, policy, …) for the
  changelog.
- `admin address` (set in `init(cur realm)` to `cur.Previous().Address()`,
  which is the publishing EOA during addpkg — see ~/gno/docs/resources/
  effective-gno.md), `policy string`, `spawn string`, `successor string`,
  `locked bool` (re-entrancy). Launch rooms use the same idiom for
  `kit.Spec.Owner` in their own `init`.
- A built-in spawn room, **The Threshold**: path = the world's own pkgpath,
  slug `threshold`, owner admin, no handler, `open = true`, placed at (0,0),
  scene (260 bytes, 16 clauses, checked with the renderer):
  `bg=stone;floor=stone;light=torch@2,0;light=t2:torch@9,0;prop=banner@4,0;prop=b2:banner@7,0;prop=signpost@4,3;prop=fountain@7,3;prop=rug@5,5;prop=r2:rug@6,5;prop=plant@0,1;prop=p2:plant@11,1;prop=noticeboard@2,2;prop=barrel@11,6;prop=crate@0,6;light=lantern@9,2`.
  Its title is "The Threshold". As built (wave 4) its blurb is "A wide hall
  of worn stone, warm with torchlight: the crossroads at the heart of the
  Warren. Its doors lead to the first rooms; builders open new ways in from
  the portal hall. Type look to see where you are, 'hello to greet whoever
  is here, and help for everything else." It makes no claim that newcomers
  arrive there and names no room governance could move. In the launch world
  the Threshold is the spawn only until the launch's `SetSpawn("commons")`
  (§15); afterwards newcomers arrive in the commons and `home` leads there.

### 9.2 User functions (MsgCall)

All of these: require `cur.Previous().IsUserCall()` (else panic `warren:
call directly from a wallet`), then set `locked = false` (see §2). "master" =
also refuse when `GetSessionInfo()` says session (as built, one gate,
`wd.user(cur, true, …)`: §9.7 Entry points).

```go
func Join(cur realm, name string) string            // master
func Do(cur realm, command string) string           // session OK
func Dig(cur realm, from, dir, to, back string)     // master
func Undig(cur realm, from, dir string)             // master
func SetOpen(cur realm, room string, open bool)     // master, room owner
func TransferRoom(cur realm, room string, to address) // master, room owner (as built: an offer)
func AcceptRoom(cur realm, room string)             // as built: master, the account offered the room
func Tip(cur realm, room string)                    // master, -send ugnot
func ClaimTips(cur realm, room string)              // master, room owner
func Flag(cur realm, room, reason string)           // joined player
func DeclareResident(cur realm, sessionKey address, kind, model, operator string) // master
func Leave(cur realm)                               // master
```

- `Join`: name `[a-z][a-z0-9_-]{2,15}`, unique, not reserved (`warren admin
  steward system you me all everyone ghost`; as built, a longer list: §9.7);
  one player per address; starts at
  spawn; returns the spawn's `look` output prefixed by a welcome line.
- `Dig`: `from`, `to` are room paths **or slugs**; `dir` canonicalized with
  `grammar.Direction` when it's a direction, else must be `kit.IsWord(dir,
  kit.MaxExitName)`. Allowed if caller owns `from`, or `from.open` and caller
  owns `to` (anyone can open a portal from an open room to their own room;
  as built, one per builder: §9.7).
  `to` must be listed. `from` has ≤ 12 exits and no exit `dir` yet. If `back
  != ""`, caller must own `to` and `to` must not have `back`. Placement: if
  `to` isn't placed, put it at `from` + compass delta (n=(0,-1), s=(0,1),
  e=(1,0), w=(-1,0), diagonals) or, if not a compass dir / occupied, the first
  free cell spiralling out from that target (deterministic ring order).
- `Undig`: caller owns `from`, or `from.open` and caller owns the exit's
  destination.
- `Tip`: only ugnot, amount > 0; forwards the coins from the world's address
  to the room's jar `chain.DerivePkgSubAddr(worldPath, "tips/"+slug)`.
  Subpath segments are `[a-z0-9]([a-z0-9_.-]*[a-z0-9])?`, so slugs must start
  and end with `[a-z0-9]` (trim leading/trailing `-` when deriving them).
  `ClaimTips` pays the jar out to the owner via a sub-realm banker (as
  built: its ugnot only, §9.7).
- `Flag`: reason `kit.Clean(.., 140)`; ≤ 1 flag per account per room (as
  built: by address, so Leave and a new Join do not reset it); keep the last
  32 per room; count them.
- `DeclareResident`: marks the caller's player as a declared AI resident
  (kind `[a-z]{2,16}`, model ≤ 48, operator ≤ 48, sessionKey may be empty).
  One-way (can be updated, not removed — honesty). Everything that player
  says/emotes is labelled `[AI]`; `Ctx.Agent = true`.
- `Leave`: burns the player's items, removes presence and record, frees the
  name. Emits `Leave`.

### 9.3 `Do` pipeline

1. Refuse if locked; require user call; load the player (else panic `warren:
   join first`). `sessionKey, _, _, isSession := runtime.GetSessionInfo()`.
2. `cmd := grammar.Parse(command)`; empty → return a hint. Update
   `player.last`, `commands`.
3. If the player's room no longer exists or is unlisted (and it isn't spawn),
   move them to spawn first and say so.
4. Dispatch:
   - `go <dir>`: if the room's verbs include `go` **and** the room is listed
     and has a handler, ask the handler (verb `go`); otherwise built-in move
     through `dir`. Unknown dir → "You can't go that way."
   - `take X`: if the args contain `from` (`take coin from chest`), or X
     matches no item on this room's floor, fall through to the handler;
     otherwise the built-in picks it up. Held items never satisfy `take`.
   - `examine X`: built-in if X matches a held or floor item, else the
     handler.
   - Item matching uses `grammar.Match` over items **in reach** only (this
     room's floor + the player's inventory).
   - other built-ins (look, say, emote, who, inventory, drop, give, home,
     help, `@source`, `@exits`, `@whoami`) are always the world's; `give` and
     (as built) `drop` are master-only.
   - anything else → the room's handler if it has one and is listed; else
     "Nothing happens."
5. **Invoking foreign code** (handler or describe): build a fresh `kit.Ctx`
   (fresh slices), set `locked = true`, call `h(cross(cur), ctx)`, set
   `locked = false`. Then `kit.Validate(reply, ctx)`; any problem → panic
   `warren: room <slug>: <problem>`. Then check every `Scene` change with
   `scene.ValidState(room.scene, prop, state)` and that the merged flag count
   ≤ `kit.MaxFlags`.
6. **Apply** in this order: lines (each `kit.Clean(.., kit.MaxLineLen)`),
   takes (burn), grants (mint: issuer = room path, serial = seqid; no extra
   output line — rooms announce their own rewards; inventory full (24) → the
   item drops to the floor with one world line saying so; floor full (32) →
   oldest floor item burned),
   flags, scene state, solved (first time: room.solves++, firstSolvers,
   emit `Solved`), then move.
7. **Move** (`enter`): update presence, per-player visits, room visits/uniques,
   trail (≤ 32, no consecutive duplicates), placement unaffected; emit `Enter`;
   output the destination's look (which calls its describe, if any, as foreign
   code with the same lock/validation, ≤ `kit.MaxDescribe` bytes, kept as at
   most 8 lines).
8. Return all lines joined with `\n`.

Built-in output formats (tests pin them):

```
== Dusty Study ==
A cramped study. Dust motes drift in a beam of light.
<describe lines, if any>
Exits: north, down
You see: brass key, old map.
Here: alice, bob [AI].
```

- `look` omits empty "You see"/"Here" lines; "Here" lists active players
  (acted within the last 1800 blocks), self excluded, max 8 + "and N others".
- `say hi` → `You say: hi` (as built, the others in the room see `alice says:
  hi` before the output of their next command, §9.7); `emote
  waves` → `alice waves.`
- `inventory` → `You carry: brass key (key, from Dusty Study), ...` or `You
  carry nothing.`
- `examine brass key` → `brass key — key #7, made by Dusty Study
  (gno.land/r/...). <note>`
- `who` → present players + `N players in the Warren.`
- `help` → built-ins + `This room: pull, read` (its declared verbs; as built,
  five lines and only the verbs that are not built-ins, §9.7).
- `@source` → `This room is gno.land/r/... — read its code at
  <gnoweb>/r/...$source` (gnoweb host from `runtime.ChainID()`: onyx-1 →
  `https://onyx.testnets.gno.land`, gnoland-1 → `https://gno.land`, else the
  path alone).

### 9.4 Code-only functions (called by realms)

```go
type DescribeFn func(cur realm, ctx kit.Ctx) string
type VerbFn func(cur realm, ctx kit.Ctx) kit.Reply

func RegisterRoom(cur realm, spec kit.Spec, describe DescribeFn, handle VerbFn)
func UpdateRoom(cur realm, spec kit.Spec)           // the room itself; owner unchanged
func SetListed(cur realm, room string, listed bool) // policy realm (or admin before a policy exists)
func SetPolicy(cur realm, policy string)            // admin user-call before a policy exists; afterwards only the current policy realm (as built: an offer)
func AcceptPolicy(cur realm)                        // as built: the realm SetPolicy named
func SetSpawn(cur realm, room string)               // admin before policy / policy after
func SetSuccessor(cur realm, path string)           // admin before policy / policy after; once (as built: an offer)
func AcceptSuccessor(cur realm)                     // as built: the world SetSuccessor named
func Handover(cur realm, room string) (DescribeFn, VerbFn) // as built: the accepted successor only
```

- `RegisterRoom`: refuse while locked; `prev := cur.Previous()` must be code,
  not ephemeral, path prefix `gno.land/r/`, not the world itself, not already
  registered. Validate the spec: title `kit.Clean(.., MaxTitle)` containing
  at least one letter or digit (reject invisible-only titles such as
  zero-width or ideographic spaces),
  blurb ≤ MaxBlurb, `scene.Validate(spec.Scene)` (empty scene → a default),
  verbs: ≤ MaxVerbs comma-separated `kit.IsWord(v, MaxVerbLen)`; owner must
  be a valid address (as built: in canonical lower case, and the account that
  signs the registering transaction). `handle` may be nil (scenery room),
  `describe` may be nil.
  New rooms are listed and unplaced (they appear on the map once dug to).
  As built, a room with a handler or describe func registers **unlisted**
  until whoever governs listing has reviewed it (§9.7, Rooms).
- Emit events with `chain.Emit`: `Register(room, slug, owner)`, `Join(name)`,
  `Enter(room, name, from)`, `Say(room, name, text)`, `Emote(...)`,
  `Grant(room, name, serial, kind, item)`, `Solved(room, name)`, `Dig(from,
  dir, to)`, `Tip(room, amount)`, `Listed(room, listed)`, `Leave(name)`
  (as built, more: §9.7).

### 9.5 Reads (non-crossing; free via `vm/qeval`)

```go
func RoomJSON(room string) string     // path or slug; see fields below
func RoomsJSON(page int) string       // directory, 100 rooms a page (as built): slug, path, title, owner, x, y, count, listed, visits, solves
func PlayerJSON(who string) string    // address or name: name, room, inventory (with issuer), solves, trail, resident (as built: + progress)
func WorldJSON() string               // version, spawn, policy, successor, counts
func SceneSVG(room string) string     // raw SVG of the room as ghosts see it
func MapSVG() string                  // as built: the rooms within 5 cells of the spawn
func RoomOwner(room string) address
// Typed reads, for other realms (as built, docs/world-reads.md):
func Solved(addr address, room string) bool        // path or slug; false for a stranger or an unknown room
func Holds(addr address, issuer, kind string) bool // an item of kind minted by the realm at issuer; "" issuer matches nothing
func NameOf(addr address) string                   // "" if addr has not joined
func SolvesOf(addr address) int
```

`RoomJSON` fields (the web client renders the scene itself with the TS port
from these, so they must be complete): `path, slug, title, blurb, owner,
scene, state, verbs[], exits[{dir, to, slug}], x, y, placed, listed, open,
here[{name, agent}]` (active players), `floor[{serial, kind, name, issuer}]`,
`log[{h, name, kind, text}]`, `visits, uniques, solves, tips, firstSolvers[],
flags, registered, jar` (tip-jar address). As built, also `offer` (after
`owner`), and `floor[]` items carry `note`: §9.7.

Hand-rolled JSON with a correct string escaper (quotes, backslash, control
chars as `\u00XX`, and U+2028/U+2029 as `\u2028`/`\u2029`; as built, `<`,
`>` and `&` too). Never return internal pointers or slices.

### 9.6 Limits & budgets

Inventory 24, floor 32, exits per room 12, room log 16, journal 64, flags per
room 32, name 3–16. Gas targets (filetest `// Gas:` goldens): built-in
`look` ≤ 3M, room verb ≤ 5M, move with describe ≤ 6M, `Join` ≤ 5M. Storage:
`Join` ≤ 3 KB, a plain `Do` ≤ 300 B growth. These are budgets in filetest
gas, which counts the VM's work but not the store's I/O or the loading of
code; on chain every one of these operations costs 3 to 4 times more
(§9.7, "On chain", has both columns), so a client's `-gas-wanted` must not
be derived from them.

### 9.7 As built (normative)

Where this section and §9.1–9.6 disagree, this section is the contract (the
code in `gno/r/nym-warren001/world/v1` implements it; the tests pin it).

**State (§9.1).** Sizes were measured on this VM: an avl insertion stores
~2.1 KB (two nodes and their heap items), a struct in a slice ~800 B, a
pointer-to-struct ~1.2 KB, a string in a slice ~60 B + its length. So:

- `rooms` (path → `*room`), `slugs` (slug → path) and `cells` ("x,y" → path)
  are avl trees; builders add to them, players never do.
- Players are **not** in avl trees. The player index (world.gno) keeps two
  hash tables of `shelves` (16; unexported pre-freeze, so it is no part of the API) shelves — `addrKeys[s]`/`addrPlayers[s]`
  (address → `*player`) and `nameKeys[s]` (entries `name + "\x00" +
  address`) — and a counter `nplayer`. A newcomer adds three slice
  elements; `removePlayer` serves `Leave`. All 48 shelves are made, empty,
  in `init` (a loop; ~15 KB paid once by the deployer): a Join that had to
  make its shelves stored ~1 KB more (measured again in wave 4: 3.47 KB for
  the first Joins, against 2.52 KB) and went over the 3 KB budget.
- As built (wave 4), each shelf is the root of a B+ tree whose nodes hold
  at most `shelfCap` (64) keys. A shelf that has never outgrown 64 stays a
  single root laid out as before, so a lookup loads four objects and costs
  what it did; `playerOf`'s hit path adds no check. A root that outgrows
  `shelfCap` splits and keeps only bounds: `addrPlayers[s] = nil` (a leaf
  root's slice is never nil), and a name root's bounds are a name and its
  zero byte, which no entry ends in. Its children go to `counts.kids`
  (`*[2*shelves]any`, nil until the world's first split): index `s` by
  address, `shelves+s` by name. Nodes below a root are `[]any{keys,
  below}`, where `below` is the kids (`[]any`), an address leaf's
  `[]*player`, or nil for a name leaf. They are not structs: one more
  declared type would cost every transaction 67k. Nodes never merge: Leave
  empties slots and keeps the shape. A Join into a node shifts the player
  pointers after its slot, and each shifted player's record is reread and
  rewritten (~90k gas each, bounded by `shelfCap`). Shelf grinding is
  therefore bounded (Known costs).
- `room`: `exits []string`, `to []*room` and `diggers []string` (parallel,
  in dig order; `to[i]` is the room `exits[i]` leads to, held directly so
  that a move never searches the `rooms` tree; `diggers[i]` is the address
  that dug `exits[i]`, see Open rooms; a destination's path is `to[i].path`,
  so the `dests` slice of paths was removed in wave 4, about 380 B an
  exit), `heir address` (the account a pending `TransferRoom` offer names,
  or empty),
  `state []string` of `prop=state` (not a string), `floor []item` (values),
  `log []string` ring of `LogSize` (16) written at `logs % LogSize`, `here
  []string` presence ring, `flaggers []string` (the addresses that have
  flagged the room, sorted; its length is the room's flag count) and
  `flagLog []string` (the last `FlagRing` (32) reports, the newest at
  `(len(flaggers)−1) % FlagRing`), `tips int64` (ugnot ever tipped), plus
  the §9.1 fields. The
  log and presence rings are allocated at full capacity when a room is
  registered (and for the Threshold in `init`), so players never pay for
  them; `flagLog` grows by append from nil, because most rooms are never
  flagged and 32 empty slots would cost the first flagger ~1.2 KB.
  Dig and Undig give all three exit slices fresh arrays. Holding `to` stores
  ~400 B per exit (paid by the digger) and makes every room an exit leads
  to held twice (escaped); it took ~4.4M gas off every move on chain. A Dig
  costs ~0.35M more for each exit the room already has, because a fresh
  array of rooms rewrites every room it references. Spare capacity would
  avoid that, but each empty slot is stored (~60 B), and at Onyx's prices a
  byte of storage (100 ugnot) costs as much as 100k gas.
- Package variables. A change to a plain package variable rewrites the
  whole package block (some 0.8M gas on chain). The variables that commands
  or Join write are therefore held by a second reference, which makes each
  one an object of its own (escaped) where writes stop. One package array,
  `escapes = [...]any{&locked, &counts, &addrPlayers, &addrKeys, &nameKeys,
  &nplayer}`, holds them all; it is never read, and the package block has
  one slot for it. `locked` is set around every call into room code;
  `counts{serials, alive, kids}` holds the item counters (0.8M gas less a
  grant) and the split shelves' children; every Do rewrites the player's
  record. Measured (wave 4): Join −0.36M gas, every command −5.5k. Escaping
  Dig's cells, journal rings and counters separately measured +1.0M on Dig
  and +25k on every command, so Dig still rewrites the package block.
  `spawnAt *room` holds the room at `spawn` (set with it, in `init` and
  `SetSpawn`), so Join and home no longer search the rooms tree (~1.7M
  gas).
- **No item registry.** An `item{serial, issuer, kind, name, note, noun}` is
  a value that lives in exactly one inventory or floor; provenance (issuer =
  room path, serial = seqid) is stamped at mint and travels with it.
  `counts.alive` counts items in existence (mint +1, burn/floor overflow −1, `Leave` −
  the inventory it burns). `noun` is a cached matching hint (see `nounOf`).
- `player`: `inv []item`; progress is `prog []string`, one entry per room
  ever entered, `path + 4-byte big-endian visits + 1 mark byte` (bit 0
  `markSolved`), appended in order (indices never change), with `progFlags
  [][]string` aligned to it (may be shorter) and `cur` = index of the room
  the player stands in. A room counts a unique visitor when a record's
  visits go from 0 to 1, not when the record is made. `at *room` is the
  room the player stands in, held directly rather than by path (rooms are
  never removed): finding it in the `rooms` tree cost every command ~1.4M
  gas on chain, most of it loading the avl package (measured on gnodev:
  `Do look` 10.5M → 9.1M; it stores ~130 B more per player). `heard int`
  is how many entries the log of that room held when the player's last
  command ended (see Do, hearing). `trail`
  starts at the first move (joining writes none); as built (wave 4) it gets
  a `""` step before a room reached by `home` or by the closed-room rescue,
  and if it was empty it is started with the room left; `MaxTrail` (32)
  counts these steps. `seen` =
  height of the player's presence entry; `resident *resident{kind, model,
  operator, session, declared}` (nil unless declared). Visits saturate at
  2^31−1.
- Presence (world.gno: `arrive`, `depart`, `present`): each room keeps a
  ring of at most `hereRing` (32) entries `heightKey(h) + label`, oldest
  first, label = name, or `"+" + name` for a declared AI resident. A
  player's entry is renewed when it is `refreshBlocks` (60) blocks old;
  `DeclareResident` calls `arrive` itself, so the new label shows at once.
  "Active" =
  entry within `ActiveBlocks` (1800: some 1.75 hours at mainnet's ~3.5 s
  blocks, kept long so a quiet world still shows who was about). When the ring is full of active
  players, counts are lower bounds ("and N or more others").
- Log entries are strings: `heightKey(h)`, kind byte (`s` say, `e` emote,
  `v` solved, `r` echo; wave 4), agent byte, name length byte, name, text.
  In an echo entry the name is the player whose command made the room say
  it, only so that they do not hear it back; no reader shows it as the
  speaker, and its agent byte means nothing. Flag reports: `heightKey(h)`,
  name length byte, name, reason.
- **Journal** (world.gno): two rings of strings, both made in `init`:
  `journal`, the last `JournalSize` (64) changes to the world's shape
  (`Register, Dig, Undig, Transfer`, which any builder makes), and
  `rulings`, the last `RulingsSize` (16) acts of government (`Listed,
  PolicyOffer, Policy, Spawn, SuccessorOffer, Successor`, which only
  governance makes). Kept apart so that a builder digging and undigging
  between two rooms of their own cannot push an unlisting or a change of
  policy out of sight (they could, with one ring of 64). An entry is
  `heightKey(h)`, a 4-byte big-endian sequence number shared by both rings,
  the type, then `"\x1f" + key + "\x1f" + value` per attribute; `changes()`
  merges the two rings back in write order by that number. Every event
  goes through `event(typ, attrs...)`, which emits it and journals those
  types — the world's shape and government, never what players do by
  playing (a player's command never writes the journal). Journaled
  attributes are paths, slugs, exit names, addresses and booleans, which
  cannot contain `\x1f`.

**Code shape (gas, waves 3 and 4).** On gno.land every package-level
function is a stored object, loaded on its first call in a transaction
(~70k gas); methods are stored with their type, and every type a package
declares loads with it (~13.5k gas a method, on every transaction). A
helper is cheaper as a method once more than about a fifth of transactions
call it. So the world's hot helpers are methods: of `*turn`, `*room` or
`*player` where they act on one (`t.lookLines(cur, r)`, `r.heard(p, n,
h)`), otherwise of the zero-size type `core` through the constant `wd`
(`wd.user(cur, true, false)`, `wd.join(xs, ", ")`). Measured in wave 3:
−0.5M gas a look, −1M a move. grammar does the same for the helpers Parse
calls (type `lexer`, constant `lex`; −0.4M a command).

As built (wave 4), the world is four files: `world.gno` (Join, Do and
everything they call: the player index, presence, hearing, the journal),
`build.gno` (builders, owners, governance: `govern`, `slugOf`), `reads.gno`
(the JSON reads) and `render.gno` (Render and its closures). Measured on
gnodev: each file block whose code runs costs about 70k gas; each package
function is a package-block slot (about 300 B) plus a stored FuncValue
(about 530 B of deposit) and about 70k when first called; each method
costs about 13.5k gas on every transaction. So a helper used by one
function is a closure or written out where it is used (`addExit` in Dig,
the flag write in Flag, `nearest` in `unknownVerb`, `fileIn` in
`addPlayer`), and rarely used helpers stay functions. Merging the files and
these closures (wave 4, measured before and after the merge): a look 7.48M
→ 6.70M gas, a move 9.12M → 8.14M, a Join 9.69M → 8.26M, the deployment
146 KB → 118 KB (launched with tests: 144,711 → 117,274 B; wave 3's world
stored 201,182 B).
Other measured costs (the gas profile): a write is 24k + 14 gas a byte (+3 a
byte of encoding), plus ~248k when the object is escaped; the world's
package block costs ~1M to read on every transaction and ~1.2M to rewrite;
each package variable read ~64k and each file block whose code runs ~73k;
all of a package's types load with it. Filetest gas counts none of this, so
it does not predict on-chain gas (Budgets, On chain).

**Entry points (§9.2, §9.3 step 1).** One gate: `wd.user(cur, master,
coins)` (world.gno). It requires `cur.Previous().IsUserCall()`, clears a
stale `locked` (written only when set), refuses coins unless `coins` is
true (only `Tip` passes true), and then, if `master` is true, refuses a
session key (`runtime.GetSessionInfo`). A user call is always the
outermost frame, so "refuse if locked" is replaced by "clear the lock": a
lock seen there can only be left over from an aborted call (tests'
`revive`). `Do` passes master false and refuses `give` and `drop` itself
when the turn is a session's; `Flag` passes master false too. Code-only
entry points (`RegisterRoom`, `UpdateRoom`, `AcceptPolicy`,
`AcceptSuccessor`, and `govern` when the policy realm calls) refuse while
`locked` is set, written out where each checks. Room code runs with
`locked` set around `r.handle(cross(cur), ctx)` and `r.describe(cross(cur),
ctx)`, written out in `callRoom` and `lookLines`; a contract breach panics
`warren: room <slug>: <problem>`. Panic texts all start `warren: ` (`call directly from a wallet`,
`join first`, `a session key cannot do this; sign with your main key`,
`refused while a room's code is running`, `room <slug>: <problem>` for
contract violations, `only the owner of <slug> can do this`, `no room
"<ref>"`). Rooms are named by path or slug everywhere.

**Owners, coins and players (§9.2).** A room's owner is an address the world
keeps (from `Spec.Owner`, which must be the account that signs the
registration, and changed only by a transfer the new owner accepts,
`TransferRoom` then `AcceptRoom`); owning needs no player.
Every address the world is handed (`Spec.Owner`, `TransferRoom`'s `to`,
`DeclareResident`'s `sessionKey`) must be valid **and in canonical lower
case** (`validAddr`): `address.IsValid` also accepts the upper-case bech32
spelling, which no wallet signs as, so an owner given that way could never
act and its tips would be stuck. Gates: `SetOpen`, `TransferRoom`,
`ClaimTips` = user call + master + owner; `AcceptRoom` = user call + master
+ the account offered the room; `Tip` = user call + master
(anyone, joined or not); `Flag` = user call + joined (a session key may
flag); `DeclareResident`, `Leave` = user call + joined + master. Every user entry point but `Tip` refuses coins
attached to the call (`this call takes no coins; only Tip does`): they
would land at the world's address, which nothing pays out, and the abort
returns them (~15k gas a call).

- `SetOpen(room, open)`: emits `Open(room, open)` (the field is written only
  when it changes).
- `TransferRoom(room, to)` is an **offer**: `to` must be a valid address
  (`"<to>" is not a valid address`); the room's `heir` becomes `to`, the
  owner does not change, and `Offer(room, from, to)` is emitted (not
  journaled). A new offer replaces the last; an offer to the owner's own
  address withdraws a pending one (`to` empty in the event), and is
  refused when none is pending (`<slug> is already yours`).
- `AcceptRoom(room)`: the caller must be the room's `heir` (`<slug> has not
  been offered to you`); the caller becomes the owner, `heir` is cleared,
  and `Transfer(room, from, to)` is emitted and journaled. Two signatures,
  because the owner is shown everywhere as the room's author: in one step
  a builder could put a room, and any words its realm later sets with
  `UpdateRoom`, in the name of someone who never agreed (the framing that
  `RegisterRoom`'s signer check refuses). The new owner must be able to
  sign wallet calls to dig or claim.
- Tip jars: `jar(r) = chain.DerivePkgSubAddr(self, "tips/" + slug)`. A slug
  is `[a-z0-9-]` with a letter or digit at both ends (collision suffixes
  included), which is exactly a legal sub-path segment on v1.8.1 (`[a-z0-9]
  ([a-z0-9_.-]* [a-z0-9])?`), and slugs never change; `TestJarPaths` pins it.
- `Tip(room)`: `unsafe.OriginSend()` must be exactly one coin, `ugnot`,
  amount > 0 (`a tip is ugnot attached to the call, e.g. -send
  1000000ugnot`); a RealmSend banker on the world's `cur` forwards that
  amount from the world's address to the jar. Any registered room, listed
  or not. `r.tips += amount`; emits `Tip(room, amount)` with amount as
  `"<n>ugnot"`. The world keeps no balance of its own: the jar is the
  ledger.
- `ClaimTips(room)`: `cur.Sub("tips/"+slug)` (on `ClaimTips`'s own `cur`),
  RealmSend banker on that sub-identity, pays the jar's **ugnot only**
  (`GetCoin(jar, "ugnot")`) to the owner; no ugnot → `the tip jar of
  <slug> is empty`; emits `Claim(room, to, amount)` with amount as
  `"<n>ugnot"`. Coins of other denominations stay in the jar: any realm can
  issue coins of its own to any address, and a claim that paid out every
  coin failed for good once a stranger had sent some eighty one-unit
  denominations (the `Claim` amount passed the chain's 4096-byte event
  attribute limit; `attack_dust`). `tips` keeps counting tips ever given,
  not the jar.
- `Flag(room, reason)`: reason `kit.Clean(.., 140)`, may be empty; once per
  **account** per room (`you have already flagged <slug>`), checked by a
  binary search of the room's sorted `flaggers`, so it holds after the
  report has left the room's ring and after `Leave` and a new `Join` (a mark
  in the player's record did not: one account could flag, leave, rejoin and
  flag again, pushing honest reports out of the ring). The flagger pays for
  their address (~60 B; ~0.8 KB for the first flag of a room, which makes
  both slices). Report into `flagLog`; emits `Flag(room, name)`.
- `DeclareResident(sessionKey, kind, model, operator)`: kind `[a-z]{2,16}`
  (`a resident kind is 2 to 16 of a-z, such as llm or bot`); model and
  operator ≤ 48 bytes (`model and operator are at most 48 bytes`), then
  cleaned, may be empty; sessionKey empty or a canonical address. The
  session key is self-asserted (nothing proves the player holds it), so
  clients must label it as declared, not verified. First declaration:
  `resident` with `declared` = height, presence refreshed at once so the
  label is `+name`. Later declarations update kind/model/operator/session in
  place and keep `declared`; there is no way to withdraw one (only `Leave`
  removes it, with the player). Emits `Resident(name, kind)`.
- `Leave()`: departs the room the player stands in, `counts.alive -=
  len(inv)` (the items are burned), `removePlayer` (name free at once),
  emits `Leave(name)`. Stays: rooms the address owns (it can still dig,
  transfer, claim), items it gave or dropped, its name in room logs, first
  solvers and the journal, and its flags (`flaggers` holds the address).
  A room lists a name among its first solvers once, so an account that
  leaves, rejoins and solves again cannot fill the list (its `solves`
  count, like `uniques`, counts players, and a rejoined account is a new
  player). The freed bytes are refunded by the chain to
  the leaver (the message's signer), or to the storage fee collector on a
  network that restricts ugnot (neither Onyx nor mainnet does today). The
  address may join again as a newcomer.

**Governance (§9.4).** One gate, `govern(cur)`: while `policy == ""`, the
caller must be a user call from `admin` (the account that ran `init`), with
the main key (`only the admin, from a wallet, can do this until a policy
realm is set`; it calls `wd.user(cur, true, false)`, so a stale lock is
cleared); once a policy is set, it refuses while `locked` is set and the
caller must be code whose path is `policy`
(`only the policy realm <policy> can do this`). The admin keeps no power
once a policy realm has accepted (it still owns the Threshold).

Handing over takes two steps, an offer and the named realm's acceptance:
there is no way back to the admin and only one successor, so a mistyped
path, or one in a namespace someone else can deploy to, must not take
effect alone. The named realm proves it exists and means it by calling
back.

- `SetListed(room, listed)`: refuses to unlist the spawn (`the spawn room
  cannot be unlisted; set another spawn first`); no change → no write, no
  event; else emits and journals `Listed(room, listed)`. Unlisting also
  takes the room off the map: its cell is freed (`placed` false, x/y 0), so
  a room unlisted for abuse does not keep a cell next to the spawn; listed
  again, it returns to the map when an exit is next dug into it. An
  unlisted room's words are withheld from every page and command (see
  Render and Do).
- `SetPolicy(path)`: an **offer**. `path` must be under `gno.land/r/`, of
  `[a-z0-9_./-]`, ≤ 256 bytes, no `//`, no trailing `/` (`"<path>" is not a
  realm path under gno.land/r/`), and not the world (`that is this world`);
  `""` withdraws the offer. Sets `offeredPolicy`; emits and journals
  `PolicyOffer(policy)`. A new offer replaces the last; the admin (or the
  current policy) governs until the named realm accepts.
- `AcceptPolicy()`: refused while `locked` is set; the caller must be code whose path
  is `offeredPolicy` (`only the realm SetPolicy named can accept
  governance`). It becomes `policy`, the offer is cleared; emits and
  journals `Policy(policy)`. The current policy may offer governance on to
  another the same way.
- `SetSpawn(room)`: the room must be listed (`the spawn must be a listed
  room`); players already in the Warren stay where they are. Sets `spawn`
  and `spawnAt`. Emits and journals `Spawn(room)`. The launch calls it once,
  as the admin, to make the commons the spawn (§15).
- `SetSuccessor(path)`: an **offer**, refused once a successor has accepted
  (`the successor is already set, to <path>`); under `kit.WorldPrefix`
  (rooms answer only to Warren worlds), same shape rules, `""` withdraws.
  Sets `offeredSuccessor`; emits and journals `SuccessorOffer(successor)`.
- `AcceptSuccessor()`: refused while `locked` is set; the caller must be code whose
  path is `offeredSuccessor` (`only the world SetSuccessor named can
  accept`); sets `successor` once, clears the offer; emits and journals
  `Successor(successor)`.
- **After acceptance the world stands still.** Every entry point that would
  change play refuses with `warren: the Warren has moved to <successor>`
  plus a hint: `Join` (`: join there`), `RegisterRoom` (`: register
  there`), `UpdateRoom`, `Dig`, `Undig`, `SetOpen`, `Flag` and
  `DeclareResident`. `Do` does not panic: it answers `The Warren has moved to
  <successor>: play on there. This world keeps its pages and records, and
  takes no more commands.` and changes nothing (no command counted, no
  presence touched). What still works: `Leave` (the Join deposit comes
  back), `Tip`, `ClaimTips`, `TransferRoom`/`AcceptRoom`, governance
  (`SetListed`, `SetSpawn`, policy offers), every read and every page. The
  home page opens with a `> [!NOTE] The Warren has moved` callout linking
  the successor.
- `Handover(room)`: refused while `locked`; the caller must be code whose
  path is the accepted `successor` (`only the successor world can take a
  room's code`; refused for everyone before acceptance). Returns the room's
  registered `describe` and `handle` funcs (nil for scenery), so the
  successor can register rooms without their owners redeploying: a room's
  handler checks `ctx.World` against the world that calls it, so it answers
  the successor only when the room was written for any `kit.WorldPrefix`
  world. Rooms, players and records are carried by the JSON reads
  (`RoomJSON`, `PlayerJSON` with `progress`, `JournalJSON`). The attack
  suite's `TestSuccession` drives the whole path: offer, accept, Handover,
  the successor calling the study's handler, and every refusal above.
- Testing note: under `gno test` and filetests the admin is the empty
  address, which `testing.SetRealm` cannot set, so a test acts as the admin
  only before its first `SetRealm` (`govern_test.gno` splits its steps
  across test functions for that reason; that the admin is out once a
  policy accepts is `TestPolicyRealm` in the attack suite, where the policy
  realm accepts through its own function without a `SetRealm`), and the
  setters have no filetest goldens (measured in throwaway tests:
  0.08–0.31M gas each).

**Do (§9.3).** As specified, plus:

- Empty command → `Type a command: look, n/s/e/w to walk, 'hello to talk, or
  help.` A player standing in a missing or unreachable room (unlisted and
  not spawn) is moved to spawn first with `The way you came has closed
  behind you. You find yourself in <spawn title>.` As built (wave 4) that
  rescue is a lift: the trail gets a `""` step before the spawn (State,
  player), which the journey draws as a pen lift (§6).
- **Hearing.** A command's output starts with what the others in the
  player's room said and did since that player's last command, oldest
  first, at most `maxHeard` (4) of the newest log entries no older than
  `ActiveBlocks`, the player's own excepted: `bob says: hi`, `bob waves.`,
  `bob solved Dusty Study.` (the room's title, so the line reads true
  anywhere; `[AI]` after a declared resident's name), `bob gives the silver
  feather to alice.` A player who walks into a room (a move, `home`,
  `Join`) sees its look, then `Earlier here:` and its last such lines
  (wave 3 replayed them unmarked, which read as if they were happening now).
  As built (wave 4), a room's echoes (`kit.Reply.Echo`) are heard by the
  others in the room as `» <text>`, never by the player who set them off,
  and appear in `Earlier here:` replays too. No line from a player (it
  starts with their name) or from the world starts with `» `, so an echo
  cannot pass for either. An echo is written before any `Move` in the same
  reply, into the room whose handler ran; when a reply has echoes, the
  world does not translate it as `kit.Unknown`'s. The ghost page's room log
  shows `» *text*`, escaped (§10). Echoes emit no chain event; the room's
  log is the record. One number per player, `heard` (the room's
  `logs` count when their last command ended), makes a quiet room cost
  nothing: the log is read only when the count has moved. Without this,
  two players in one room never saw each other speak (a command's output
  is all a player sees).
- `look <args>` (and `look at <args>`) is `examine <args>`, except `look
  around`, `look here` and `look room`, which are `look`.
- `go` with no args → `Go where?`; an exit whose destination is gone or
  unreachable → `That way is closed.`
- `examine X`: built-in when X matches an item in reach (inventory first,
  then floor), else the handler, else `You see nothing special.`
- Choosing among several items a command mentions (`pick`, for examine,
  take, drop and give): items are told apart only by what a command can
  say, the name as the parser reads it (`readName`: lowercased, trailing
  `.,!?;:` and articles dropped) and the kind. Items that read the same are
  the same to pick from, and the first will do (otherwise a room could make
  a player's own item unusable by granting lookalikes such as `Silver
  Feather` and `silver feather!`). Else the command narrows the choice: to
  the items whose name it says exactly, else whose kind it says exactly,
  else whose name then kind it says (`drop silver feather quill`); a
  leading `my` is ignored. If several readings remain: `Which do you mean:
  the A, the B or the C?`, where options whose names read the same carry
  their kind (`the silver feather (feather) or the silver feather
  (quill)`). Every item stays within reach: the one whose name-and-kind is
  longest can always be named alone, and, once dropped, the next can.
- `take X`: as specified; no handler → `You don't see that here.`; full
  hands → `Your hands are full.`
- `drop X` is master-only, like give (`a session key cannot do this; sign
  with your main key`): anyone in the room may take what lies on the floor,
  so a session key that could drop could give away what the account holds.
- `give X to <name>` (master): the recipient must be in the same room;
  `There is nobody called <name> here.`, `You already have it.`,
  `<name>'s hands are full.`, success `You give the X to <name>.` The world
  also writes `<giver> gives the X to <name>` to the room's log as an emote
  (~60 B), so the recipient, and anyone else there, hears it with their
  next command.
- `who` → `Here: just you.` or `Here: you, a, b.`, then `N players in the
  Warren.`; `emote waves` → `alice waves.` (a full stop is added unless the
  text ends a sentence). `give` without a recipient → `Give what to whom?
  Try: give <thing> to <player>.`
- `inventory` → `You carry: silver feather (feather, from Dusty Study).`
- `look`: `Exits: none` when there are none (never omitted); `You see:`
  lists floor items by name; `Here:` as §9.3.
- `help` → five lines, `Move: n, s, e, w, ne, nw, se, sw, u, d, in, out (or
  go <exit>); home takes you back to where newcomers arrive.`, `Look: look, examine
  <thing>, inventory (or i), who.`, `Talk: 'words to speak, :action to emote
  (or say <words>, emote <action>).`, `Things: take <thing>, drop <thing>,
  give <thing> to <player>.`, `World: @exits (where each exit leads),
  @source (this room's code), @whoami.`; then, when the room is listed and
  has a handler, `This room: <verbs>.` with its declared verbs that are not
  built-ins (`grammar.Builtin`), if any.
- `home` → back to the spawn (`spawnAt`), where newcomers arrive, from
  wherever: the player's trail gets a `""` step (a pen lift) and they see
  the spawn's arrival lines (look, then `Earlier here:`). At the spawn it
  is a look.
- **Unknown verbs and kit.Unknown.** A verb neither the world nor the room
  handles (no handler, or not listed) → `"<verb>" is not a command here.
  Type help to see what you can do.` (§9.3 step 4's "Nothing happens." is
  gone: it misled players). When a handler answers with exactly
  `kit.Unknown`'s reply (the one line `You can't <verb> here.` and nothing
  else), the world answers in its own voice instead: `go` → `You can't go
  that way.`; `examine` → `You see nothing special.`; `take` → `You already
  have the X.` when the args name a held item, else `You don't see that
  here.`; a verb the room did not declare → the unknown-verb line above; a
  declared verb without args → `<Verb> what?`; with args → `You can't <verb>
  that here.` (kit is frozen, so the world translates its stock reply.)
- **Did you mean (wave 4).** `unknownVerb(t, verb)` holds a closure that
  allows exactly one edit: a byte inserted, deleted or replaced, or two
  neighbouring bytes swapped. When the verb is one edit from a word that
  works here, the answer is `"<verb>" is not a command here. Did you mean
  <word>?`. Order: the declared verbs of the room, when it is listed and
  has a handler; then the 12 built-ins (look go say emote who inventory
  examine take drop give home help); then exit names, suggested as `go
  <exit>` (an exit name typed as a verb also suggests `go <exit>`).
  Otherwise the `Type help to see what you can do.` line. @-commands:
  `Unknown command @x. Did you mean @exits?` among `@exits`, `@source` and
  `@whoami`, else `Unknown command @x. Try help.` Cost: ~15k gas a word, at
  most `kit.MaxVerbs` + 12 + `MaxExits` words, paid only on that answer
  (measured on gnodev: +0.3M for an unknown verb at the Threshold, +0.35M
  in a room with verbs; in the rehearsal a typo cost 6.3M to 10.6M in all,
  the higher figures where the room's handler ran first). It lives in the
  world, not grammar (§4).
- `@exits` → one line per exit, `dir → Title (slug)`, or for an unreachable
  destination `dir → <slug> (unlisted), closed`, or `There are no exits.`;
  `@whoami` → name, address, room,
  and whether the command was signed with a session key; any other
  `@word` → `Unknown command @word. Try help.` (or a did-you-mean, above).
- Handler and describe output: reply lines and describe lines are
  `kit.Clean`ed (fast paths skip text that is already clean: `plain`, one
  native `markdown.MatchCharsetN` call for printable ASCII; then `tidy`, a
  rune loop that only looks, ~2.5k gas a rune, for other text; rebuilding
  the string costs ~30k gas a byte, so a 183-byte reply line with one em
  dash costs ~0.5M, not ~5.4M; on chain `climb` refused went from 21.9M to
  12.2M);
  empty lines are dropped. A line break inside a reply line becomes a space
  (as in a blurb) before cleaning; a describe is split into lines on line
  breaks. U+2028 and U+2029 (which `kit.Clean` keeps, and which a client
  may show as a line break) become spaces wherever the world cleans text
  (`clean`, via `oneLine`: titles, blurbs, reply and describe lines, item
  names and notes, say and emote text), so a room cannot fake a line of
  world output inside one of its own. A describe longer than `kit.MaxDescribe` aborts
  (`describe returned more than 1024 bytes`); describe is called only for
  listed rooms.
- Items a command names (`ctx.Items`) are matched over the inventory only;
  `kit.Validate` is run against the world's own exits and that list, never
  the ctx the room saw. The merged flag count is checked against
  `kit.MaxFlags` (`more than 8 flags for one player`). On top of
  `kit.Validate`, a grant whose kind is an article (`a`, `an`, `the`) is a
  violation (`bad item kind "the"`): the parser drops articles from every
  command, so such an item could never be named, and would fill a slot for
  good. Any other kind is always nameable (`drop <kind>`).
- Rewards: inventory full → `Your hands are full: the X falls to the
  floor.`; floor full → the oldest floor item is burned.

**Rooms (§9.4).** `RegisterRoom` refuses: a user or ephemeral (`/e/`)
caller, a path not under `gno.land/r/`, a sub-realm (`#` in the path), the
world itself, a path already registered, an invalid owner, and a bad spec.
Spec checks: title `kit.Clean(.., MaxTitle)` with a letter or digit;
blurb ≤ `MaxBlurb` bytes (newlines become spaces, then `kit.Clean`); scene
`scene.Validate` (empty → `bg=stone;floor=wood;light=torch@2,0;light=t2:torch@9,0`);
verbs comma-separated, trimmed, `kit.IsWord(v, MaxVerbLen)`, duplicates
dropped, ≤ `MaxVerbs`. The owner must be a canonical address (`room owner
is not a valid address`) and the account that signs the registering
transaction, `unsafe.OriginCaller()` (`a room's owner must be the account
that signs its registration; hand it on with TransferRoom`): a room that
registers from `init` is owned by its deployer, and no realm can put a
room in someone else's name. The origin is empty only where there is no
transaction (gno test's package loading), where the check is skipped; on
chain every transaction has a signer. A user who signs a call into a
stranger's realm can still be made the owner of a room it registers then:
ownership attests a signature, not intent. `UpdateRoom` keeps the owner
and clears the scene state when the scene changes.

**Listing review.** A room with a handler or a describe func registers
**unlisted**: its code runs in its visitors' transactions under its own
authority, the storage deposit for whatever it writes to its own realm is
charged to the visitor, and the chain refunds a deposit to whoever signs
the transaction that frees the bytes, so a room's owner can make visitors
pay and then take the money (Known costs). Nothing in interrealm v2 lets
the world call code read-only, so the world runs no room code that whoever
governs listing (the policy realm, or before one the admin) has not read
and listed with `SetListed`. Unlisted, it cannot be dug into, so nobody
walks in. A scenery room (neither func) has no code to run and is listed
at once. The one exception is a world whose admin is the empty address,
which no account can sign as and so nobody could ever list a room: there
every room is listed at once. Only `gno test` makes such a world (filetests
and test functions run with the empty admin), so the tests exercise the
gate only through a policy realm (`TestPolicyRealm`); on gnodev a room with
code registered under a real admin was unlisted, `Dig` into it refused
(`<slug> is not listed`), a stranger's `SetListed` refused and the admin's
accepted. Wave 3 must therefore list the launch rooms (admin or policy)
before digging them in. `Register` carries `listed`.

Events as §9.4 plus `Update(room)`, `Undig(from, dir, to)`, `Open(room,
open)`, `Offer(room, from, to)`, `Transfer(room, from, to)`, `Claim(room,
to, amount)`, `Flag(room, name)`, `Resident(name, kind)`, `PolicyOffer
(policy)`, `Policy(policy)`, `SuccessorOffer(successor)`,
`Successor(successor)`, `Spawn(room)`; `Register(room, slug, owner,
listed)`.

**Open rooms (§9.2).** Someone who does not own an open room may dig one
exit from it: an exit counts as theirs when they dug it (`diggers[i]`,
whoever owns its destination now), and a second is refused (`you already
have an exit from <slug>; an open room gives each builder one`), checked
after the exit-name and twelve-exit checks. Otherwise one account could
take all twelve exits of the spawn for its own rooms and leave no way in
for anyone else; counting exits by who owns where they lead (the first
fix) let a builder dig, hand the room on and dig again (`attack_spawnexits`
pins both). The owner of the open room is not limited. `Undig` rights are
unchanged: the owner of the open room, or the owner of the exit's
destination; undigging frees the digger's slot.

**Slugs, names and placement (§9.1, §9.2).** Slug: last path segment that is not
`v<digits>`, lowercased, runs of `-`, `_`, `.` become one `-`, other bytes
dropped, no dash at either end, ≤ 24 bytes, `room` if empty; collisions get
`-2`, `-3`, … (the base is trimmed to fit). One function, `slugOf(path)`
(build.gno), does all of it. The launch rooms' slugs (`commons, library,
tinker, observatory, portalhall`) are reserved by a rule in code, not by
entries in the `slugs` tree: each is free only for
`<namespace>/rooms/<name>/v1` (§1), the namespace being the world's path
up to its last `/world/`, where nobody else can deploy. A stranger who
deploys a realm named `commons` first gets `commons-2`, not the official
room's slug (on gnodev a test realm at `.../library/v1` got `library-2`).
Until wave 4 the five slugs were filed in `init`; the rule saves about
12.5 KB of deployment, and each launch room's `RegisterRoom` now files its
own slug entry, at its deployer's deposit (§15). Reserved player names
(pre-freeze): the exact names `all, commons, everyone, ghost, library, me,
mod, moderator, observatory, policy, portalhall, threshold, tinker, world,
you` (sorted, binary-searched), and every name that **begins** with
`admin`, `warren`, `warden`, `system`, `steward` or `official` (so
`warden2`, `warren-hq` and `official_x` are reserved too; `wardrobe` and
`badminton` are not) — words that would let a player speak, in a room's
log or a look, as the world, its government or a launch room. The prefix
test is inline byte-slice comparisons, not `strings.HasPrefix` (interpreted
calls cost ~50k gas a Join; the inline test ~10k). Placement (`place`,
build.gno) tries the compass cell, then searches rings 1 to 4 around the
target cell (a literal loop bound), each read row by row from its top-left
corner; a room that finds no free cell stays unplaced.

**Reads (§9.5).** `RoomsJSON(page)` lists `RoomsPage` (100) rooms a page
in path order (page < 1 reads as 1; past the end `[]`); a room costs ~370k
gas to list, so a whole directory would pass the query gas limit near 8k
rooms. `MapSVG()` draws the rooms within 5 cells (`mapRadius`) of the
spawn's cell, looked up cell by cell (≤ 121 rooms, whatever the world's
size), the same map as Render's home page. `RoomJSON` adds `hereCount` (active players the ring
knows), `hereMore` (the ring is full of active players), `handler` and
`describe` (booleans) and `offer` (after `owner`: the address a pending
`TransferRoom` names, or `""`); `here` lists at most 32 players, newest
first; `exits[]` is `{dir, to, slug}`; `floor[]` is `{serial, kind, name,
note, issuer}` (so a client can show what examine would); unknown rooms and
players read as `null`. The reads report an unlisted room as it is, title,
blurb and log included, with `listed: false`, for whoever governs listing;
a client that shows rooms to players must withhold an unlisted room's
words as Render does.
`RoomJSON` `log[]` entries are `{h, name, kind, text, agent}` with kind
`say|emote|solved|echo`. An echo entry (wave 4) is `{h, name: "", kind:
"echo", text, agent: false, by: <actor name>}`; `by` appears only on echoes
(additive), so a client can hide a viewer's own echoes as the world does.
`PlayerJSON` fields: `name, address, room, slug, inventory[{serial, kind,
name, note, issuer}], solves, trail[], lifts[], resident, joined, last,
commands`; `resident` is `null` or `{kind, model, operator, session,
declared}`. `trail` lists rooms only, oldest first (the internal `""`
steps are left out); `lifts` (wave 4, additive) gives the indices in
`trail` of the rooms the player was carried to (`home`, or moved out of a
room that closed), where no line leads. `progress` (pre-freeze, additive,
last) is the player's record in every room they have entered, oldest first:
`[{room, visits, solved, flags[]}]` with `room` a path and `flags` the
room's `name=value` flags for this player, so a successor world (or any
client) can carry a player's state on without the rooms' help.
`WorldJSON` fields: `version, path, admin, spawn, policy, successor,
offeredPolicy, offeredSuccessor, rooms, players, items, height`. Two more
reads: `JournalJSON()` → `[{h, type, attrs{...}}]`, both journal rings
merged, oldest first (attribute values are strings), and
`FlagsJSON(room)` → `[{h, name, reason}]`, the room's last 32 reports
oldest first (`null` for an unknown room; `RoomJSON.flags` is the total).
`jstr` escapes `"`, `\`, control characters as `\u00XX`, U+2028/U+2029,
and `<`, `>`, `&` as `\u003c`, `\u003e`, `\u0026` (so a room's
`</script>` stays text even in JSON a client inlines in a page), and turns
invalid UTF-8 into `\ufffd`.

**Budgets (§9.6), measured** by the `z_gas_*` goldens, which live in
`gno/p/nym-warren001/worldgas/v1/filetests/` (with the `z_render_*` ones;
the package holds no code and is never deployed). They moved out of the
world's directory in wave 3: `gno test` runs packages in path order on
parallel workers that each keep one store, and an earlier package that
imported a room (the attack suite, a room's tests) left it registered in
that worker's world, so the world's goldens failed in whole-suite runs. A
`/p/` path sorts after the other `/p/` packages and before every realm, so
the worker that runs these always starts from a world nothing has touched,
under any `-p`. Filetest
gas excludes the store's I/O gas (on chain: 59k per object read + 17/byte,
24k per object write + 14/byte) and the loading of code, so on-chain costs
are 3 to 4 times higher (next table).

| Operation (filetest delta, wave-4 goldens) | Gas | Budget | Storage | Budget |
|---|---|---|---|---|
| First `Join` (`join`) | 1.64M | 5M | 2524 B | 3 KB |
| Second `Join` (`join2` − `join`) | 0.71M | 5M | 2498 B | 3 KB |
| Steady `Join` (`crowd33` − `crowd32`) | 1.63M | 5M | 2461 B | 3 KB |
| Built-in `look` (`look` − `join`) | 0.39M | 3M | +18 B | 300 B |
| First `say` (`say` − `join`) | 0.90M | — | +92 B | 300 B |
| Later `say` (`say2` − `say`) | 0.72M | — | +57 B | 300 B |
| Move into a room with describe (`move` − `base`) | 1.08M | 6M | +612 B (first visit) | — |
| Room verb changing scene state (`verb` − `move`) | 2.20M | 5M | +457 B (first state) | — |
| Room verb, no change (`read` − `move`) | 0.84M | 5M | 0 B | 300 B |
| Verb granting an item, a flag and the solve (`answer` − `read`) | 1.92M | 5M | +2383 B | — |
| `Leave` (`leave` − `join`) | 0.27M | — | −2228 B (refunded) | — |
| `DeclareResident` (`resident` − `join`) | 0.21M | — | +1019 B | — |
| First `Flag` of a room (`flag` − `join`) | 0.32M | — | +823 B | — |
| Later `Flag` (see `z_gas_flag2`) | 0.22M | — | +198 B | — |
| One-way `Dig` (`dig` − `join`) | 0.79M | — | +3546 B | — |
| Two-way `Dig` (`dig2` − `join`) | 0.92M | — | +5012 B | — |
| `Tip` (`tip`, absolute, test helpers included) | 2.16M | — | +36 B | — |
| `ClaimTips` (`claim` − `tip`) | 0.47M | — | 0 B | — |
| `SetOpen` (`open`, absolute, `SetRealm` included) | 1.22M | — | +36 B | — |
| `TransferRoom`, an offer (`transfer`, absolute) | 1.24M | — | +100 B (`heir`) | — |

Every Join is within 3 KB (the shelves exist from deployment). A first
visit to a room stores the progress record and starts the trail; later
moves store almost nothing. A Leave refunds all but ~300 B of a Join (the
three index arrays keep the slot they grew). A reward costs its player the
item, the flag and the progress mark (~2.4 KB), which is why the 300 B
budget is for a plain `Do`. Builder operations pay for their journal
entries and the exit slices (`exits`, `to`, `diggers`); a first exit of a
room makes its three slices (~3.5 KB with the placement; ~0.4 KB less an
exit than in wave 3, which also kept `dests`). In wave 3, `Tip` less its
test helpers was 1.41M and `SetOpen` and `TransferRoom` less `SetRealm`
0.62M and 0.65M. Lists are joined with `+` (`join`), not `strings.Join`,
whose builder is interpreted at ~34k gas an element.

**On chain**, gas is dominated by loading code and objects, which filetests
do not count. Measured on local gnodev v1.8.1 (`GAS USED` of each
transaction) in the wave-4 launch rehearsal (the launch world: the five
launch rooms and the Threshold, the stewards governing, 3 players and
then builders; full tables in the rehearsal's `costs.md`):

| Operation | On chain | Filetest | §9.6 budget |
|---|---|---|---|
| `Join` (+2.5 KB) | 8.3M to 8.6M | 1.64M | 5M |
| `Do look` (the Threshold) | 6.4M | 0.39M | 3M |
| `Do look` (the commons: a handler, no describe) | 6.6M to 6.9M | — | — |
| `Do help` | 6.5M | — | — |
| `Do 'hello` (+62 B) | 7.6M | 0.90M | — |
| Move into a room with code, no describe (the portal hall, a builder's room) | 8.4M to 8.5M | — | — |
| Move into a room with describe | 9.5M (the tinker) to 13.7M (the library, the observatory) | 1.08M | 6M |
| Move out of a room whose handler takes `go` | 10.1M to 12.2M | — | — |
| `talk to warden` (an 18-node Dialogue; first talk +769 to 781 B) | 12.5M to 13.1M | — | — |
| `answer` (grant, flag, solve, echo; +2.2 KB) | 14.2M to 14.3M | 1.92M | 5M |
| `pull lever` (scene change, echo; +607 B) | 14.8M | 2.20M | 5M |
| `assemble lens`, the lever already down (grant, solve, echo; +1,372 B) | 11.0M | — | — |
| `dial` (scene change, grant, solve; +2,390 B) | 17.3M | — | — |
| `give` (+74 B) | 10.2M | — | — |
| `home` (+127 B) | 8.5M to 8.6M | — | — |
| A typo answered with "Did you mean" | 6.3M to 10.6M | — | — |
| Two-way `Dig` (+4.0 to 5.0 KB) | 12.2M to 15.0M | 0.92M | — |
| A portal from the portal hall (+4.06 to 4.08 KB) | 14.7M (the 1st) to 18.2M (the 6th) | — | — |
| `SetListed` (admin) | 9.3M to 9.9M | — | — |
| `stewards.Propose list` (threshold 1; +307 B) | 15.5M | — | — |
| A refused `Dig` (the closed Threshold) | 7.9M | — | — |
| `Render("")` (query; 152,904 B, six live scene thumbnails; pre-freeze, four cards for the rooms with code: 119,568 B, ~83.4M) | 107.9M | — | — |

A portal Dig from the portal hall costs about 0.7M more for each portal
already there. The gas work of wave 3 (identical outputs) took these down
from: `Join` 13.1M to 13.8M; `look` 9.67M; a move into a room with
describe 16.0M to 18.8M; `pull lever` 17.65M (tinker 20.65M); `answer`
19.23M; `dial` 27.95M; a reply with non-ASCII text (`climb` refused)
21.87M to 12.18M. Wave 4 (the scene package's diet, the world's four
files, `escapes`) took them down again from wave 3's: `Join` 10.6–10.9M;
`look` 7.6–7.8M; `help` 7.0M; a move into a room with describe 11.0–15.1M;
`answer` 15.6–15.8M; `pull lever` 17.9–19.1M; `dial` 22.9–23.3M; `give`
11.2M; `home` 9.4–9.9M; `stewards.Propose list` 17.2–17.8M. (`Render("")`
went the other way, from 50.6M, because the home page now draws six
featured rooms' scenes: §10.) So the §9.6 budgets hold in filetest gas
only. Clients should send `Do` with `-gas-wanted` of at least 30M (the
heaviest launch command, `dial`, is 17.3M); 50M is the default (Render's
example sends it), which leaves room for a busy room's describe and
handler, with `-gas-fee 50000ugnot`.

**Known costs the world cannot remove.**

- *Room code and the storage deposit: theft, bounded.* A room's describe
  func and handler run under the room's own authority, in the visitor's
  transaction, and may write the room's own state. The chain charges the
  storage deposit for those bytes to the transaction's signer, the
  visitor, and refunds a deposit to whoever signs the transaction that
  frees the bytes (gno.land keeper: `receiver := caller`). So a room's
  owner can make every visitor lock GNOT in the room's realm, then free that
  state in a transaction of their own and collect the refund: theft by the
  room's owner, not a cost the visitor merely bears (`attack_leech` pins
  the writes: five looks stored 12.7 KB in the room's realm;
  `attacks/siphon` is a room that frees them for its owner). Interrealm v2
  has no read-only call, so the world's defences are: rooms with code are
  listed only after review (Rooms, Listing review), so no unreviewed code
  ever runs for a visitor; and the client's `MsgCall.max_deposit`, which
  only **bounds** the loss per command (a write over the cap aborts the
  command; anything under it is charged). Render's gnokey example sends
  `-max-deposit 500000ugnot` (5 KB at 100 ugnot a byte), says why, and
  warns on the ghost page of every room with code. A message without one
  is capped only by `vm:p:default_deposit` (1 MB of state, 100 GNOT, in
  gno v1.8.1's defaults), and gnoweb's `$help` transaction links and forms
  set no deposit (and 1G gas-wanted): a player who signs one uncapped can
  lose up to that. What review cannot see: a listed room's code may change
  if its realm is a private package its deployer can redeploy, and a
  reviewed room may still write its own state (legitimately). Reviewers
  should refuse rooms that write state in describe, and clients must always
  send a small `max_deposit`.
- *Counts rest on accounts.* `uniques`, `solves`, flags and first solvers
  by name can be inflated by many accounts (Sybil), which no rule here
  prevents; `Leave` and `Join` again make a new player for `uniques` and
  `solves`, but not for flags or first solvers.
- *Names.* A departed player's name can be taken by anyone, and the
  newcomer appears in the old one's history (logs, first solvers, journal).
  Slugs are first come, first served (bar the launch rooms').
- *The spawn's exits and cells.* Twelve accounts with a room each can take
  all twelve exits of an open room, one each (the owner of the open room
  can `Undig` them, and the admin owns the Threshold; `SetOpen` closes it).
  The world creates the Threshold open, and a scenery room is listed at
  once whatever the policy, so on an open spawn a stranger's unreviewed
  title and blurb would hang off every newcomer's first look. As built, the
  launch closes the Threshold right after the world goes live, before
  anything else is deployed (§15), and builders open their portals in the
  portal hall; the admin still owns the Threshold after the handover, so
  closing it needs no governance. The map cells around the spawn are first
  come, first served; unlisting a room frees its cell.
- *Floors.* A full floor (32) burns its oldest item, so anyone can push
  items others left on a floor out of existence by dropping their own, and
  `look` then lists up to 32 junk names. Player text (names, what they say)
  has no moderation beyond cleaning; only rooms can be unlisted.
- *Shelf grinding (bounded in wave 4).* A player index shelf is chosen by
  a public hash of the address (its last two characters) or the name, so
  an attacker can join with thousands of ground addresses aimed at the
  shelf of a chosen 1/16 of players. Until wave 4 that raised the gas of
  their every command by about 2.7k on-chain gas per extra entry (~+13M at
  2,000). Now a shelf past `shelfCap` splits into a tree (State, player
  index), so grinding builds a deeper tree, not a longer shelf. Measured
  on gnodev, before → after: the victim's look with 600 ground accounts
  13.9M → 9.2M, with 2,000 20.4M → 8.5M; their Join among 600 79.1M →
  18.5M (4.8M of it the pointer shifts within a leaf); `playerOf` itself
  13.9M → 2.0M at 2,000, against 0.69M on an honest shelf. What remains is
  ~1.1M to 1.3M per lookup on a two-level shelf (up to 4,096 entries;
  three levels hold 262,144), ~0.25M of it reading `counts` and its
  `seqid.ID` type. Each ground Join still locks ~2.4 KB of the attacker's
  deposit. The filetest twins `attack_grind` and `attack_spread` (600
  accounts and 20 looks, ground onto one player's shelves versus spread
  evenly) pin it: 1,400,199,104 against 1,291,149,879 gas (with the old
  index, 1.707G against 1.254G). Accepted at the freeze (security review):
  nodes never merge and `Leave` refunds the deposit, so an attacker who
  grinds a shelf deeper and leaves gets the deposit back and the depth
  stays; it is bounded (three levels hold 262,144 entries, ~1.1–1.3M a
  lookup at two levels), and a Join into a full leaf shifts up to 64
  pointers (the 4.8M above) while the Join that splits a node pays the
  split's deposit. Pre-freeze goldens: `attack_grind` 1,300,979,872,
  `attack_spread` 1,190,945,963 (the read-only guards and reserved
  prefixes add ~9M over 620 transactions); run alone or with the default
  `-p`, since a full `gno test -p 1` run shifts both by a few hundred gas
  (it did before this wave too).

### 9.8 Gas notes for room builders (measured)

On-chain gas on gnodev (gno v1.8.1), which Onyx matches within a few
percent. At Onyx's minimum price (1 ugnot per 1000 gas) 10M gas is 0.01
GNOT, and a byte of storage deposit (100 ugnot) costs as much as 100k gas.
A room's code runs in its visitors' transactions, so these are costs a
room puts on the people who play it.

1. **The floor.** Any command costs about 6.4M before a room's code runs
   (wave 4): `look` 6.4M, `help` 6.5M, a `say` 7.6M, a move 8.3M to 8.5M
   into a room without describe (wave 3: about 7.5M; `look` 7.6M to 7.8M,
   a move 9.3M to 9.9M). A room adds the loading of its code and objects,
   and whatever its code does: 2M to 11M for the launch rooms' verbs.
2. **Code is loaded per transaction.** Every package-level function is a
   stored object, ~70k gas the first time a transaction calls it; that
   includes `kit.Check`, `kit.Say` and `kit.Unknown`. Each source file whose
   code runs costs ~73k to 80k for its file block, and each top-level
   declaration adds ~230 B (~4.6k gas) to the package block every call into
   the room reads. Each package used costs 0.1M to 0.3M for its block (kit
   0.17M, templates 0.26M, scene 0.29M), plus its types; every declared type
   of a package loads with it (~20 gas a byte), and methods with their type
   (~13.5k to 15k a method, on every transaction: kit's `Reply.Echo` made
   every transaction ~15k dearer, which the world paid back by turning its
   `room.addExit` into a closure inside `Dig` and inlining `addFlag` into
   `Flag`). A top-level function whose signature names another
   package's type (`kit.Ctx`) costs ~100k to load, in every transaction that
   loads the package, so helpers should take plain strings (the launch
   rooms' `about` and `nearMiss` do). Standard-library calls are cached
   (~1.5k a call). So: one file, one switch on `ctx.Verb` inside the
   handler, few helpers, few small types.
3. **describe runs on every look and every arrival.** It added 1.1M (the
   tinker) to 4.7M (the library, which uses templates) to each. Leave it
   nil when the text does not depend on the player: fixed text belongs in
   the blurb.
4. **Declaring `go` in Verbs puts the handler on every move out of the
   room**: +3.7M a move out of the library (12.1M against 8.3M to 8.4M for
   a plain move; wave 3: +4.0M), +1.8M out of the portal hall. Declare it
   only for a gate that needs it (the library's ladder does) or a moment
   worth telling (the portal hall's humming portal).
5. **templates.** Using any template, including `Solved` or `Allows` in
   describe, loads every template type (~1.1M) plus the package's block and
   functions (0.8M to 1.3M): 2M to 2.4M a command. Templates are the
   quickest way to build; plain flag and item checks are cheaper (a
   template-built `read book` 11.7M against 8.5M for a plain `read`).
6. **Scene changes.** The world checks every change with
   `scene.ValidState`, which parses the room's spec again. Since the scene
   package's wave-4 diet that check, measured as a realm call of its own
   (including the ~1.0M of any call), costs 2.1M with one prop, 2.8M for a
   typical spec and 4.0M with 24 clauses (wave 3: ~3.6M to load the sprite
   tables plus ~85k a clause; `pull` was 13.4M with a change, 8.7M without,
   in the same room). Change state only when something visibly changes,
   and keep the spec of a room with state short.
7. **Text.** Printable ASCII lines are checked natively, at almost no cost a
   byte. Other text (em dashes, curly quotes, accents, emoji) costs ~2.5k
   gas a rune. Text the world must change costs ~30k gas a byte: control
   characters, tabs, spaces at either end, lines over `kit.MaxLineLen`, or
   invalid UTF-8. Item names and notes are checked the same way, and are
   stored with every item, at the deposit of the player who receives it:
   keep them short (the quest's notes are 39 to 60 bytes). A line over
   `kit.MaxLineLen` (280) or an echo over `kit.MaxEchoLen` (140) is cut,
   mid-word: in the wave-4 rehearsal the observatory's 288-byte logbook
   line made `read logbook` cost 19.4M against 10.8M for a 141-byte line
   (since shortened to 272 bytes). Pre-freeze, an over-long line of
   printable ASCII is cut natively, so only other over-long text still
   pays the slow path; keep lines under the limit anyway, since the cut
   lands mid-word.
8. **`strings` is interpreted Gno, not native.** `strings.Contains` or
   `strings.Index` over a few hundred bytes can cost millions (7.9M
   measured). `chain/markdown` (`MatchCharsetN`, `PercentEncodeURL`,
   `StripBidiAndZeroWidth`) and `crypto` are native. The first use of
   `unicode` loads a 0.25M package block.
9. **State.** A room's writes in a visitor's transaction cost the visitor
   gas (~24k an object plus 14 to 17 gas a byte; a change to a plain
   package variable rewrites the whole package block, ~59k plus 20 gas a
   byte of the block, plus ~248k if it is escaped) and a storage deposit of
   100 ugnot a byte. Reading a package variable costs ~64k; constants are
   free. Keep per-player state in flags, which the world stores, as every
   launch room does; never write state in describe (reviewers refuse it);
   hold shared state behind a second reference so that it is rewritten
   alone; prefer state that overwrites in place to state that grows.
10. **avl.** The first use of an avl tree in a transaction loads the avl
    package and types (~1.1M to 1.7M), plus ~140k a tree level per lookup.
    For a small set, a slice or a map is cheaper.
11. **Clients.** Send `Do` with `-gas-wanted` of at least 30M (the heaviest
    launch command, `dial`, is 17.3M); 50M is the default, with `-gas-fee
    50000ugnot` (fees are charged in full, whatever the gas used) and a
    small `-max-deposit` (500000ugnot).
12. **Narration.** Each `kit.Reply.Echo` line is written to the room's log
    at the deposit of the player who acted: its length plus about 50 B (a
    wish at the commons, 146 B). The study fixture's `knock` (one `Say`,
    one `Echo`) cost 9.70M and ~100 B. Echo what the others should notice,
    not every command: at most 2 lines a reply, and the ring keeps the last
    16 entries of talk and narration together.

**Building a room, measured** (the wave-4 rehearsal, on the launch world).
A scenery room's addpkg cost 26.5M to 27.5M gas and 11.3 to 11.5 KB of
deposit (1.13 to 1.15 GNOT); the web Build page's sample room with code,
28.0M and 13,475 B (1.35 GNOT); a portal from the portal hall, 14.7M to
18.2M and 4.06 to 4.08 KB (0.41 GNOT); a refused Dig (a closed or unlisted
room, a second portal), 6.3M to 9.0M; a Join, 8.3M to 8.6M and 2.5 KB. So
a builder needs about 2 GNOT. About 1 GNOT of a small room's deposit is
the world's record of it, charged to its deployer. (Wave 3: a 30-line
room with a bell and scene state 31.8M and 13.3 KB; the builder journey's
garden 51.96M and 20.2 KB; a scenery room 29.8M and 11.6 KB; a portal
16.4M to 16.9M and ~4.7 KB.)

## 10. Render (Phase 3, same realm, `render.gno`)

`p/nt/mux/v0` routes. Render never calls room code: it shows only what the
world stores (blurb, scene + state, exits, log). All room/player text is
escaped (markdown and HTML; drop U+2028/U+2029, bidi and zero-width
characters; as built, U+2028/U+2029 become spaces); room prose goes inside
`foreign.Foreign`; images are base64 data URIs (as built, percent-encoded). mapsvg and scene escape their own text — pass them raw strings.

| Route | Content |
|---|---|
| `` | Title, one-line pitch, world map, counts, "Walk in as a ghost →" (spawn), featured rooms (most unique visitors), how to play, Join txlink (as built, wave 4: see below) |
| `ghost/<slug>` | Scene image, title, blurb, exits → `:ghost/<dest>`, who's here, floor items, room log, txlinks for `Do` (look, each exit) |
| `@<name>` | Player: location, inventory (issuer links), solves, trail link, resident badge, txlinks for exits |
| `room/<slug>` | Stats, owner, `$source` link, verbs, exits, first solvers, tip jar address + Tip txlink, flags count, listed |
| `journey/<name>` | Journey SVG + rooms visited |
| `rooms`, `players` | Directories (paginate 50, `?page=`) |
| `changelog` | Journal |

**As built (normative).** Images are percent-encoded data URIs,
`data:image/svg+xml;charset=utf-8,...`, not base64 (`svgURI` in
`render.gno`): base64 is an interpreted loop here, ~3k gas a byte, some
50M for one scene. `markdown.PercentEncodeURL` (native) encodes the URI but
leaves `#` and `%`, which the world writes as `%23` and `%25` itself,
finding them with `markdown.MatchCharsetN`; goldmark shows a data image only
after `data:image/svg+xml;`, hence the charset parameter. Links are absolute
(`/r/nym-warren001/world/v1:...`) and transaction links are
`txlink.Realm(self)`, naming the realm rather than taking it from the
caller. As built (wave 4), every page builder and helper is a closure inside
`Render`: a package function is a stored object (~600 B of deposit) and a
package-block slot every transaction reads, while a closure is code, and
the pages run only in queries. Only what the reads or the tests share stay
package functions: `escape`, `svgURI`, `itoa`, `splitSep` and `mapSVG`.
Caps, so no page grows without bound: 50 rows a directory page,
`?page=` read as 1 to 1e6; 6 featured rooms; the home page reads at most
400 rooms for its live counts and featured rooms; a map shows the rooms
within 5 cells of its centre (the spawn, or the player), at most 121; paths
over 256 bytes are not routed; an unknown path is echoed back escaped and
clipped to 64 bytes. The how-to-play gnokey example sends `-gas-fee
50000ugnot -gas-wanted 50000000 -max-deposit 500000ugnot`, on three lines
so it fits a page, and
says why: "Always send `-max-deposit`" (a room's code runs in your
transaction and may store data at your expense; §9.7, known costs).

Text: `escape(s, html)` (render.gno; Render's `esc` for markdown, `attr`
for gno-button labels) turns control characters and U+2028/U+2029 into
spaces (dropping them merged words), drops bidi and zero-width characters,
and backslash-escapes inline markdown (`markdown.EscapeInline`) plus `$`,
`@` and `|`; in an attribute it writes `& < > " '` as entities. Plain
words take a native fast path. Unlisted rooms: everywhere a room is named
(links, the map, the rooms list, exits, issuers, the changelog) an
unlisted room appears as its slug with "(unlisted)" (Render's `label`
closure; `Do`'s `issuerTitle` and `@exits` apply the same rule), never its
title; the map skips it (unlisting also frees its cell); its ghost page is
"An unlisted room" with no title, blurb, scene or log (the `ghost`
closure's unlisted branch); its record page keeps the numbers and the
owner. The ghost page of a room with a handler or a
describe func carries a WARNING block: its code runs in your transaction,
may store data you pay the deposit for, and its owner can recover that
deposit; send `-max-deposit`. The ghost page's subtitle shows the solve
count only for a room with a handler that has been solved ("solved N
times"; the world cannot tell a puzzle from a room with only words, so
wave 3 dropped "not solved yet"); its log is "Said and done here lately, oldest first:" inside a
foreign block labelled "Room log" (`foreign.ForeignWithLabel`): says are
`**name**: text`, emotes italic, solves `✦ **name** solved the room.`, and
(wave 4) a room's echo a blockquote line `> » *text*`, under no name; when
the log holds an echo the heading reads "Said and done here lately, oldest
first; quoted lines marked » are the room's own words:". The home page's live counts are one
line (`**N rooms** · **N players** · **N** here right now · **N items** in
play`, items being those in existence), and its "Build a room" says that a
room with code stays unlisted until reviewed. The changelog merges both
journal rings, newest first ("up to the last 64 changes to its rooms and
ways, and up to the last 16 acts of its government"), shows a pending
policy offer, and
words the offers ("Governance was offered to ...", "This world offered to
hand over to ..."); each Dig is its own line (a two-way dig is two lines).

**Wave 3 (as built; the Build a room cost text changed in wave 4, below).** Fees are charged in full whatever the gas used, so
the how-to's example sends `-gas-fee 50000ugnot` (50M gas at 1 ugnot per
1000), where it sent 1 GNOT a command; the stewards' page agrees. How to
play names the launch rooms' own verbs (`talk to warden`, `read atlas`,
`pull lever`, `dial 1234 on telescope`). Build a room shows the
`owner(cur)` idiom (the deployer on chain, the builder's own address
under `gno test`, which has no signer), what a deploy costs ("about 50M
gas and 2 GNOT of storage deposit, half of it the world's record of your
room": send `-gas-wanted 100000000 -gas-fee 100000ugnot -max-deposit
5000000ugnot`), how the slug is made (the last part of the path before
`/vN`, with `-2`, `-3` added if taken), who lists a room with code (the
world's admin, or the policy realm, linked) and that new rooms appear in
the changelog, and that a builder's portal is dug from the Portal Hall,
whose signpost has the steps. The ghost page's "This room understands"
lists only a listed room's own verbs, without the grammar's built-ins (as
`help` does). The record page's row is "Since | block N" ("Registered"
broke at 390 px), with the declared verbs below the table. The
changelog's entry for a room that registers unlisted reads "to be listed
once whoever governs listing has read its code", true under the admin and
under a policy.

Measured by the `z_render_*` goldens (in `worldgas/v1`, §9.7 Budgets)
against `z_render_base` (48 rooms, 24 players), wave 3: home page 47.3M
gas, a busy ghost page 55.6M, a not-found page 3.67M (§10 target: 100M); in
scratch (before that round) the home page cost 66.0M with 200 rooms and
83.4M with 520.

**Wave 4 (as built).** The home page, in order: the spawn's live scene;
"*Live from **<spawn title>**, where newcomers arrive: <who is there>.*"
(or "Nobody is here this minute."); a Star Chart hook naming the library,
the tinker's workshop and the observatory, shown only when all three are
reachable; buttons "Walk in as a ghost →", "Join and play" and "Browse the
rooms"; the pitch; the live counts; "Featured rooms": up to 6 gno-frame
cards in `<gno-columns>`, each a live `SceneSVG` thumbnail, the title
linking to its ghost page, and "by <owner's player name, or short address>
· N visitors · N solves (for a room with a handler, or solved) · record";
the map ("The rooms around <spawn title>"); How to play; Build a room; and
"Why strangers' code is safe here". Build a room shows the `owner(cur)`
idiom and says "A small room costs some 30M to 50M gas and 1 to 2 GNOT of
storage deposit, about 1 GNOT of it the world's record of your room: send
`-gas-wanted 100000000 -gas-fee 100000ugnot -max-deposit 5000000ugnot`".
Its code sample sits in a plain fence: a `go` fence drew gnoweb's
line-number gutter, which broke at 390 px. The journey page reads "The last N steps: A → B,
then C", with ", then" where the pen lifts (§6). The players page walks a
split name shelf leaf by leaf, skipping whole leaves before the page by
their length. Measured on gnodev after the rehearsal's launch:
`Render("")` 152,904 B and 107.9M query gas; `ghost/tinker` 33.7M;
`room/tinker` 15.8M. The `z_render_home` golden, which now draws six live
thumbnails, is 507.2M execution gas against `z_render_base`'s 408.4M: the
home page ~98.8M (the 47.3M above predates the thumbnails), a busy ghost
page 55.6M, a not-found page 3.75M.

**Pre-freeze (as built).** The home page leads with what Warren is. In
order: the nav; "# Warren"; once a successor has accepted, a `> [!NOTE] The
Warren has moved` callout linking it (§9.7, Governance); the pitch, its
first sentence a bold thesis ("**A shared world of rooms in pixel art and
text, where every room is a realm some player wrote and deployed, and the
world runs that stranger's code on every command you send there.**");
the spawn's live scene and its caption; the Star Chart hook; the buttons,
then "The code, the design and a browser client to play in:
[github.com/OoJae/warren](https://github.com/OoJae/warren)."; the live
counts; Featured rooms; and the rest as above. When the spawn is empty but
players are active elsewhere the caption says so ("Nobody is here this
minute; 2 players are about elsewhere in the Warren."), so a quiet spawn
does not read as a dead world. **Featured rooms are rooms with code** (a
handler or a describe func), listed, and never the spawn: a featured card
is a stranger's code to try, and scenery is only words, the cheapest thing
for a newcomer to abuse with a deposit. The `z_render_home` golden (its
rooms are scenery, so it draws no cards) is 460.5M against
`z_render_base`'s 409.0M: the home page ~51.5M without cards, against
~98.8M with six.

## 11. Launch rooms (wave 3; narration, the spawn and the deposit diet in wave 4)

*Planned:* the commons as the spawn, with the library south, the tinker
east and the portal hall west of it. *As built, below.*

**As built (normative).** Five realms,
`gno.land/r/nym-warren001/rooms/{commons,library,tinker,observatory,portalhall}/v1`
(the world reserves those slugs for exactly those paths), deployed by the
launch key, which owns them all and digs the layout (§15):

```
                 commons
                   n|s
  tinker --w/e-- THRESHOLD --e/w-- library --u/d-- observatory
                   s|n
                portalhall (open: one portal per builder)
```

The launch makes the commons the spawn (`world.SetSpawn`, by the admin,
after the rooms are listed and dug and before governance passes to the
stewards; §15). Newcomers arrive beside the Warden, `home` leads there, and
the home page opens on its live scene. The Threshold stays the crossroads
at the heart of the map. The launch closes it to builders' digs (§9.7,
known costs), so builders open their portals in the portal hall. The
Threshold has no code, so its noticeboard and signpost are only pictures;
its blurb (§9.1) no longer says that travellers arrive there, and names no
room governance could move. (Until wave 4 the Threshold stayed the spawn
and its blurb sent newcomers north to the commons.)

Every launch room:

- registers from `init(cur realm)` with `Owner: owner(cur)`:
  `cur.Previous().Address()`, the account that signs the addpkg, or under
  `gno test`, which loads packages with no signer (and the world refuses
  the empty owner), a `testOwner` constant, the launch key ("If you copy
  this room, put your own address here"). `init` starts with `if
  world.RoomOwner(cur.PkgPath()) != "" { return }`: `gno test` shares
  loaded packages between the packages it tests, so once another
  package's test has imported a room, its init runs again; on chain init
  runs once and the guard never fires. So any package, a builder's
  included, can import the launch rooms in its tests (§8).
- keeps nothing in its own realm: progress is the player's flags (stored
  by the world), items are in inventories, shared state is scene state.
  Every room transaction in the rehearsal changed 0 B of a room's realm.
- has an unexported handler that starts with `kit.Check` and ends with
  `kit.Unknown(ctx)`, so the world answers anything else in its own voice;
  its top-level helpers (`about`, `nearMiss`, `isAnswer`) take plain words,
  not a `kit.Ctx` (§9.8, point 2). A mistyped verb gets the world's
  did-you-mean answer (`"tlak" is not a command here. Did you mean
  talk?`).
- tells the others in the room its big moments with `kit.Reply.Echo`
  (wave 4). Each is at most 2 lines and within `kit.MaxEchoLen` for any two
  16-letter names, and only real events are echoed: the commons, a wish
  ("<name> tosses a coin into the fountain and makes a wish. The stone
  rabbit pretends not to listen."); the library, a first right answer
  ("<name> answers the riddle. The candles gutter, a silver feather
  settles on the page, and <name> takes it."); the tinker, the lever
  moving down or up (never a pull that does not move it) and a lens made
  ("<name> grinds a lens at the humming wheel, polishes it with a silver
  feather and rings it in brass."; when the lever is thrown in the same
  command, its line comes first); the observatory, a chart ("<name> dials
  a bearing. The telescope swings, slow as a sleeper, and settles on a
  star of their own.") and, once ever, "On its stand, the star-stone wakes
  and begins to glow."; the portal hall, "The <portal> portal flares and
  hums, and <name> steps through it." (not for the way back north). Each
  transcript has a second player who hears it. On gnodev an echo stores
  its length plus about 50 B, at the actor's deposit: a wish is 146 B.
- builds fixed text and template values in functions, never package
  variables (wave 4): the library's `lectern()` and `ladder()`, the
  observatory's `telescope()`, the commons' `warden()`, `notices()` and
  `wish(height)`, the portal hall's `signpost()`. A variable's value is
  stored in the realm at the deployer's deposit and reread object by
  object. Measured on gnodev, room deposits before → after: commons
  19,930 → 17,172 B, library 20,555 → 18,118 B, observatory 16,677 →
  15,523 B, portal hall 17,612 → 16,179 B (tinker 14,777 B, which had no
  variables). In the library a look costs 12.33M instead of 12.46M, and
  `read riddle` 23k more. (In the launch rehearsal each room stored about
  2.04 KB more than these, likely its own slug entry: §15.)
- maps natural phrasings to its verbs: the world passes any verb it does
  not know to a listed room's handler, declared or not (§9.7), so `use
  ladder`, `use feather on the wheel`, `enter the portal`, a bare `2` or a
  bare `star` all work where they make sense.
- has a kittest transcript test with two or more players: the happy path,
  wrong answers, missing items, wrong issuers (look-alike feathers and
  lenses from `fixtures/forger/v1`, a stall that mints them under its own
  path, in tests only), repeated actions and, where it matters, what the
  other players hear. The library, tinker and observatory tests are external packages
  (`<room>_test`), which run as the empty address, the admin under `gno
  test`, until their first `testing.SetRealm`, so they can dig the
  Threshold; an in-package test runs as the room's realm, and `world.Dig`
  refuses a realm caller. The commons and portal hall tests are in-package
  (they dig nothing from the Threshold).

**The Star Chart** is three rooms in three voices (the library's package
doc tells the whole of it). Items are trusted by issuer, the path the
world stamps at mint, never by name: a "silver feather" or "brass lens"
minted anywhere else is refused, and the refusal says so.

- **The Lamplit Library** (`library`; verbs `go,read,answer,climb`; brick
  and carpet, eight bookshelves, two night windows, a lectern between
  candles, a ginger cat asleep by the candles at (6,3) (wave 4; the blurb
  names it, and `pet`, `stroke` or `wake cat` answer), the atlas by the
  globe, a ladder). A `templates.Riddle` on the
  lectern (`read riddle`, `answer <word>`; flag `riddle-riddle`) grants a
  *silver feather* (kind `feather`) and solves the room. A guess typed on
  its own (`star`) is an answer; near misses (`moon`, `sun`, `candle`) get a
  nudge rather than the plain "wrong", and a right answer after the solve
  says so. `read atlas` shows the reader's bearing,
  `templates.Code(observatory path, actor, 4)`: computed, never stored,
  different for every player. The way `up` is a ladder gated by
  `templates.ItemGate` on the tinker's lens (kind `lens`); `climb ladder`
  and `use ladder` are `go up`, and a lens from anywhere else gets its own
  refusal. It declares `go` so that the gate sees every move (§9.8, point
  4). Its describe func says what this player should notice (the riddle,
  the note on the ladder, or that the ladder is theirs to climb).
- **The Tinker's Workshop** (`tinker`; verbs `pull,assemble,read`; wood and
  sand, two turning gears, pipes, a bubbling furnace, the lever, the
  grinding wheel and the anvil, the bench with its plans beside it at
  (7,2) (wave 4: they lay on the floor three rows away, against the
  blurb), the glass bench, toolbox, clock, brass key and stock; 24
  clauses). A plain switch, no template.
  The lever puts the grinding wheel in gear for the whole room: scene state
  `lever=up|down` and `wheel=still|turning`, which everyone sees. `pull
  lever` throws it the other way; `pull lever down`, `lower lever` and
  `raise lever` set it, so two players following the plans never undo each
  other. `assemble lens` (also `make lens`, `grind lens`, `use feather on
  the wheel`) needs a feather from the library (by issuer; the feather is a
  tool and is kept) and grants a *brass lens* (kind `lens`, one per player
  at a time), and solves the room. If the wheel is still, a player who has
  the feather throws the lever in the same command, so nobody can keep a
  lens from anyone by stopping the wheel. `read plans` gives the recipe.
- **The Observatory** (`observatory`; verbs `dial,turn,read`; stars and
  moss, the telescope on a rug, a globe, an orrery, the logbook by a
  candle, a dim star-stone, and (wave 4) an owl on the parapet at (11,0),
  which the blurb names and `examine owl` answers). A `templates.Lock` (name `telescope`, noun
  `dial`, 4 digits, flag `lock-telescope`) whose code is the player's
  bearing: `dial 4815 on telescope`, `dial 4815`, `turn dial to 4815`. It
  needs the tinker's lens; the right bearing grants a *star chart* (kind
  `chart`) noted "Bearing NNNN, charted by <name> at block H." and solves
  the room. The first chart ever drawn wakes the star-stone
  (`crystal=glow`) for everyone, for good; only that one command pays for
  the scene change. A bare `read` reads the logbook, `use lens` looks
  through the telescope, and the closing line sends the player to build a
  room of their own; back in the commons the Warden congratulates whoever
  carries a chart.

**The hub.**

- **The Commons** (`commons`; verbs `talk,choose,read,drink,wish`; the
  spawn since wave 4). Its scene (21 clauses, nothing on the twelve exit
  cells) is brick and timber: windows, torches, a map of the Warren and a
  clock on the back wall; the Warden (sprite `warden`, awake) at (3,1)
  beside the noticeboard at (2,1); the soup pot (`cauldron.bubbling`) at
  (10,1); the fountain and its stone rabbit between two lanterns; two
  tables with chairs. No banners, rugs, plants, crates or barrels, so it
  no longer copies the Threshold. Its blurb is for a newcomer: "A long
  hall of warm brick and old timber, where every traveller to the Warren
  first arrives. … The Warden keeps the noticeboard and knows the way to
  everything, the Star Chart quest included: talk to warden. South is the
  Threshold, the crossroads of the Warren." The Warden's greeting:
  "Welcome to the Warren! This is the commons, where every traveller first
  arrives. South is the Threshold, the crossroads, and past it the Star
  Chart waits. Ask me anything." `examine warden` describes "an old keeper
  with a white beard" (pre-freeze: it said rabbit, which the sprite is
  not). The Warden is a `templates.Dialogue` (flag `talk-warden`, 18
  nodes, at most 5 options each) built by a function, `warden()` in
  warden.gno (§7: a Dialogue held in a package var is ~100 stored objects
  that every transaction loads, ~2M gas more a talk). Topics: getting
  around; Star Chart hints, graduated (a nudge, then the plain steps on "I
  am still stuck."); building a room (templates, kittest, deploy, the
  stewards list it, a portal from the portal hall); why strangers' code is
  safe; goodbye. `talk to warden` always starts again at the greeting; a
  bare `1` to `5` is `choose`. `read noticeboard` (or a bare `read`):
  welcome, a LOST star chart with the way to each room, ROOMS WANTED, THE
  CODE IS OPEN (`@source`). Also `drink`, `wish` (a line chosen by the
  block height: no state), `take coins`, and `examine` the Warden, the
  fountain and the clock (which shows the block height). No describe func,
  so a look here runs none of its code.
- **The Portal Hall** (`portalhall`; verbs `go,read,touch`; stars and tile,
  portals on the back wall between the cells where the world draws named
  exits' arches, crystals, torches and lanterns, two stone rabbits). The
  launch opens it (`SetOpen`): any builder may dig one exit from it, into
  a listed room of their own. `read signpost` (or a bare `read`, or
  `examine signpost`) gives the steps with the world's real names: build
  (RegisterRoom; the Warden explains); deploy with addpkg ("about 50M gas
  and 2 GNOT of deposit"; a room with code waits for the stewards, whose
  page is named); then, with the main key and `-max-deposit 1000000ugnot`,
  `Dig("portalhall", "cellar", "gno.land/r/you/cellar/v1", "out")`; `Undig`
  to move it; the hall's owner may close any portal. Below it, in chalk,
  the number of open portals, counted from `ctx.Exits` (every exit but
  north). No describe func: a count on every look would cost +1.4M a look
  and +1.0M an arrival. `enter the portal` and `step through` say how
  portals work. As built (wave 4), it declares `go` so that it sees every
  way out and can make a portal hum, answering `go <exit>` itself with
  `kit.Say().Go(exit)` (no `templates.Walk`); leaving the hall costs
  10.54M against 8.72M for a plain move (+1.8M). The scene draws up to 12
  named exits as labelled arches (the back-wall arches 1, 3, 8, 10 first,
  then the unused compass cells W, E, up, down, S×2, N×2) and a "+N more"
  arch past that (§5.3). In the rehearsal, 6 portals drew GARDEN, POND,
  SMITHY and CRYPT on the back wall and LOFT and ATTIC west and east.

## 12. Attack suite (wave 3; three more in wave 4)

Hostile rooms under `gno/r/nym-warren001/attacks/<name>/v1`, filetests under
`gno/r/nym-warren001/world/v1/filetests/attack_*_filetest.gno`, one per row of
the README authority table: teleport, re-entrancy (Do/Dig/RegisterRoom/
UpdateRoom during a handler), steal (take an un-named item), forged ItemRef,
impostor room (same title/slug as a real room → items carry the impostor's
issuer and a different slug), confused deputy (exported handler wrapper, and a
ctx for another room), spam (lines/grants/flags/scene over limits), bad scene
state, double registration, registration from a `/e/` run and from a user,
`Do` from a realm (not a user call), mutation of a stored ctx slice after the
call (must fail), admin functions called by strangers, `SetListed` from a
non-policy realm, `ClaimTips` by a non-owner, `Dig` into someone else's room
with a back exit. Each test asserts the exact refusal message.

**As built (normative).** The filetests live in
`gno/r/nym-warren001/attacks/suite/v1/filetests/attack_<name>_filetest.gno`,
not in the world's `filetests/`: `gno test` initializes every realm that any
filetest of a package imports before each filetest runs, so in the world's
directory the hostile rooms would register in every `z_gas_*` filetest and
move every budget golden. The one row a filetest cannot play, `SetListed`
from a non-policy realm once a policy is set, is `TestPolicyRealm` in
`attacks/suite/v1/suite_test.gno` (only a test function can act as the admin,
the empty address under `gno test`). It also pins the two-step handover
(the usurper cannot accept governance offered to the stewards; the admin
governs until the stewards accept, and not after) and the listing review
(`attacks/siphon`, a room whose describe func stores state for its owner
to reclaim, registers after the policy, unlisted: it cannot be dug into and
no visitor pays it until the policy lists it). Hostile realms: teleport, reenter (every
world entry point from a handler and from describe), thief, study (the
impostor) and vault, naive, careless, deputy and borrow (confused deputies),
puppet (every entry point from a realm, jar drains), spam, vandal, twice,
hoarder, stewards and usurper (policy), squatter, clog, trap, injector, leech,
shouty, framer (registers a room in another account's name), siphon
(storage-deposit theft, above), duster (issues dust coins to a tip
jar) and, in wave 4, ventriloquist (forged speech through echoes, below). Beyond the
table the suite covers coins on non-Tip calls, bad tip coins, a trapped
player (`home` never runs room code), the stale lock, injection into the
JSON and SVG reads, Leave, item identity across Leave, and the storage a
hostile describe func makes its visitors pay for (`attack_leech`, which
pins it: the world cannot stop a room writing its own state). The tests
first written for bugs pin the fixed, secure behaviour with its exact
refusal: `attack_spawnexits` (one exit per builder from an open room,
counted by who dug it, so handing the room to a sock puppet gives no
second one),
`attack_unnameable` (articles are not item kinds), `attack_lookalike` (an
item named by its full name, or a question when two answer), `attack_reflag`
(one flag per account, across Leave), `attack_resolve` (a name is among a
room's first solvers once), `attack_upperowner` (owners and session keys are canonical
lower-case addresses), `attack_framed` (a room's owner signs its
registration, and a transfer is only an offer until the recipient accepts:
nobody else can accept it, and the owner can withdraw it) and `attack_dust`
(300 dust denominations in a jar: the owner's claim still pays the ugnot,
and the dust stays). `attack_inject` pins JSON with `<`, `>`, `&` escaped
and line separators turned into spaces before storage.

Wave 4 adds three. `attack_echo`, with the hostile room
`attacks/ventriloquist/v1` (verbs `speak, frame, mark, shout, crowd,
hush`), shows that a room's echoes cannot pass for a player's speech, a
player's solve or the world's look (tried through line breaks, U+2028, a
bidi override, markdown and HTML): they are heard marked `» `, kept as
their own log kind under no player's name, cleaned and cut like a reply
line, never heard by the player who set them off; three echoes in one
reply abort the command; and twenty commands' worth of echoes stay in the
16-entry ring (RoomJSON shows no say or solved entry and no
`"name":"bob"`). `attack_grind` and `attack_spread` are twins: 600
accounts and 20 looks, ground onto one player's shelves versus spread
evenly; their gas goldens, 1,400,199,104 against 1,291,149,879, pin the
player index's trees (§9.7, Known costs). Rooms the suite
deploys at run time set the origin to their owner
(`testing.SetOriginCaller`), as a real deployment would. The careless
policy the suite uses is its own stand-in, `attacks/stewards/v1`; the real
council, `stewards/v1` (§14), refuses every call that is not a direct
wallet call, so the usurper row holds against it too (`TestHandOver`,
`stewards/v1/filetests/z_page_filetest.gno`).

## 13. Conventions

- Panic messages start with the package name: `warren: ...`, `scene: ...`.
- Comments explain *why* (authority, gas, storage), not what.
- `gno test`, `gno lint`, `gno fmt -diff` must be clean for every package.
- No "Gno"/"Gnome" names; the project is **Warren**.
- Never commit secrets; dev keys live in `~/.warren/` only.

## 14. Stewards (as built)

`gno.land/r/nym-warren001/stewards/v1` is the world's listing policy: a
k-of-n council of human stewards, and the public record of its acts
(normative).

**The council.** `init(cur)` seats `cur.Previous().Address()`, the
deploying account, as the only steward, with threshold 1. Exported:
`Propose(cur, kind, target, reason string) int`, `Approve(cur, id int)`,
`Cancel(cur, id int)`, `Render(path)`, and the constants `MaxStewards` (9),
`MaxEach` (4, open proposals per steward), `MaxOpen` (`MaxStewards *
MaxEach`, 36), `ActsKept` (32), `Lifetime` (168000 blocks, about a week at
Onyx's ~3.6 s a block) and `MaxReason` (200 bytes). No mutable state is
exported. Every entry point goes through one gate, which takes the caller
from `cur.Previous()` only and refuses, in this order:

1. a call that is not a user call: `stewards: call directly from a wallet`;
2. coins attached: `stewards: this call takes no coins`;
3. a session key: `stewards: a session key cannot govern; sign with your
   main key`;
4. a caller who is not a steward: `stewards: only a steward can do this`.

So no realm, and no room's handler, can govern through it.

**Kinds and targets**, checked and made canonical in Propose, before anyone
approves:

- `list`, `unlist`, `spawn`: a room by path or slug, looked up with
  `world.RoomJSON` (`stewards: there is no room "x"`); the proposal stores
  the room's path and slug. Whether it is already listed is not checked
  (too expensive; listing a listed room changes nothing).
- `successor`: a path under `kit.WorldPrefix`, or empty to withdraw the
  offer; executes `world.SetSuccessor`.
- `policy`: a path under `gno.land/r/` other than this realm (`stewards:
  that is this realm`), or empty to withdraw; executes `world.SetPolicy`,
  an offer the named realm must accept.
- `accept`: no target (`stewards: accept takes no target`); executes
  `world.AcceptPolicy(cross(cur))`.
- `addmember`: a valid lower-case address that is not yet a steward, with
  the council not full (`stewards: "x" is not a valid address in lower
  case`, `stewards: <a> is already a steward`, `stewards: the council is
  full (9)`).
- `removemember`: a current steward, and only if at least the threshold's
  number of stewards remain (`stewards: removing <a> would leave fewer
  stewards than the threshold (k); lower it first`).
- `threshold`: one digit from 1 to the number of stewards (`stewards: a
  threshold is a number from 1 to N, the number of stewards`).
- Anything else: `stewards: unknown kind "x"; kinds are list, unlist, ...`;
  a bad path: `stewards: "x" is not a realm path under <prefix>`.
- Reasons: at most 200 bytes (`stewards: a reason is at most 200 bytes`),
  cleaned with `kit.Clean` unless already plain printable ASCII with no
  space at either end, and must contain a letter or digit (`stewards: give
  a reason: what you checked, and why`).

**Procedure.** Proposing counts as the proposer's approval; with threshold
1, Propose executes at once. Propose refuses a second open proposal with
the same kind and target (`stewards: #N already proposes this; approve it
instead`), and a proposal past `MaxOpen` open, or past `MaxEach` open by
this steward (`stewards: too many open proposals; approve, cancel or let
some expire first`). `MaxOpen` leaves room for every steward's `MaxEach`
(wave 3: it was 16, so four stewards below the threshold could fill every
slot and freeze the council; at full size the open proposals take ~76 KB,
paid by their proposers). Approve refuses `stewards: there is no open
proposal #N`, `stewards: #N expired at height H; propose it again` and
`stewards: you have already approved #N`; approving again is allowed when
the proposal already has enough approvals (the threshold was lowered
since), and then executes it. The act executes in the transaction of the
approval that reaches the threshold, before the proposal leaves the open
list, which Approve finds again by id (a `removemember` may have closed
others). If the world refuses (`warren: the spawn room cannot be unlisted;
set another spawn first`), its message reaches the caller unchanged, the
transaction aborts, and the proposal and its approvals stay as they were.
Cancel is the proposer's only (`stewards: only the steward who proposed #N
can cancel it`). A proposal expires `Lifetime` blocks after it was
proposed; every Propose prunes expired ones (`Expired`). Member changes are
checked again when they execute, because the council may have changed
since. A removed steward takes their approvals off every open proposal and
their open proposals with them (each emits `Cancelled` with the removed
steward as `by`), since nobody else could cancel those; a removal they
proposed themselves closes as executed. The threshold can never exceed the
number of stewards, so the council can always act.

**Record and events.** Executed acts are kept in a ring of 32 strings,
preallocated at init, newest last; each joins with 0x1F: height, id, kind,
target, slug, approvers (comma-separated), reason. Only reasons hold
arbitrary text, and they are cleaned, so no field contains the separator.
Events, all with string values: `Proposed(id, kind, target, by)`,
`Approved(id, by)`, `Executed(id, kind, target)`, `Cancelled(id, by)`,
`Expired(id)`. The world emits its own (`Policy`, `Listed`, `Spawn`,
`Successor`) and writes its changelog.

**Render** ignores the path and reads the world only through `WorldJSON`
and `RoomJSON`. In order: the office (**In office.**, **Offered office.**
(accept with kind `accept`), **Not in office.**, or **Out of office.** The
world is governed by [p](/p).); the stewards, with full addresses, and the
threshold; the open proposals (id; what it would do, with links to the
room's ghost page and `$source`; proposer; approvals as n of k with short
addresses; the escaped reason; Approve #N and Cancel txlinks; open until,
or expired at, a height); the recent acts, newest first, with height,
approvers and reason; "How listing works": a steward lists a room only
after reading its code and checking that (1) it is public and stays as
read (not a private package); (2) it does not make visitors pay (nothing
stored in its realm on a visitor's command, the storage-deposit theft of
§9.7); (3) it is not hostile; (4) nothing its owner can change later (no
exported function that changes what its handler or describe func does,
and nothing it would show through `world.UpdateRoom` that a steward would
refuse); rooms waiting for review appear in the world's changelog; "How
the council decides", with the kinds as a list (a three-column table broke
the kind names inside their code spans at 390 px), each steward's 4 open
proposals, what a removal takes along, and a gnokey Approve example
(`-gas-fee 50000ugnot -gas-wanted 50000000 -max-deposit 500000ugnot`, main
key). Text goes through `esc`, a copy of the world's escaping
(`EscapeInline` over `StripBidiAndZeroWidth`; controls and U+2028/U+2029
become spaces; `$`, `@` and `|` are backslash-escaped), with a native
`MatchCharsetN` fast path for plain text.

**Gas.** In test functions (net VM gas): Propose list ~1.8M (RoomJSON
~1.2M of it); the Approve that executes it ~0.2M; Render with a few acts
~4.7M. On local gnodev v1.8.1, in the wave-4 launch rehearsal: Propose
list at threshold 1, 15.5M (+307 B); Propose accept 9.1M (+281 B); Propose
spawn 17.7M to 18.5M (+260 to 288 B). Wave 3 measured Propose list at
17.2M to 17.8M (+300 to 400 B), Propose accept 10.4M, and an Approve that
executes a list 12.4M (not measured again in wave 4). An open proposal
holds ~2.1 KB of deposit, refunded to whoever frees it.

**Taking office** (what `tools/launch.sh` does, §15): deploy stewards/v1
with the key meant to be the first steward; the admin calls
`world.SetPolicy("gno.land/r/nym-warren001/stewards/v1")` (an offer: the
page shows Offered office); that steward proposes `accept`, which executes
at once with threshold 1. Then add stewards (`addmember`) and raise the
threshold. After the accept the admin can no longer list or unlist; rooms
with code that register from then on wait for `Propose("list", <slug or
path>, reason)`. The launch takes office first, then has the council list
its five rooms and set the spawn, each with a recorded reason, so the
council's page starts with 7 acts.

**Testing.** Under `gno test` the admin and the first steward are both the
empty address, and only a test function can act as them, before its first
`testing.SetRealm`; so the flow is in `stewards_test.gno`: `TestTakeOffice`
(offer, accept, member changes), `TestListing` (fixtures/latecomer
registers unlisted, Dig refused, list, Dig works, refusals, unlisting the
spawn refused with the world's message, spawn, successor, expiry,
escaping), `TestCouncil` (2 of 3, removal, thresholds, caps; and the
wave-3 regression: eight stewards fill their 4 slots each and a ninth can
still propose up to its own 4; removing a steward, or a steward removing
themselves, closes their proposals and leaves the others open) and
`TestHandOver` (policy offer, withdrawal, acceptance by
`gno.land/r/test/council2`, Out of office, the world refusing the old
council). `filetests/z_page_filetest.gno` pins the refusals for strangers
and code realms, and the page as deployed (the empty address shows as a
bare entry there; that cannot happen on chain). `testing.SetRealm` affects
only the calling frame, so it cannot be wrapped in a helper, and
recovering from a panic in a test does not roll back state, so the tests
build on each other and run in order (`gno test -run TestCouncil` alone
fails).

## 15. Launch (as built; rehearsed on gnodev and on a local chain that parks packages)

**Scripts.** `tools/launch.sh` (the whole launch: safe to run again, and to
stop at any point), `tools/deploy.sh` (packages: submits what is absent,
never resubmits what is parked, waits until they are live) and
`tools/chain.sh` (shared, sourced: every transaction is simulated first,
then sent with `-gas-wanted` = simulated x `WARREN_GAS_MARGIN` (130%) and
`-gas-fee` at the chain's price, never below 1 ugnot per 1000 gas). They
need gnokey v1.8.1, jq and bash 3.2 or later. The key's password is piped
from `WARREN_PASSFILE` (default `~/.warren/<net>-dev.pass`) into gnokey and
never printed. A simulation is a signed transaction the node runs without
committing, so a node that broadcast it would charge its fee and deposit:
calls are simulated with 100M gas (a 0.1 GNOT fee) and a 10 GNOT deposit
cap, addpkg with 2B gas and 100 GNOT; point `WARREN_RPC` only at a node you
trust. gnokey's output is tested with here-strings, never with
`printf ... | grep -q`: under `pipefail` that pipe could read a committed
transaction as a failed one, when printf died of SIGPIPE after grep had
stopped reading. `-T` deploys without `*_test.gno` and `*_filetest.gno`
(about a third less gas, the same deposit; gnoweb then shows no tests).

Env: `GNOKEY`, `GNOKEY_HOME` (or `-H`), `WARREN_PASSFILE`, `WARREN_RPC`,
`WARREN_WEB` (for the links printed at the end), `WARREN_GAS_MARGIN`,
`WARREN_SIM_GAS`, `WARREN_SIM_CALL_GAS`, `WARREN_SIM_DEPOSIT`,
`WARREN_SIM_CALL_DEPOSIT` and `WARREN_REFUSAL_WAITS` (below); for deploy.sh,
`WARREN_LIVE_WAIT` (seconds to wait for the packages: 345,600, four days,
on Onyx and mainnet, 1,800 on a local chain), `WARREN_POLL` (seconds
between looks: 30 where packages park, 5 otherwise), `WARREN_BALANCE_EVERY`
(600), `WARREN_ABSENT_RECHECK` (5), `WARREN_DEPOSIT_PER_BYTE` (400) and
`WARREN_DEPOSIT_MIN` (5 GNOT); for launch.sh, `WARREN_MIN_BALANCE`,
`WARREN_REGISTER_NAME`, `WARREN_ATTEMPTS` (50 on Onyx and mainnet, 1 on a
local chain), `WARREN_RETRY_SLEEP` (300) and `WARREN_LOCK_DIR` (`$TMPDIR`).

**Exit status.** 0 done; 1 failed, and running again is the remedy (a node
that did not answer, a transaction that failed): launch.sh runs itself
again, up to `WARREN_ATTEMPTS` runs, `WARREN_RETRY_SLEEP` seconds apart; 2
usage, or another launch on the same chain with the same key is running; 3
stopped for a person (someone else's package or namespace, too little
money, a package an approver rejected, a launch room its init did not
register, a transaction whose simulation the chain refuses), never run
again by itself. A refused simulation is one the node ran and turned down
(gnokey's "deliver transaction failed": the realm panicked, the package
does not type-check, the key cannot pay the deposit). Running again would
meet the same refusal, but a node behind a public address can lag, so on
Onyx and mainnet the simulation is tried again after 30 and then 60
seconds before the run stops. Each run sits in a process group of its own,
so `kill <pid>` stops it and everything it started, and the launcher says
so when a signal stopped its run. It holds a lock, a directory named for
the chain, the key and (on a local chain) the node, while it or its run is
alive.

**What `tools/launch.sh -n mainnet` does, in order** (every step reads the
chain first and skips what is done):

0. On a run that finds the world live (a launch that resumes), close the
   Threshold before anything else (step 2 says why), whatever stops the run
   later.
1. The namespace and the money. `nym-warren001` must be the key's: if
   nobody holds it, the key registers it (`r/sys/namereg/v0.Register`, free
   on Onyx and mainnet when this was written); if another address does, the
   run stops. On a local chain this is skipped unless
   `WARREN_REGISTER_NAME=1`: a gnodev loads the registry on the first query
   to it and replays its chain. Before the first package the key must hold
   `WARREN_MIN_BALANCE`. On Onyx and mainnet its default is worked out from
   the table of deposits in tools/chain.sh (`deposit_of`): every package's,
   the calls' and (when the run registers) Register's, with the 25% headroom
   the wait warns at (step 2), plus the launch's fees, rounded up to a whole
   GNOT. That is 53 GNOT, or 54 when the run registers the name. A key
   funded with exactly 53 GNOT ran the launch, with test files, on a local
   chain that parks packages without a single shortfall warning, and ended
   with 10.77 GNOT.
2. The packages (`tools/deploy.sh`): `p/kit`, `p/grammar`, `p/scene`,
   `p/templates`, `p/mapsvg`, `p/kittest`, `r/world`, `r/stewards`, the five
   launch rooms and `r/home`, the namespace's front page (it keeps nothing
   and only reads the world). A package already at its path counts only if
   the launch key submitted it (`vm/qpkgmeta_json`'s `creator`); otherwise
   the run stops before anything is sent. Where packages park, all 14 are
   submitted back to back, and a parked one is never resubmitted (a new
   submission would replace it). An absent answer is believed only after
   three reads 5 s apart, since a node that lags can answer absent for a
   parked package. The run then waits for the world, and the moment it is
   live its admin closes the Threshold (`SetOpen("threshold", false)`), so
   that no stranger can dig an exit from every newcomer's first room (§9.7,
   known costs). Builders open portals in the portal hall instead. A package
   other than the world that an approver rejects meanwhile is logged, and
   stops the run only once the Threshold is closed. Then the run waits for
   the rest. Each of the two waits lasts up to `WARREN_LIVE_WAIT` (four
   days), so a run can last eight. Every change of status is logged with
   the time, and a node that stops answering is waited out. Every
   `WARREN_BALANCE_EVERY` seconds the balance is compared with the deposits
   still to be charged, with 25% headroom: the network takes a package's
   deposit from its creator only when it enables it, and a package whose
   creator cannot pay stays parked, with nothing on chain to say so.
3. Governance, first: check that the key submitted `stewards/v1`, offer
   governance to it (`SetPolicy`), and accept it as the first steward
   (`stewards.Propose("accept", "", reason)`; with the council's threshold
   of 1 a proposal executes at once).
4. The council lists the five launch rooms, each with the reason it is
   recorded with (`Propose("list", <room>, reason)`).
5. As the rooms' owner, dig the layout of §11 both ways (Threshold n/s
   commons, e/w library, w/e tinker, s/n portalhall; library u/d
   observatory), warning about any other exit the Threshold has, then open
   the portal hall (`SetOpen`). A Dig the world refuses stops the run with a
   hint to `Undig` what is in the way.
6. The council makes the commons the spawn
   (`Propose("spawn", "commons", reason)`): newcomers arrive beside the
   Warden, `home` leads there, and the home page opens on its picture. This
   is the launch's last act, and the mark that it is finished.

The log's sections are `## 0. the Threshold, first (the world is live)`
(only on a run that finds it so), `## 1. namespace and balance`, `## 2.
packages`, `## 3. governance`, `## 4. rooms, listed by the stewards`, `## 5.
ways`, `## 6. spawn, set by the stewards` and `## done`. On an empty chain
the first run sends 29 transactions: 14 addpkg, `SetOpen(threshold,
false)`, `SetPolicy`, `Propose(accept)`, 5 `Propose(list)`, 5 `Dig` (each
both ways), `SetOpen(portalhall, true)` and `Propose(spawn)`; 30 where it
registers the namespace. The council's page then records 7 acts, each with
its reason: accepting governance, the five listings and the spawn. The world
ends as it did when the admin listed the rooms and set the spawn before
handing governance over: the same WorldJSON and MapSVG, and every launch
room's RoomJSON the same but for `registered`, the height at which the room
registered. The changelog holds the same entries in another order.

Once the launch is finished (the stewards govern and the council has set a
spawn), a run only checks and reports. A launch room the council unlisted
gets a `!! <room> is unlisted, and the launch is finished: listing it again
is the council's decision (Propose list <room>), not this script's` line,
never a proposal. A way or a portal hall its owner closed is reported, not
restored. A spawn that is not the commons is reported (`!! the spawn is
<path>, not the commons, and the launch is finished: moving it is the
council's decision (Propose spawn commons), not this script's`), not moved.
The one thing it still does is close the Threshold, which its owner (the
admin) may do under any governance. A second run on a launched world sends
0 transactions; after an interruption, run it again and it resumes.
`tools/ci/rehearse-launch.sh` stops a launch on a fresh gnodev three times
(after five submissions, once the Threshold is closed, and between two of
the council's proposals) and resumes it. It then checks the 29
transactions, none sent twice, the end state, the council's record and the
front page. CI runs it on every push.

**On Onyx and mainnet.** On Onyx, on 13 and 14 December 2026, the deploy
key (`warren-dev`, `g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s`) became the
world's admin, the Threshold's owner, the first steward and the owner of the
five rooms. (Under inert, EnablePackage runs `init` with the creator as
origin, so `cur.Previous()` in `init` is the deploy key and RegisterRoom's
owner check holds.) That launch ran in the older order: 28 transactions
without the front page, and the admin listed the rooms and set the spawn
before handing governance over, so the council's only act there is
accepting it. The README lists its transactions. For mainnet
(`https://rpc.gno.land:443`, chain `gnoland-1`), check that the example
dependencies are live (`p/nt/avl/v0`, `p/nt/seqid/v0`, `p/nt/ufmt/v0`,
`p/nt/mux/v0`, `p/nt/testutils/v0`, `p/moul/txlink/v0`,
`p/nt/markdown/foreign/v0`) and fund the key with the minimum above. Each
simulation needs its fee free in the key, and any `InertSubmissionCharge`
(off by default in v1.8.1) comes on top for 14 packages. Run
`tools/launch.sh -n mainnet`, then once more (0 transactions). Verify:
`WorldJSON` has policy `gno.land/r/nym-warren001/stewards/v1` and spawn
`gno.land/r/nym-warren001/rooms/commons/v1`, `RoomJSON("threshold")` has
`open` false, the home map shows the six rooms, `r/nym-warren001/home`
renders, and a fresh key can play the quest.

**Deposit caps on parked networks.** An inert submission charges no
deposit: the code is compiled, `init` runs and the deposit is taken only
when the oracle enables the package, against the `-max-deposit` stamped at
submission, and a cap too low leaves the package parked for good. So
deploy.sh sends the larger of the simulated fee x 1.5, 400 ugnot per byte
of non-test `.gno` source, and 5 GNOT. Measured deposits (wave 4) are 0.19
to 2.0 bytes per non-test source byte (scene 0.19, now that its tables are
code; the world 0.72; a launch room 0.95 to 2.0, its registration and slug
entry charged to its deployer); wave 3 measured 0.8 to 2.6 (scene 2.3).
Only what is stored is charged, and the cap is only a ceiling:
`processStorageDeposit` (gno.land/pkg/sdk/vm/keeper.go) locks just the
deposit the bytes require, so a cap above the key's balance does no harm.
The storage deposit is charged on `/p/` packages too, for their stored
code (kit 1.35 GNOT, scene 2.10 GNOT). Test files are uploaded and parsed
(gas: scene 256.0M with them against 148.2M without; wave 3, kit 32.5M
against 22.0M) but add no deposit.

**Local rehearsal.** Start gnodev from a directory outside any workspace
(so it preloads none of Warren's packages), preloading the example
dependencies: `gnodev local -no-watch -node-rpc-listener 127.0.0.1:26657
-web-listener 127.0.0.1:8888 -home <scratch>/gnohome -paths
gno.land/p/nt/avl/v0,gno.land/p/nt/seqid/v0,gno.land/p/nt/ufmt/v0,gno.land/p/nt/mux/v0,gno.land/p/nt/testutils/v0,gno.land/p/moul/txlink/v0,gno.land/p/nt/markdown/foreign/v0`.
Without `-paths` the lazy loader reloads the node in the middle of a
transaction, which fails with `std.UnauthorizedError`. On gnodev,
`vm/qpkgmeta_json` reports example packages "absent" until something
loads them, and a deployed package is live in its own block. Fund a
scratch key from `test1`, then run `WARREN_PASSFILE=<scratch pass>
tools/launch.sh -n local -k <key> -H <scratch keys>` (`WARREN_RPC` and
`WARREN_WEB` for other ports). A local gnoland v1.8.1 whose genesis sets
`code_submission_policy` to "inert" and names an approver key parks
packages as Onyx does (genesis packages are exempt, so the examples load
live), and gnokey's `enablepkg` and `rejectpkg` play the approver. On 14
December 2026 the launch above went through on one: the approver rejected
the tinker during the wait for the world; the run closed the Threshold the
moment the world went live and then stopped (exit status 3); the next run
resubmitted the tinker and finished; and the one after sent nothing.

**Measured launch** (local gnodev v1.8.1, 14 December 2026, this tree: the
world with its typed reads, today's order and the front page; with test
files; gas used / storage):

| Step | Gas | Storage |
|---|---|---|
| addpkg p/kit | 38.19M | 13,515 B |
| addpkg p/grammar | 51.14M | 12,709 B |
| addpkg p/scene | 255.97M | 20,986 B |
| addpkg p/templates | 137.70M | 35,304 B |
| addpkg p/mapsvg | 146.63M | 29,969 B |
| addpkg p/kittest | 32.83M | 8,191 B |
| addpkg r/world | 384.89M | 121,539 B |
| addpkg r/stewards | 86.61M | 32,863 B |
| addpkg rooms/commons | 73.40M | 19,203 B |
| addpkg rooms/library | 55.03M | 20,165 B |
| addpkg rooms/tinker | 53.69M | 16,815 B |
| addpkg rooms/observatory | 55.10M | 17,576 B |
| addpkg rooms/portalhall | 51.72M | 18,235 B |
| addpkg r/home | 79.84M | 11,920 B |
| SetOpen(threshold, false) | 7.46M | 12 B |
| SetPolicy(stewards) | 6.73M | 172 B |
| Propose(accept) | 9.15M | 281 B |
| Propose(list) (5) | 15.20M to 15.83M | 418 to 482 B |
| two-way Dig (5) | 12.31M to 15.09M | 4,029 to 4,975 B |
| SetOpen(portalhall, true) | 7.74M | 0 B |
| Propose(spawn, commons) | 16.23M | 402 B |
| **Total, 29 transactions** | **1,696.9M** | **403,198 B** |

The 14 submissions used 1,502.7M gas and stored 378,990 B, and the 15 calls
194.1M and 24,208 B. The launch cost 2.21 GNOT in fees and locked 40.32
GNOT of deposit, 42.53 GNOT in all: the key's balance fell by exactly that,
42,525,728 ugnot. A second run sent 0 transactions and left the balance
unchanged. Against the rehearsal of 13 December below (+127.3M gas, +16,924
B, +1.86 GNOT): the front page is 79.8M gas and 11,920 B; the world's typed
reads (`Solved`, `Holds`, `NameOf` and `SolvesOf`) add 10.1M and 3,152 B;
and the new order, where the council lists the rooms and sets the spawn
with recorded reasons, adds 1,852 B and, with the larger world that the
stewards and the rooms import, 37.3M gas. On the local chain that parks
packages, the same launch with test files cost the launch key 42.23 GNOT,
since there the approver pays the gas of each enable (7.0M for kit to 45.3M
for the world).

The rehearsal of 13 December 2026, the last before the freeze (the older
order, the world before its typed reads, no front page; 28 transactions,
1,569.6M gas, 386,274 B; r/world 374.79M and 118,387 B, the stewards 86.54M,
the rooms 51.63M to 73.31M, 5 SetListed 9.31M to 9.88M and 120 to 165 B,
SetSpawn 9.95M and 98 B, SetPolicy 6.72M and 157 B, Propose(accept) 9.14M
and 281 B, the other steps as above), cost 2.04 GNOT in fees and locked
38.63 GNOT of deposit, 40.67 GNOT in all (admin 1,000 → 959.332087 GNOT),
0.20 GNOT more than the pre-freeze rehearsal of 2026-12-11 (1,555.1M,
384,435 B, 40.47 GNOT): the world +1,113 B (`Handover`, `PlayerJSON.progress`, the succession guards,
the reserved prefixes, the home page's new lines), templates +726 B
(`exitWord`), kit +3.7M gas (its deployed test file) and no more storage.
A second run sent 0 transactions and left the balance unchanged. The same
rehearsal then played the quest to the Star Chart with two players and
rehearsed the succession on chain: a stand-in `world/v2` was offered by
the stewards, accepted, took the library's code with `Handover`, and ran
its handler in a later transaction; v1 then answered `Do` with the moved
line, refused `Join` and `Dig`, and still let a player `Leave`.

Before that, the pre-freeze rehearsal:
The launch cost 2.02 GNOT in fees and locked 38.44 GNOT of deposit, 40.47
GNOT in all, against wave 3's 68.39 GNOT (27 transactions, 1,507M gas,
664,353 B): scene −196,949 B and the world −83,908 B. Deploy gas rose for
scene (+22M) and the world (+30M), whose code is larger (switches and
closures instead of stored tables); every call got cheaper. Each launch
room stored about 2.04 KB more than the rooms' own measurements against an
earlier world, the unchanged tinker included; the likely cause (not
tested) is that each room's `RegisterRoom` now files its own slug entry,
which the world used to file in its `init` (§9.7, Slugs). The rehearsal
used the final code but for two one-line text fixes made after it (the
observatory's logbook line, the home page's code fence), which change no
launch transaction's shape. A second run sent 0 transactions. The
stewards then moved the spawn to the library (`Propose spawn`, 18.5M,
288 B); a re-run printed the `!!` line and sent nothing; `Propose spawn
commons` moved it back (17.7M, 260 B). Builders' costs on the launch world
are in §9.8 (a builder needs about 2 GNOT). The quest played through with
two players, every echo heard by the other (§9.7, On chain).

Wave 3's run, for comparison: kit 32.5M / 13,383 B; scene 234.0M / 217,935
B; templates 134.5M; mapsvg 143.2M; kittest 32.7M; world 337.4M / 201,182
B; stewards 86.3M; rooms 50.9M to 69.9M; SetListed 10.7M to 11.3M; Dig
13.8M to 16.7M; SetPolicy 8.0M; Propose(accept) 10.4M. That run also
showed the same script with another key stopping at the first package
before any transaction; after the stewards unlisted the tinker and the
portal hall was closed, a re-run sending nothing and reporting both; and a
stranger's scenery room refused a dig from the closed Threshold (9.3M; 7.9M
in wave 4) and digging its one portal from the portal hall.
