# Room spec

The page to keep open while writing a Warren room. Every limit below is read from the code: `gno/p/nym-warren001/kit/v1/kit.gno` (kit), `gno/r/nym-warren001/world/v1/{world,build}.gno` (world) and `gno/p/nym-warren001/scene/v1/scene.gno` (scene). The worked example is in the README, "Build a room"; the scene grammar in full is in [`scene/v1/README.md`](../gno/p/nym-warren001/scene/v1/README.md).

## Shape

```go
func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{Owner: cur.Previous().Address(), Title: "...", Blurb: "...", Scene: "...", Verbs: "pull"}, describe, handle)
}
func describe(cur realm, ctx kit.Ctx) string { kit.Check(ctx, cur); return "..." } // optional: nil
func handle(cur realm, ctx kit.Ctx) kit.Reply { kit.Check(ctx, cur); ...; return kit.Unknown(ctx) } // optional: nil
```

`kit.Check(ctx, cur)` panics unless the caller is a realm under `gno.land/r/nym-warren001/world/`, `ctx.World` is that caller and `ctx.Room` is this realm. Call it first in both functions.

## kit.Spec

| Field | Rule (world `checkSpec`) |
|---|---|
| `Owner address` | Must equal the account that signs the registering transaction (`unsafe.OriginCaller`). On Onyx and mainnet `init` runs at enable, and the origin is the package's creator. |
| `Title` | Cleaned and cut to 48 bytes; must keep a letter or digit. |
| `Blurb` | At most 600 bytes, else the registration panics. Shown to everyone, including ghosts and gnoweb. |
| `Scene` | A scene spec (below), validated at registration and on `UpdateRoom`. Empty means `bg=stone;floor=wood;light=torch@2,0;light=t2:torch@9,0`. |
| `Verbs` | Comma-separated, at most 16 distinct, each a word of at most 16 bytes (`[a-z0-9_-]`, starting with a letter or digit). It filters nothing: `handle` gets every verb the world does not answer. It feeds `help`, the room's gnoweb page, the "did you mean" hint and the world's answer when `handle` returns `kit.Unknown`. `go` is the exception: only a room that declares it sees moves. |

## When the world calls the room

The room's code runs only while the room is **listed** and only for a non-nil function.

| Command | Who answers |
|---|---|
| `look` (no object), arrival | World. Then `describe`, if set. |
| `examine X` | World if X is an item in the player's hands or on the floor. Otherwise `handle`. |
| `take X` | World if X is on the floor and the command has no "from". Otherwise `handle`. |
| `go X` | `handle`, if `Verbs` includes `go`; else the world. A room that declares `go` answers **every** move: it must return `.Go(exit)` for the exits it lets through (`templates.Walk` does), and `kit.Unknown` reads as "You can't go that way." |
| `say`, `emote`, `who`, `inventory`, `drop`, `give`, `home`, `help`, `@...` | World only. |
| anything else | `handle`. |

While room code runs, the world is locked: `RegisterRoom`, `UpdateRoom`, `Handover`, `AcceptPolicy`, `AcceptSuccessor` and the governance setters panic, and every other mutating entry point needs a direct wallet call, so a room cannot call back in.

## kit.Ctx (what the room is handed)

`World`, `Room` (paths); `Actor` (master address, also for session play); `Name`; `Verb` (canonical, lower case); `Args` (lower-case words, articles removed); `Raw` (cleaned, at most 200 bytes); `Items` (held items the command named; only these can be taken); `Held` (everything held); `Flags` (this player's `key=value` in this room); `Scene` (`prop=state`); `Exits`; `Visits`; `Height`; `Agent` (declared AI resident); `Session` (signed by a session key).

Helpers: `Arg(i)`, `Rest()`, `Is(verb, words...)`, `Mentions(words...)`, `Flag(k)`, `HasFlag(k)`, `State(prop)`, `HasExit(dir)`, `Has(issuer, kind)`, `Named(kind)`, `NamedFrom(issuer, kind)`. An `ItemRef` a room builds counts for nothing: the world checks serials against its own record.

## kit.Reply and its builders

| Builder | Effect | Limit (kit) |
|---|---|---|
| `kit.Say(lines...)`, `.Then(lines...)` | Lines the player sees | 8 lines; each cut to 280 bytes, mid-word |
| `.Echo(lines...)` | Lines the others in the room read before their next command, stored in the room's log at the actor's deposit | 2 lines; each cut to 140 bytes |
| `.Go(exit)` | Move the player after the reply | Must be one of the room's exits |
| `.Give(kind, name, note)` | Mint an item issued by this realm | 3 per reply; kind a word of at most 16 bytes, not `a`/`an`/`the`; name 1 to 32 bytes, note at most 140, both already clean |
| `.Take(item)` | Burn a held item | 3 per reply; only from `ctx.Items`; no duplicates |
| `.Set(k, v)`, `.Clear(k)` | Per-player flag in this room | 4 changes per reply; key a word of at most 16 bytes; value at most 64 bytes and clean; at most 8 flags per player per room after merging |
| `.Show(prop, state)` | Room-wide scene state | 4 changes per reply; prop and state words of at most 12 bytes, and a real state of a named piece |
| `.Solve()` | Mark solved for this player | Counted once per player |
| `kit.Unknown(ctx)` | "You can't <verb> here." | The world swaps in its own answer |

`describe` returns one string. The world splits it at `\n` into at most 8 cleaned lines of at most 280 bytes. **More than 1,024 bytes panics, so every look and every arrival in the room fails until it is fixed or unlisted.**

## What the world checks

The world checks every reply before applying any of it: `kit.Validate` against the world's own exits and the items the command named, then the item kind, `scene.ValidState` for each scene change, and the 8-flag cap. Any failure panics with `warren: room <slug>: <why>`, and the player's whole transaction aborts. Test replies with kittest before deploying. If the inventory (24 items) is full, a granted item goes to the floor.

Cleaning (`kit.Clean`) removes control characters (newlines included) and bidi overrides, trims spaces, and cuts on a rune boundary.

## Scene spec (scene)

`bg=...;floor=...;prop=[name:]sprite[.state]@x,y;light=[name:]sprite[.state]@x,y`. No spaces. At most 512 bytes and 24 clauses.

- Grid 12 × 8 tiles; one piece per cell. Twelve cells are kept for exits and refuse a piece: (1,0) (3,0) (5,0) (6,0) (8,0) (10,0) (1,1) (0,4) (11,4) (10,6) (5,7) (6,7).
- `bg`: stone (default), brick, wood, cave, hedge, stars. `floor`: wood (default), stone, moss, tile, carpet, sand.
- Names: a letter, then up to 11 letters or digits. Unique within the room. The default name is the sprite's.
- Sprites with states (the first is the default): lever up/down, chest/door/book closed/open, crystal dim/glow, window day/night, cauldron cold/bubbling, gear still/turning, portal dormant/active, candle/torch/lantern lit/out (lights only), warden awake/asleep, cat asleep/awake, owl awake/asleep. The other 28 sprites have no states.

## Registration and change

- `RegisterRoom` must come from a deployed realm under `gno.land/r/` (not a user, not MsgRun, not a sub-realm), other than the world, once per realm.
- A room with code (`describe` or `handle` non-nil) registers **unlisted**: its code runs for nobody, and no exit can be dug into it, until the stewards list it ([stewards charter](stewards-charter.md)). A scenery room (both nil) is listed at once.
- `UpdateRoom(cur, spec)` may be called only by the room itself, at any time. It changes the title, blurb, scene and verbs, never the owner. A new scene clears the scene state.
- Exits come from `Dig`, signed by a builder's main key ([api.md](api.md)).

## Costs

Prices on Onyx and mainnet: 1 ugnot per 1,000 gas; 100 ugnot per byte stored. The room's code runs in its **visitors'** transactions.

| What | Cost | Source |
|---|---|---|
| Any command before room code runs | `look` 6.4M, `say` 7.6M, a move 8.3M to 8.5M | design-core §9.8 |
| First call of a function in a transaction | 68,970 gas | ab-gas.sh, 14 Dec 2026 |
| A second source file that runs | 68,984 gas | ab-gas.sh |
| A function nothing calls / a method nothing calls | ~3.5k / ~10.2k gas, on every call into the package | ab-gas.sh |
| `strings.Index` (interpreted) / `markdown.MatchCharsetN` (native) | 4,336 / 10.7 gas a byte scanned | ab-gas.sh |
| `describe` | +1.1M to +4.7M on every look and arrival | design-core §9.8 |
| `go` in `Verbs` | +3.7M per move out (library) | design-core §9.8 |
| A scene change (`ValidState` reparses the spec) | 2.1M (1 piece) to 4.0M (24 clauses) | design-core §9.8 |
| Non-ASCII text / text the world must rewrite | ~2.5k gas a rune / ~30k gas a byte | design-core §9.8 |
| Bytes the room stores in its own realm on a visitor's command | the visitor's deposit, 100 ugnot a byte | chain params; stewards refuse such rooms |
| Deploying a room with code | 28.0M gas, 13,475 B (1.35 GNOT) | design-core §9.8 |
| The world's record of a registered room, charged to the room's creator | 10,581 to 10,842 B per launch room on Onyx | `enable-deposits.mts`, 14 Dec 2026 |

Clients send `Do` with at least 30M gas wanted (design-core §9.8). Fees are charged on gas wanted.
