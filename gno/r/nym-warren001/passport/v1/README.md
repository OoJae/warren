# passport: typed reads of a Warren player

Another realm imports `gno.land/r/nym-warren001/passport/v1` to ask typed
questions about a Warren player: has this address joined, which rooms has it
solved, does it carry an item a given room made. It needs no change to the
world. It reads the world's one public record of a player,
`world.PlayerJSON`, and answers from that.

## Gate on a Warren solve

Paste this into your realm. It admits a caller only if the world says they
have solved the Observatory, the room that ends the Star Chart quest:

```go
import "gno.land/r/nym-warren001/passport/v1"

// A room is named by its package path, which nobody else can deploy to.
// A slug ("observatory") is only a label.
const observatory = "gno.land/r/nym-warren001/rooms/observatory/v1"

func Enter(cur realm) string {
	p := passport.Read(cur.Previous().Address())
	if !p.Solved(observatory) {
		panic("chart your star in the Warren's Observatory first")
	}
	// ... let them in ...
	return "Welcome, " + p.Name() + "."
}
```

`fixtures/stargazers/v1` is this realm with a test: alice plays the whole
Star Chart and is admitted, bob stops after the library and is refused, and
a stranger is refused. For a cheaper check that the player signs for first,
see the Registry (`rooms/registry/v1`).

## What it answers

| Call | Answer |
|---|---|
| `Read(addr) Record` | the player's record, read once; ask it several questions to pay for it once |
| `Joined(addr)`, `r.Joined()` | whether addr is a player |
| `r.Name()` | the player's name, or "" |
| `r.Solves()` | how many rooms the player has solved |
| `Solved(addr, path)`, `r.Solved(path)` | whether the player has solved the room at package path `path` |
| `r.Rooms()` | the paths of the rooms the player has solved |
| `Holds(addr, issuer, kind)`, `r.Holds(issuer, kind)` | whether the player carries an item of `kind` made by the realm at `issuer`; an empty issuer or kind matches any |

A record of an address that has not joined answers false, 0 and "" to
everything.

- **Rooms are package paths.** `Solved("library")` is false; the room is
  `gno.land/r/nym-warren001/rooms/library/v1`. A path must be 1 to 256 bytes
  of `a-z 0-9 . _ / -`, or the answer is false.
- **Only the issuer proves anything.** The world stamps an item with the path
  of the realm that made it, and no room can forge that. An item's name and
  kind are whatever its room chose: `Holds("", "lens")` is true of a forged
  lens too.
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
items from `fixtures/lookalike/v1`, a room that names, notes and flags things to
look like the world's JSON (forged issuers, solves, progress entries and a
forged record head, with backslashes and text that is not ASCII). She also
declares a resident model and operator written the same way. Her answers
stay right, and the test checks that her record really holds the escaped
patterns. `index_test.gno` checks the search against `strings.Index` on
300 random strings.

## What it costs

Measured on 14 Dec 2026 on a local gnodev v1.8.1, with the Warren launched
and seeded, by `tools/reads/measure.mts`. Each row is one transaction in
which a realm (`fixtures/readgas/v1`) asks one question. A transaction that
asks nothing costs 0.99M gas.

| Question | 7 players, records of 340 to 1,724 B | 24 items, 6,115 B | 22 hostile items, 5,867 B |
|---|---:|---:|---:|
| `world.PlayerJSON` alone, for comparison | 6.14M to 8.32M | 11.41M | 40.22M |
| `Joined` | 7.03M to 9.21M | 12.30M | 41.11M |
| `Name` | 6.95M to 9.13M | 12.22M | 41.03M |
| `Solves` | 7.09M to 9.31M | 12.46M | 43.56M |
| `Solved` | 7.50M to 10.43M | 13.15M | 44.09M |
| `Holds` | 7.30M to 10.35M | 16.09M to 18.80M | 48.72M to 52.39M |
| `Solved` and `Holds` on one `Read` | 7.43M to 10.81M | 13.08M | 44.02M |
| `Rooms` | 7.63M to 11.51M | 13.54M | 44.56M |
| `world.RoomOwner`, the world's one typed read | 7.36M | | |
| `registry.Solved`, for comparison | 2.80M to 3.17M | 2.95M | 3.16M |

- Most of the cost is the world building the record. For an ordinary
  player the passport adds 0.81M to 3.19M to it, and `Holds` on a full
  inventory adds 4.68M to 7.39M.
- The hostile record costs 40.22M before the passport reads a byte:
  escaping it is the world's work, in `PlayerJSON`. The passport adds
  0.81M to 12.18M to that. Read the caller's own record, as the example
  does, so that whoever made a record expensive is the one who pays for it.
- Each question also works as a free query (`vm/qeval`). On a busy machine
  it took 5 to 209 ms for the ordinary and full records and 19 to 295 ms
  for the hostile one, over two runs.
- This project's research notes (C12, kept out of the repo) measured a
  typed read built into the world at 4.7M to 5.1M gas, and a prototype
  adapter at 9M to 53M. In one run on one chain with the same players, the
  prototype cost 14.38M for ada's `Solved` against the passport's 9.57M,
  21.66M for both questions against 10.19M, and 61.55M for `Holds` on the
  24-item player against 16.10M. The passport finds its patterns with the
  chain's native matcher (`markdown.MatchCharsetN`) instead of a loop over
  bytes in Gno.
- Deploying it took 40.25M gas and stored 8,347 B (834,700 ugnot of
  deposit).

## Where it works

- **The world in this repo** publishes every player's `progress`, so every
  question works.
- **The world on Onyx** (commit 3b45dfc) does not publish `progress`. There
  `Joined`, `Name`, `Solves` and `Holds` work, and `Solved` and `Rooms`
  panic: "passport: this world does not publish its players' progress, so
  it cannot tell which rooms they solved". `TestOnyxRecord` checks this on a
  record read from Onyx.
- **The record's shape** is the world's, and the world is frozen, so it
  holds for world/v1. A successor world would need its own passport.
