# Typed reads in the world

Branch `wip/world-reads`. This change reopens the frozen world (`gno/r/nym-warren001/world/v1`, last changed in the freeze pass `ed27917`) to add four read functions. It is meant to be merged only if everything below holds on the day of the mainnet submit. Nothing here has run on Onyx or mainnet.

## What changed

Four functions at the end of `reads.gno`, after `RoomOwner`:

```go
func Solved(addr address, room string) bool          // has addr solved the room (a path, or a slug as RoomJSON takes)?
func Holds(addr address, issuer, kind string) bool   // does addr hold an item of kind minted by the realm at issuer?
func NameOf(addr address) string                     // the name addr plays under, "" if it has not joined
func SolvesOf(addr address) int                      // how many rooms addr has solved, 0 if it has not joined
```

The diff is 69 added lines in `reads.gno` (38 of them code) and one comment line reworded there, plus a new test, `typed_test.gno` (123 lines). Nothing else in the world changed: no new state, no new type, no change to any existing function, and nothing that calls room code. The 28 gas goldens that moved are listed below.

How they behave:

- **Exact.** A path must match a room's path byte for byte, and an issuer must match an item's issuer the same way. There is no prefix, case or trailing-byte slack, and the test tries each of those. A room string is looked up as a slug only if it is at most `MaxSlug` (24) bytes long, since no slug is longer. A slug names whichever room took it first. The launch rooms' slugs are reserved (`slugOf` in `build.gno`), and for any other room a gate should pass the path.
- **An empty issuer matches nothing.** The world stamps each item with the path of the room that minted it, and that stamp is the only part of an item that another realm cannot copy. So `Holds(addr, "", "lens")` is false even when `addr` holds a lens. An empty kind matches any kind from that issuer.
- **Holds is possession, Solved is history.** Items can be given away, so `Holds` says what the account holds now. `Solved` says what it did.
- **Leave forgets.** An account that leaves is a stranger to all four reads. If it joins again, it has solved nothing, as the world itself treats it.
- **Read-only.** Every call from a realm on the local chain stored 0 bytes (below). The functions assign nothing but locals.

The research prototype had a fifth read, `PlayersJSON(shelf, after)`, a paged list of players that walks the player index's B+ trees. It is left out. It returns JSON, not a typed value. It is the most complex piece: 44 lines (35 of code) over the index's internals. Render already serves a paged player list (`:players?page=N`). And each function costs every command gas (below).

## Why

Another realm, or a room's handler, could already learn what a player did, but only by parsing `PlayerJSON`. The research measured that route (an adapter realm) at 9M to 53M gas per check, growing with the player's record (`tmp/research/w2out/verify_rooms-b.json`, C12). The core-engineer judge called native reads "the right design at 4.7 to 5.1M gas a check". All three judges advised against reopening the world before the submit (`judge_*.json`, C12). The owner decided to build them anyway. This branch is that build, kept as small as the four reads allow, and verified as the frozen world was.

Use from another realm:

```go
import world "gno.land/r/nym-warren001/world/v1"

const observatory = "gno.land/r/nym-warren001/rooms/observatory/v1"

// Enter lets its caller in only with the Star Chart done.
func Enter(cur realm) {
	me := cur.Previous().Address()
	if !world.Solved(me, observatory) || !world.Holds(me, observatory, "chart") {
		panic("finish the Star Chart first")
	}
}
```

A room's handler can ask the same thing about `ctx.Actor` while the player's command runs. This was measured on chain (below).

## What it costs every player

All figures are from local gnodev v1.8.1 chains. Gas is gas used. Prices are 1 ugnot per 1,000 gas and 100 ugnot per byte stored.

**Every transaction into the world costs 19,580 gas more.** Each exported function adds a slot to the package block, which every transaction reads. On two chains launched the same way and played by the same key in the same order, all 16 commands cost exactly 19,580 gas more, Join included. Each one stored the same bytes as before.

| Command (one player, unseeded chain) | Before | After | Stored (both) |
|---|---|---|---|
| `Join` | 8,421,099 | 8,440,679 | 2,523 B |
| `look` | 6,757,668 | 6,777,248 | 18 B |
| `'hello there` | 7,408,114 | 7,427,694 | 60 B |
| `e` (into the library) | 12,960,900 | 12,980,480 | 209 B |
| `answer star` (a grant and a solve) | 14,195,645 | 14,215,225 | 2,616 B |
| `@whoami` | 6,265,975 | 6,285,555 | 0 B |

That is 0.14% (`answer star`) to 0.31% (`@whoami`) of a command. The web client asks for the simulated gas × 1.2 + 500k (README, Costs), so a command's fee goes up about 23.5 ugnot (0.0000235 GNOT). A whole Star Chart is 18 transactions (README), so it costs about 0.0004 GNOT more.

On a seeded chain the same comparison gave +5,751 and +26,005 gas for two players. The seeded players' addresses are random on each chain, so the two chains' player indexes differ; that is probably the cause, but it was not traced. The unseeded comparison above, with one fixed key on both chains, is the one that isolates the change.

Admin calls in the launch cost 19,580 to 36,467 gas more each. Each launch room's deployment costs 83,813 more, because its `init` calls the world.

**The world's deployment** (measured with `tools/launch.sh -n local`):

| | Before | After |
|---|---|---|
| World, stored | 118,387 B (11.84 GNOT) | 121,539 B (12.15 GNOT), +3,152 B |
| World, deploy gas with test files | 375,099,622 | 384,886,184 |
| World, deploy gas without (`-T`) | 248,130,646 | 251,352,834 |
| Whole launch, 28 transactions, test files included | 1,569,954,036 gas, 2.041 GNOT fees, 386,274 B | 1,580,738,499 gas, 2.055 GNOT fees, 389,426 B |

The world's non-test source grew from 168,660 to 171,031 bytes.

## What a read costs its caller

A probe realm (not in the repository) called each read in a transaction on the patched launch rehearsal chain. Each call checked the answer against an expected value and panicked if it was wrong. Every answer was right, and a deliberately wrong expectation failed. Every call stored 0 B. Totals include the crossing call itself (`Bare`, 991,101 gas).

| Call | Gas |
|---|---|
| `Solved(addr, path)`: solved / not solved / not a player | 4,609,350 / 4,608,503 / 4,327,565 |
| `Solved(addr, slug)`: solved / not solved | 6,278,073 / 6,420,921 |
| `Holds(addr, issuer, kind)`: held / not held | 4,643,728 / 4,641,992 |
| `Holds(addr, "", kind)` | 3,674,874 |
| `NameOf`, `SolvesOf`: player / not a player | 4,496,834 to 4,496,878 / 4,325,724 to 4,325,834 |
| For comparison: `RoomOwner(path)` / `RoomOwner(slug)`, an existing read | 5,908,277 / 6,936,344 |

Inside a room's handler, a scratch room (listed by the stewards, dug from the Portal Hall) answered three verbs. One asks nothing (7,730,664 gas). One asks `Solved` and `Holds` for a player who passes (8,089,876, +359,212). One asks them for a player who fails at `Solved` (8,001,525, +270,861). In the first version, which looked a refused path up in the slugs tree too, the same refusal cost +2,188,646 against +384,010 for a pass (a seeded chain, the observatory and its chart). That is why `Solved` now skips the slugs tree for anything longer than a slug.

As free queries (`vm/qeval`), each read answered in 0.1 to 0.3 s, gnokey's own start-up included.

## Goldens that moved

The goldens were regenerated with `gno test -update-golden-tests` on `p/nym-warren001/worldgas/v1` and `r/nym-warren001/attacks/suite/v1`. Only `Gas:` and `Storage:` numbers changed. No `Output:`, `Events:` or `Error:` line moved.

| Golden | Gas | Storage |
|---|---|---|
| `crowd32`, `crowd33`, `flag`, `flag2`, `join`, `join2`, `leave`, `look`, `resident`, `say`, `say2` | +2,937 each | unchanged |
| `answer`, `base`, `dig`, `dig2`, `move`, `read`, `verb` | +5,886 each | unchanged |
| `claim`, `open`, `tip`, `transfer` | +5,874 each | unchanged |
| `render_base`, `render_ghost`, `render_home`, `render_lost` | +285,513 each | world 749,560 → 749,561 B (+1) |
| `attack_grind` / `attack_spread` | +3,114 / +3,162 | unchanged |

That makes 26 worldgas goldens and 2 attack-suite goldens. Filetests do not count gas as a chain does, so these are smaller than the 19,580 measured on chain. The cause of the +1 B in the four render goldens was not traced. It is 1 B in 749,560, in filetests that build a large world. No transaction measured on chain stored a different number of bytes.

## Verified

All on this branch, on local chains:

- `gno test ./p/nym-warren001/... ./r/nym-warren001/...`: all 18 packages with tests pass (14 December 2026, 2 min 58 s on a loaded machine). `gno lint` and `gno fmt -diff` over the same packages are clean.
- `TestTypedReads` (internal to the world) covers a real solve and grant. A room's handler replies through the world's own turn, and the world validates and applies the reply. The handler then asks the reads while the world's lock is held. The test checks the answers against `PlayerJSON`'s `progress`, then tries hostile rooms, accounts, issuers and kinds, an item given away, Leave, and joining again. Three mutations of the reads were run (an empty issuer matching anything; a path prefix counting as the path; the slug-length bound off by one), and each failed the test.
- `npm run build`, `npm test` (session-signer 113, web 201, feed 19, notifier 23, resident 82, warden 16) and `npm run lint` pass. The whole web e2e suite passes unchanged against its own fresh chain launched from this tree: 27 passed, and 14 skipped, the screenshot specs, which run only with `WARREN_SHOTS_DIR` set. The session-signer integration tests pass unchanged, 16 of 16, against a gnodev started with this world as their global setup would start it.
- `tools/launch.sh -n local` was run twice on a fresh chain with test files included. The first run sent 28 transactions; the second sent none.
- The world was compiled against what Onyx runs: Onyx's kit (which differs from this tree's), grammar, scene, kittest and mapsvg, fetched with `gno mod download -remote-overrides gno.land=https://rpc.onyx.testnets.gno.land:443`. `gno lint` was clean, and `TestTypedReads` and `TestReads` passed.

## Never run on a public chain

- **The typed reads have never run on Onyx or mainnet.** Onyx's world is commit `3b45dfc` and has none of the four functions. A package cannot be replaced at its path, so they can never run there. They could run on Onyx only in a new package at another path: this world compiles against Onyx's packages and passes its read tests there (above), but it has not been deployed anywhere public.
- The tree they extend, the freeze pass `ed27917`, has not run on a public chain either (README, Launch transactions). This change adds to that gap; it does not create it.
- A realm calling the reads in a transaction, and a room's handler calling them during a command, were measured on local gnodev only. The figure that Onyx matches gnodev gas within a few percent is the README's (Costs), not measured here.
- Session keys play no part in the reads, and no session-signed command that reaches a room calling them was run.

## The objections that remain

- **The submit waits for this.** Two judges listed the world patch as backfiring if it delays the mainnet submit, and the third ruled it out before the submit. Merging means the 13 packages go in from a tree that is not the one the README, the BUIDL text and the nightly smoke report describe.
- **Mainnet runs a world that never ran on Onyx.** That was already true of `ed27917`. With this change it is also true of four exported functions that no reviewer has seen on a public chain.
- **Every player pays for them.** The cost is 19,580 gas a command, whether or not anything ever calls the reads. The red team expected nobody to import them by 21 December.
- **Documents go stale.** If this is merged, the README's launch and storage figures change (above). This branch adds the four reads to design-core §9.5 and changes no other document.
