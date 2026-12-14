# Typed reads in the world

The world realm (`gno/r/nym-warren001/world/v1`) answers four typed questions about a player, for other realms and for rooms' handlers. They are the last four functions in `reads.gno`, after `RoomOwner`:

```go
func Solved(addr address, room string) bool          // has addr solved the room (a path, or a slug as RoomJSON takes)?
func Holds(addr address, issuer, kind string) bool   // does addr hold an item of kind minted by the realm at issuer?
func NameOf(addr address) string                     // the name addr plays under, "" if it has not joined
func SolvesOf(addr address) int                      // how many rooms addr has solved, 0 if it has not joined
```

They take an address and strings and return a bool, a string or an int, so a caller has no JSON to parse. They add no state and no type to the world, change no other function, and call no room code. They have not run on a public chain yet ([Never run on a public chain](#never-run-on-a-public-chain)).

## How they behave

- **Exact.** A path must match a room's path byte for byte, and an issuer must match an item's issuer the same way. There is no prefix, case or trailing-byte slack, and the tests try each of those. A room string is looked up as a slug only if it is at most `MaxSlug` (24) bytes long, since no slug is longer.
- **A slug names whichever room took it first.** The launch rooms' slugs are reserved (`slugOf` in `build.gno`). For any other room, a gate should pass the path.
- **An empty issuer matches nothing.** The world stamps each item with the path of the room that minted it, and that stamp is the only part of an item that another realm cannot copy. So `Holds(addr, "", "lens")` is false even when `addr` holds a lens. An empty kind matches any kind from that issuer.
- **Holds is possession, Solved is history.** Items can be given away, so `Holds` says what the account holds now. `Solved` says what it did.
- **Leave forgets.** An account that leaves is a stranger to all four reads. If it joins again, it has solved nothing, as the world itself treats it.
- **Read-only.** The functions assign nothing but locals. Every call measured on a local chain stored 0 bytes, and a filetest that asks them stores exactly what the same run without them stores ([Tests](#tests)).

## Use from another realm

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

`fixtures/stargazers/v1` is such a realm, with a test. A room's handler can ask the same about `ctx.Actor` while the player's command runs.

A gate author should also know:

- **A session key passes as its account.** In a transaction signed by a session key, `cur.Previous().Address()` is the account the session belongs to. The Warren client's own play sessions may only call the world realm, so they cannot reach a gate realm, but a session that another app grants can. A gate that hands out something of value should decide whether a session key's call counts. `runtime.GetSessionInfo()` tells it, as the world uses it to refuse `give`, `drop`, `Join`, `Dig` and its other main-key actions from a session key.
- **After a successor, the reads stand still.** Once the stewards name a successor world (`SetSuccessor`) and it accepts, v1 takes no more play. Its reads go on answering from its last records and do not say that the world has moved. `WorldJSON()`'s `successor` field is set from then on, so a gate that should follow the Warren can check it.
- **`SolvesOf` is a weak measure.** It counts a solve in any listed room, and anyone can build a room. `Solved` with the path of a room the gate trusts says more.

## Why typed reads

Before these four, another realm could learn what a player did only by parsing `PlayerJSON`, and `PlayerJSON` builds the player's whole record on every call. `passport/v1` in this repository does that parsing. On one local chain, measured by `tools/reads/measure.mts`, a passport question cost 7.0M to 10.2M gas for six ordinary records, where a typed read cost 4.5M to 4.9M, and 41M to 52M for a record full of text that the world has to escape, where a typed read cost 4.5M to 6.4M ([What a read costs its caller](#what-a-read-costs-its-caller)). The passport is kept for the world on Onyx, which has no typed reads (`passport/v1/README.md`).

## What it costs every player

All figures are from local gnodev v1.8.1 chains. Gas is gas used. Prices are 1 ugnot per 1,000 gas and 100 ugnot per byte stored.

**Every `Join` and `Do` costs 19,580 gas more.** Each exported function adds a slot to the package block, which every transaction into the world reads. Two chains were launched the same way, one with the world before the reads and one with it after, and the same key played the same 16 commands on both, `Join` included. Every command cost exactly 19,580 gas more and stored the same bytes as before.

| Command (one player, unseeded chain) | Without the reads | With them | Stored (both) |
|---|---|---|---|
| `Join` | 8,421,099 | 8,440,679 | 2,523 B |
| `look` | 6,757,668 | 6,777,248 | 18 B |
| `'hello there` | 7,408,114 | 7,427,694 | 60 B |
| `e` (into the library) | 12,960,900 | 12,980,480 | 209 B |
| `answer star` (a grant and a solve) | 14,195,645 | 14,215,225 | 2,616 B |
| `@whoami` | 6,265,975 | 6,285,555 | 0 B |

That is 0.14% (`answer star`) to 0.31% (`@whoami`) of a command. The web client asks for the simulated gas × 1.2 + 500k (README, Costs), so a command's fee goes up about 23.5 ugnot (0.0000235 GNOT). A whole Star Chart is 18 transactions, so it costs about 0.0004 GNOT more.

On a seeded chain the same comparison gave +5,751 and +26,005 gas for two players. The seeded players' addresses are random on each chain, so the two chains' player indexes differ; that is probably the cause, but it was not traced. The unseeded comparison above, with one fixed key on both chains, is the one that isolates the change.

The launch's build and governance calls (`Dig`, `SetOpen`, `SetPolicy`, the stewards' proposals and the like) cost 19,580 to 36,467 gas more each. Each package that imports the world costs 67k to 84k more to deploy: the stewards +67,096 and each launch room +83,813. Most of that is loading the larger world package, not calling it: the stewards' `init` does not call the world.

**The world's deployment** (measured with `tools/launch.sh -n local`):

| | Without the reads | With them |
|---|---|---|
| World, stored | 118,387 B (11.84 GNOT) | 121,539 B (12.15 GNOT), +3,152 B |
| World, deploy gas with test files | 375,099,622 | 384,886,184 |
| World, deploy gas without (`-T`) | 248,130,646 | 251,352,834 |
| Whole launch, 28 transactions, test files included | 1,569,954,036 gas, 2.041 GNOT fees, 386,274 B | 1,580,738,499 gas, 2.055 GNOT fees, 389,426 B |

The whole-launch row was measured on 14 December 2026, when the launch was 28 transactions. Later that day the front page `r/nym-warren001/home` joined it: the launch, reads included, is now 29 transactions, 1,696.9M gas, 2.21 GNOT in fees and 403,198 B stored (README, Costs).

The world's non-test source grew from 168,660 to 171,031 bytes.

## What a read costs its caller

Measured on 14 December 2026 on a fresh local gnodev v1.8.1 with the Warren launched and seeded, by `tools/reads/measure.mts`; a second run on another fresh chain agreed within 0.03M. A realm (`fixtures/readgas/v1`) asks one question in a transaction. Totals include the transaction itself: one that asks nothing costs 0.99M gas. Every call stored 0 B, and every answer agreed with the passport's.

| Call | 6 players, records of 340 to 1,303 B | 2,120 B, with 5 look-alike flags | 24 items, 6,227 B | 22 hostile items, 5,971 B |
|---|---|---|---|---|
| `NameOf` | 4.49M to 4.50M | 4.50M | 4.50M | 4.50M |
| `SolvesOf` | 4.63M to 4.64M | 4.63M | 4.64M | 4.63M |
| `Solved(addr, path)`, solved or not | 4.66M to 4.69M | 4.72M to 4.74M | 4.69M | 4.69M |
| `Solved(addr, slug)` | 6.46M to 6.50M | 6.57M | 6.51M | 6.51M |
| `Holds(addr, issuer, kind)`, held or not | 4.56M to 4.87M | 4.87M | 6.54M | 6.37M |
| For comparison: `RoomOwner("library")`, an older typed read | 7.38M | | | |
| For comparison: a `passport/v1` question, which parses `PlayerJSON` | 6.98M to 10.23M | 11.85M to 14.66M | 12.27M to 18.82M | 41.05M to 52.39M |

`Holds` walks the player's inventory, so a full one (24 items) costs up to about 2M more. A slug costs about 1.8M more than a path, because it loads the slugs tree. As free queries (`vm/qeval`), `Solved` and `Holds` answered in 2 to 28 ms over the two runs.

Inside a room's handler, on another local chain, a scratch room that is not in this repository (listed by the stewards, dug from the Portal Hall) answered three verbs. One asks nothing (7,730,664 gas). One asks `Solved` and `Holds` for a player who passes (8,089,876, +359,212). One asks them for a player who fails at `Solved` (8,001,525, +270,861). In a first version of `Solved`, which looked a refused path up in the slugs tree too, the same refusal cost +2,188,646 against +384,010 for a pass. That is why `Solved` now skips the slugs tree for anything longer than a slug. In the repository, `z_reads_filetest.gno` asks the reads from a handler ([Tests](#tests)).

## Goldens that moved

Adding the reads moved these gas goldens (regenerated with `gno test -update-golden-tests` on `p/nym-warren001/worldgas/v1` and `r/nym-warren001/attacks/suite/v1`). Only `Gas:` and `Storage:` numbers changed. No `Output:`, `Events:` or `Error:` line moved.

| Golden | Gas | Storage |
|---|---|---|
| `crowd32`, `crowd33`, `flag`, `flag2`, `join`, `join2`, `leave`, `look`, `resident`, `say`, `say2` | +2,937 each | unchanged |
| `answer`, `base`, `dig`, `dig2`, `move`, `read`, `verb` | +5,886 each | unchanged |
| `claim`, `open`, `tip`, `transfer` | +5,874 each | unchanged |
| `render_base`, `render_ghost`, `render_home`, `render_lost` | +285,513 each | world 749,560 → 749,561 B (+1) |
| `attack_grind` / `attack_spread` | +3,114 / +3,162 | unchanged |

That makes 26 worldgas goldens and 2 attack-suite goldens. Filetests do not count gas as a chain does, so these are smaller than the 19,580 measured on chain. The cause of the +1 B in the four render goldens was not traced. It is 1 B in 749,560, in filetests that build a large world. No transaction measured on chain stored a different number of bytes.

## Tests

- **`world/v1/typed_test.gno`** (`TestTypedReads`, internal to the world). A room's handler solves and grants through the world's own turn, and the world validates and applies the reply. The handler asks the reads while the world's lock is held. The test checks the answers against `PlayerJSON`'s `progress`, then tries hostile rooms (a prefix, the stored record's bytes, a slug one byte short or long, case, empty, 100 KB), accounts, issuers and kinds, an item given away, Leave, and joining again. Three mutations of the reads were run (an empty issuer matching anything; a path prefix counting as the path; the slug-length bound off by one), and each failed it.
- **`worldgas/v1/filetests/z_reads_filetest.gno`** asks the reads as they are meant to be asked: from a room's handler in its own realm while the world runs a command, and from another realm afterwards. The player asked about sits on a player-index shelf that has split into a tree, so every read walks it. The room hands out a look-alike feather, which `Holds` must not take for the real one. `z_reads_play_filetest.gno` is the same run without the reads, and the world's `Storage:` line is the same in both.
- **`passport/v1/passport_test.gno`** checks that the passport and the typed reads give the same answers for players with real, forged and hostile records, an empty issuer included.
- **`fixtures/stargazers/v1`** gates on `world.Solved` from another realm: a player who finished the Star Chart gets in, one who did not and a stranger do not.

On 14 December 2026, with the reads, `passport/v1` and the Registry in one tree, `tools/ci/gno-test.sh` passed all 85 Gno packages, each in a process of its own.

When the reads were added, the same day, these also passed: the whole Gno suite, `gno lint` and `gno fmt -diff`; `npm run build`, `npm test` (session-signer 113, web 201, feed 19, notifier 23, resident 82, warden 16) and `npm run lint`; the whole web e2e suite against a fresh chain launched from the tree (27 passed, and 14 skipped, the screenshot specs, which run only with `WARREN_SHOTS_DIR` set); the session-signer integration tests, 16 of 16, against a gnodev started with this world; and `tools/launch.sh -n local` twice on a fresh chain, 28 transactions and then none (the launch then had 28; it now has 29, with the front page). The world was also compiled against what Onyx runs: Onyx's kit (which differs from this tree's), grammar, scene, kittest and mapsvg, fetched with `gno mod download -remote-overrides gno.land=https://rpc.onyx.testnets.gno.land:443`. `gno lint` was clean, and `TestTypedReads` and `TestReads` passed.

## Never run on a public chain

- **The typed reads have never run on Onyx or mainnet.** Onyx's world is commit `3b45dfc` and has none of the four functions. A package cannot be replaced at its path, so they can never run there. They could run on Onyx only in a new package at another path: this world compiles against Onyx's packages and passes its read tests there (above), but it has not been deployed anywhere public.
- The tree they extend, the freeze pass `ed27917`, has not run on a public chain either (README, Launch transactions), so a mainnet launch from this tree runs a world package that differs from the one on Onyx.
- A realm calling the reads in a transaction, and a room's handler calling them during a command, were measured on local gnodev only. The figure that Onyx matches gnodev gas within a few percent is the README's (Costs), not measured here.
- No session-signed command that reaches a room calling the reads has been run.

## Limits

- **Every player pays for them,** 19,580 gas a command, whether or not anything ever calls the reads.
- **Counts rest on accounts.** `Solved` can be earned again by an account that leaves and joins again, and `Holds` passes for an item that was given, as the README's Limits say of every count in the Warren.
- **The answers are the world's.** A gate built on them trusts world/v1 and the stewards who list its rooms.
