# passport: typed reads of a Warren player, for a world without them

Another realm imports `gno.land/r/nym-warren001/passport/v1` to ask typed
questions about a Warren player: has this address joined, which rooms has it
solved, does it carry an item a given room made. It reads the world's public
record of a player, `world.PlayerJSON`, and answers from that.

## Which read to use

- **The world in this repository** has four typed reads of its own:
  `world.Solved`, `world.Holds`, `world.NameOf` and `world.SolvesOf`
  (`docs/world-reads.md` in the repository). On that world,
  call them. They cost a calling realm 4.5M to 6.6M gas a question whatever
  the player's record holds, against 7M to 52M through the passport (below).
  The passport adds only `Rooms`, the list of rooms a player solved.
- **The world on Onyx** (commit 3b45dfc) has no typed reads. There the
  passport is the typed way in: `Joined`, `Name`, `Solves` and `Holds` work,
  and `Solved` and `Rooms` panic, because that world's JSON has no
  `progress`.

## Gate on a Warren item (works on Onyx's world too)

Paste this into your realm. It admits a caller only if they carry the star
chart that the Observatory, the room that ends the Star Chart quest, made:

```go
import "gno.land/r/nym-warren001/passport/v1"

// A room is named by its package path, which nobody else can deploy to.
// A slug ("observatory") is only a label.
const observatory = "gno.land/r/nym-warren001/rooms/observatory/v1"

func Enter(cur realm) string {
	p := passport.Read(cur.Previous().Address())
	if !p.Holds(observatory, "chart") {
		panic("bring the star chart from the Warren's Observatory")
	}
	// ... let them in ...
	return "Welcome, " + p.Name() + "."
}
```

This asks what the caller holds now, and a chart can be given away. To ask
what they did, `p.Solved(observatory)` works on a world whose JSON has
`progress`; on the world in this repository, `world.Solved(addr,
observatory)` is cheaper and gives the same answer.

`fixtures/stargazers/v1` has this gate (`EnterWithChart`) with a test, next
to the same gate through `world.Solved` (`Enter`) and through the Registry
(`EnterSigned`, `rooms/registry/v1`).

## What it answers

| Call | Answer |
|---|---|
| `Read(addr) Record` | the player's record, read once; ask it several questions to pay for it once |
| `Joined(addr)`, `r.Joined()` | whether addr is a player |
| `r.Name()` | the player's name, or "" |
| `r.Solves()` | how many rooms the player has solved |
| `Solved(addr, path)`, `r.Solved(path)` | whether the player has solved the room at package path `path` |
| `r.Rooms()` | the paths of the rooms the player has solved |
| `Holds(addr, issuer, kind)`, `r.Holds(issuer, kind)` | whether the player carries an item of `kind` made by the realm at `issuer`; an empty kind matches any kind, and an empty issuer matches nothing |

A record of an address that has not joined answers false, 0 and "" to
everything. Where a name is also one of the world's typed reads, the answer
is the same (`passport_test.gno` checks it), with one difference: a slug.

- **Rooms are package paths.** `Solved("library")` is false; the room is
  `gno.land/r/nym-warren001/rooms/library/v1`. A path must be 1 to 256 bytes
  of `a-z 0-9 . _ / -`, or the answer is false. `world.Solved` would look
  `"library"` up as a slug; pass the path to both.
- **Only the issuer proves anything.** The world stamps an item with the path
  of the realm that made it, and no room can forge that. An item's name and
  kind are whatever its room chose, so `Holds("", "lens")` is false, as in
  `world.Holds`: a gate must name the issuer it trusts.
- **The address is checked.** The world finds a player by name before
  address, so `Read` checks that the record it got back has the address it
  asked for.

## Why a hostile name cannot fool it

The world writes every string in a record with `jstr` (world/v1 reads.gno):
`"` becomes `\"`, and `\`, `<`, `>`, `&`, control characters and U+2028/9
are escaped too. So a `"` right after `{` or `,` is always one of the
record's own quotes. Every pattern the passport looks for starts with such a
quote and a key (`{"room":"`, `","issuer":"`, `],"solves":`), so it can only
match the record's structure. An item named `","issuer":"x` is stored as
`\",\"issuer\":\"x` and matches nothing.

`passport_test.gno` plays this against the real world. Carol carries 22
items from `fixtures/lookalike/v1`, a room that names, notes and flags things
to look like the world's JSON (forged issuers, solves, progress entries and
a forged record head, with backslashes and text that is not ASCII). She also
declares a resident model and operator written the same way. Her answers
stay right, and the test checks that her record really holds the escaped
patterns. `index_test.gno` checks the search against `strings.Index` on
300 random strings.

## What it costs

Measured on 14 Dec 2026 on a fresh local gnodev v1.8.1, with the Warren
launched and seeded, by `tools/reads/measure.mts` (a second run on another
fresh chain agreed within 0.03M). Each row is one transaction in
which a realm (`fixtures/readgas/v1`) asks one question; a transaction that
asks nothing costs 0.99M gas. The wanderer played the Star Chart and set
five flags in the lookalike room, whose values the world has to escape.

| Question | 6 players, records of 340 to 1,303 B | wanderer, 2,120 B | 24 items, 6,227 B | 22 hostile items, 5,971 B |
|---|---:|---:|---:|---:|
| `world.PlayerJSON` alone, for comparison | 6.17M to 7.74M | 11.04M | 11.45M | 40.24M |
| `Joined` | 7.06M to 8.63M | 11.93M | 12.34M | 41.13M |
| `Name` | 6.98M to 8.55M | 11.85M | 12.27M | 41.05M |
| `Solves` | 7.12M to 8.72M | 12.03M | 12.50M | 43.58M |
| `Solved` | 7.54M to 9.59M | 12.91M to 13.49M | 13.19M | 44.14M |
| `Holds` | 7.33M to 9.75M | 12.78M to 13.07M | 16.14M to 18.82M | 48.74M to 52.39M |
| `Solved` and `Holds` on one `Read` | 7.47M to 10.20M | 13.55M | 13.12M | 44.07M |
| `Rooms` | 7.66M to 10.23M | 14.66M | 13.59M | 44.61M |
| `world.Solved`, by path, for comparison | 4.66M to 4.69M | 4.72M to 4.74M | 4.69M | 4.69M |
| `world.Holds`, for comparison | 4.56M to 4.87M | 4.87M | 6.54M | 6.37M |
| `registry.Solved`, for comparison | 2.66M to 3.17M | | | |

- Most of the cost is the world building the record. For an ordinary
  player the passport adds 0.89M to 2.50M to it, and `Holds` on a full
  inventory adds 4.69M to 7.36M.
- The hostile record costs 40.24M before the passport reads a byte:
  escaping it is the world's work, in `PlayerJSON`. The passport adds
  0.89M to 12.15M to that. Read the caller's own record, as the example
  does, so that whoever made a record expensive is the one who pays for it.
- Each question also works as a free query (`vm/qeval`): 5 to 107 ms over
  two runs on a shared machine, against 2 to 28 ms for `world.Solved` and
  `world.Holds`.
- The passport finds its patterns with the chain's native matcher
  (`markdown.MatchCharsetN`) instead of a loop over bytes in Gno.
- Deploying it without its test files, as `tools/deploy.sh -T` sends a
  package, took 28.44M gas; with them (simulated) 44.03M. It stored 8,352 B
  (835,200 ugnot of deposit).

## Where it works

- **The world on Onyx** (commit 3b45dfc) does not publish `progress`. There
  `Joined`, `Name`, `Solves` and `Holds` work, and `Solved` and `Rooms`
  panic: "passport: this world does not publish its players' progress, so
  it cannot tell which rooms they solved". `TestOnyxRecord` checks this on a
  record read from Onyx.
- **The world in this repository** publishes every player's `progress`, so
  every question works, but its typed reads answer the same questions for
  less.
- **The record's shape** is the world's, and world/v1 is frozen, so it holds
  for world/v1. A successor world would need its own passport.
