# Reading Warren's code

A one-page guide for reading the Gno code. The full contract is
[design-core.md](design-core.md), and [design-web.md](design-web.md) covers the
browser client. In both, a "wave" is one build iteration. The "As built"
paragraphs, §9.7 and §9.8 in particular, describe the code as it is and are
normative. A "Planned" paragraph is history.

## Where things are

| What | Where |
|---|---|
| The world: players, rooms, every command | [`gno/r/nym-warren001/world/v1`](../gno/r/nym-warren001/world/v1) |
| What a room imports: `Ctx`, `Reply`, `Check`, `Validate`, `Clean` | [`gno/p/nym-warren001/kit/v1/kit.gno`](../gno/p/nym-warren001/kit/v1/kit.gno) |
| Ready-made puzzles (Door, Riddle, Lock, Dialogue, ItemGate) | [`gno/p/nym-warren001/templates/v1`](../gno/p/nym-warren001/templates/v1) |
| The parser, scenes and the map | `gno/p/nym-warren001/{grammar,scene,mapsvg}/v1` |
| The government (a k-of-n council) | [`gno/r/nym-warren001/stewards/v1`](../gno/r/nym-warren001/stewards/v1) |
| The launch rooms | `gno/r/nym-warren001/rooms/*/v1` |
| The namespace's front page (it keeps nothing and only reads the world) | [`gno/r/nym-warren001/home`](../gno/r/nym-warren001/home) |
| Hostile rooms and the attack suite | `gno/r/nym-warren001/attacks/*/v1`, with the suite in `attacks/suite/v1` |
| Gas and storage goldens | [`gno/p/nym-warren001/worldgas/v1/filetests`](../gno/p/nym-warren001/worldgas/v1/filetests) |

On a chain, gnoweb shows the same files: append `$source` to a realm's page
(for example `/r/nym-warren001/world/v1$source`).

## Follow one command

1. **`Join(cur, name)`** in `world.gno`: checks the name (`nameProblem`), files
   the player in the player index and places them in the spawn.
2. **`Do(cur, command)`** in `world.gno`: finds the player and parses the line
   with `grammar.Parse`, then hands it to `turn.dispatch`.
3. **`turn.dispatch`**: the world answers its own verbs (look, go, take, say,
   and so on). Anything else goes to the room.
4. **`turn.callRoom`**: calls the room's handler in the room's own realm
   (`handle(cross(cur), ctx)`), with `locked` set so that the room cannot
   call back into the world. It then checks the reply with **`kit.Validate`**
   and applies it: lines, echoes, scene changes, flags, items and solves.
5. A room joins the world through **`RegisterRoom`** in `build.gno`, called
   from the room's `init`. Each handler begins with **`kit.Check(ctx, cur)`**,
   which refuses a caller that is not a Warren world.
6. Queries cost the players nothing. `reads.gno` holds the JSON reads and
   the typed reads that another realm can call (`Solved`, `Holds`, `NameOf`
   and `SolvesOf`), and `render.gno` the gnoweb pages.

## Why the code is shaped the way it is

On gno.land a transaction pays for the code it loads as well as the code it
runs. These numbers were measured on gnodev v1.8.1:

- Each function of a package is a slot in the package block, which every
  transaction reads: about 300 B and ~6k gas each. Each function is also a
  stored object, ~70k gas to load on first call. Each method of a type costs
  every transaction that uses the type ~13.5k. A closure costs none of these.
- Each source file whose code runs costs ~70k gas for its file block.
- `strings` is interpreted Gno. `strings.HasPrefix` six times in a Join cost
  ~50k gas, and the same checks written as inline slice comparisons cost ~10k.
  `markdown.MatchCharsetN` is native, so `kit.Clean` and `kit.IsWord` use it.

So `world.gno` holds everything a command runs, in one file. The builders' and
the government's calls are in `build.gno`. Pages and reads are closures inside
`Render` and the read functions. Helpers that most commands call are methods;
helpers that one function calls are written where they are used. Merging ten
files into one took 0.38M gas off a look. Inlining thirteen rarely called
methods took 0.21M off every transaction. In all, a look went from 7.48M to
6.70M, a Join from 9.69M to 8.26M, and the world's deployment from 146 KB to
118 KB. The typed reads, added afterwards, cost every Join and Do 19,580 gas
more and the deployment 3,152 B: on gnodev v1.8.1 on 14 December 2026 the
world stored 121,539 B (384.9M gas, test files included). The comment at the
top of `world.gno` has the details.

## Safety, in three places

- **The world never trusts a room.** `kit.Validate` checks every reply against
  the world's limits, and the world cleans and caps all text. Item grants are
  stamped with the issuing room's path. A room can change only its own state
  and what its reply asks for. The attack suite plays 22 hostile realms
  against these rules.
- **Rooms with code wait for review.** A room with a handler or describe func
  registers unlisted, and nobody can walk in until the stewards list it.
- **Succession.** Once a successor world accepts, v1 stands still: commands get
  a "moved" line, and Join, building and flags are refused. Money and
  ownership calls still work. The successor can take each room's code with
  `Handover`, and `RoomJSON`, `PlayerJSON` (with `progress`) and `JournalJSON`
  carry the rest. The attack suite's `TestSuccession` covers all of it.
