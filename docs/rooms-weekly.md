# Rooms: the weekly errand, the Portal Hall's wings, and windows

Four rooms and one package, built after the launch. All five are live on Onyx since 14 December 2026, placed by `tools/extras.sh -n onyx weekly` (the rooms listed by the stewards and dug in, both wings open); none is on mainnet.

| Package | What it is |
|---|---|
| `r/nym-warren001/rooms/almanac/v1` | The Almanac: a book that asks each week for items made in other rooms, and counts the weeks in a row a player brings them. |
| `r/nym-warren001/rooms/belfry/v1` | The Belfry: one rubbing of the great bell a week for each player, for the Almanac. |
| `r/nym-warren001/rooms/eastwing/v1`, `.../westwing/v1` | Two wings of the Portal Hall that builders dig portals from. |
| `p/nym-warren001/window/v1` | Turns `world.SceneSVG` into a Markdown image any realm's `Render` can show. See its README. |

Test fixtures, never deployed: `fixtures/copyist` (look-alike rubbings,
charts and leaves), `fixtures/nook` and `fixtures/attic` (builders' rooms for
the wings' tests), `fixtures/hall` (a stand-in for the Portal Hall, so that
the wings' tests need not import the launch room), `fixtures/window` (a realm
other than the world that shows a live room through `p/window`).

## Placing them

Signed by the launch key, which owns the Commons and the Portal Hall and,
having deployed them, the four rooms.

Every call below names the new rooms by package path, never by slug. A slug
goes to whichever room registers first, and none of these four is reserved
(the world reserves only the launch rooms' slugs). If someone else's room
took `almanac` first, this Almanac would be `almanac-2`, and
`Propose("list", "almanac", …)` would list the other room, and
`Dig("commons", "west", "almanac", "east")` would dig into it. After the
deploys, `RoomJSON(path)` shows each room's slug. The wings' signposts also
name the wing by its path (`ctx.Room`), so they stay true whatever slug the
wing gets. On Onyx on 14 December 2026 all four slugs were free, and the
hall's only exit was `north` and the Commons' only exit `south`.

Dig the wings before any other exit of the hall, so that they take the cells
beside it (see Map cells below):

```
addpkg  gno.land/p/nym-warren001/window/v1
addpkg  gno.land/r/nym-warren001/rooms/belfry/v1
addpkg  gno.land/r/nym-warren001/rooms/almanac/v1
addpkg  gno.land/r/nym-warren001/rooms/eastwing/v1
addpkg  gno.land/r/nym-warren001/rooms/westwing/v1
stewards.Propose("list", "gno.land/r/nym-warren001/rooms/almanac/v1",  <reason>)   # each room has code, so it registers unlisted;
stewards.Propose("list", "gno.land/r/nym-warren001/rooms/belfry/v1",   <reason>)   # at the council's threshold of 1 each runs at once;
stewards.Propose("list", "gno.land/r/nym-warren001/rooms/eastwing/v1", <reason>)   # with a larger council, other stewards Approve(id)
stewards.Propose("list", "gno.land/r/nym-warren001/rooms/westwing/v1", <reason>)
world.Dig("portalhall", "east", "gno.land/r/nym-warren001/rooms/eastwing/v1", "west")
world.Dig("portalhall", "west", "gno.land/r/nym-warren001/rooms/westwing/v1", "east")
world.SetOpen("gno.land/r/nym-warren001/rooms/eastwing/v1", true)
world.SetOpen("gno.land/r/nym-warren001/rooms/westwing/v1", true)
world.Dig("commons", "west", "gno.land/r/nym-warren001/rooms/almanac/v1", "east")
world.Dig("gno.land/r/nym-warren001/rooms/almanac/v1", "up", "gno.land/r/nym-warren001/rooms/belfry/v1", "down")
```

The stewards keep each reason for good. These were checked against the code
and are under the 200-byte limit:

- Almanac: `Code read in full: it keeps nothing in its own realm (a player's week, streak and grace are flags the world keeps), exports only a constant, and its handler starts with kit.Check.`
- Belfry: `Code read in full: it keeps nothing in its own realm (a player's last week is a flag the world keeps), exports only a constant, and its handler starts with kit.Check.`
- Each wing: `Code read in full: only words and moves through its own exits, no state of its own, exports nothing, and its handler starts with kit.Check. Its owner opens it to builders once dug in.`

Every call above, with these reasons, ran on the local chain described under
Cost.

**Map cells.** After the launch layout, with nothing else dug from the hall
first: east wing (1,1), west wing (-1,1), Almanac (-1,-1), Belfry (-2,-2), the
last found by the map's search from "up". Asserted in `eastwing_test.gno` and
`almanac_test.gno`, and seen on the local chain. The wings' cells depend on
order. An exit of the hall that is not a compass direction takes the first
free cell around the hall, (-1,1) and then (1,1). So if the Lost Index arc's
`Dig("portalhall", "glass", …)` (docs/arc.md) or the Registry's
`Dig("portalhall", "ledger", …)` runs first, those rooms take the wings'
cells, and the wings land at (2,0) and (-2,0), beside the Library and the
Tinker's Workshop. No exit names collide. The arc's `Dig("commons", "east",
"vault", …)` lands at (0,-2) and leaves the Almanac's cell alone. Both
orders were checked in a throwaway `gno test` (not committed) that dug the
launch layout, two non-compass exits from the hall, the wings, and the
Commons' east and west.

**Local chains.** The web client's end-to-end seed (`web/e2e/support/chain.ts`,
also run by `npm run node:dev`) digs the hall's `east` to its test room
`lab` and `west` to `hog`. The sandbox's seed (`tools/sandbox/seed.ts`) digs
the hall's `east` to its garden. On those chains the two wing Digs above
fail, because the hall already has those exits. If the wings join
`tools/launch.sh`, those seeds need other exits.

## The weekly errand

The week is `height / 172300`. That is 7.0 days at mainnet's 3.51 s a block
(20,000 blocks, measured on 14 December 2026). On Onyx, at 3.55 to 3.67 s,
it is 7.1 to 7.3 days (3.58 s over the 20,000 blocks before 12:22 UTC that
day). Nothing turns the page: each command reads the height. At 12:22 UTC
on 14 December 2026 mainnet was at block 2,279,418 (week 13, page 1) and
Onyx at 1,854,477 (week 10, page 4).

Week n asks for page n % 6:

| Page | Takes | Looks at |
|---|---|---|
| 0 | a brass lens (Tinker's Workshop) | |
| 1 | a bell rubbing of that week (Belfry) | |
| 2 | a bell rubbing of that week | the star chart (Observatory) |
| 3 | a brass lens and a bell rubbing of that week | |
| 4 | a bell rubbing of that week | the silver feather (Lamplit Library) |
| 5 | a brass lens | the star chart |

- Items are checked by the realm that minted them, which the world stamps on
  each item. A look-alike from another realm is refused, and the refusal
  names its maker.
- Only renewable items are taken. The tinker grinds a new lens for anyone
  who carries the library's feather and no lens, and the Belfry gives one
  rubbing a week. The feather and the chart are made once per player, so the
  Almanac only looks at them. `TestPages` checks both rules for every page.
- A streak is three flags the world keeps for the player in the Almanac:
  `wk`, `streak` and `grace`. A week in a row adds one. One missed week is
  forgiven once per streak; after that, a gap starts a new streak. The page
  tells a reader who missed last week that bringing this one uses the
  forgiven week. A streak counts an account, not a person, and an account
  that leaves the world and joins again starts with no streak.
- Each errand gives a leaf, "leaf of week 12, streak 3", minted by the
  Almanac. A player who carries one brings it with the next errand, and the
  Almanac takes it back as it gives the new one. Likewise the Belfry takes
  back an older rubbing ("ring bell with rubbing") before it gives a new
  one. A player holds one of each, so no command names a stack of them (see
  Cost).
- The Belfry gives no rubbing into full hands (24 items), where it would
  fall to the floor for anyone to take. The week stays open until the player
  frees a hand. Every errand takes an item before it gives the leaf, so the
  leaf always fits.
- Neither room stores anything in its own realm. On the local chain, the
  world was the only realm with a storage event in any of the 130 `Do`
  transactions. Each room's refusal filetest shows the same under
  `gno test -v`.

To add an errand, add a case to `page` in `errands.gno` and raise `pages`.
A package cannot be replaced at its path, so new errands mean
`rooms/almanac/v2`. The leaf carries the week and the streak in its name, so
a v2 can take a v1 leaf and carry the streak on. Any builder's room can be a
station: an errand names the realm that mints the item.

## The wings

A wing is a room with code, so the stewards must list it. A room without
code would be listed at once. But then a bare portal name or "enter <name>"
would go to the world, which has no such verb and answers
`"<name>" is not a command here. Did you mean go <name>?` (`dispatch` and
`unknownVerb` in `world.gno`). On the local chain, in a builder's room with
no code and an exit named `garden`, `garden` got exactly that answer,
`enter garden` got `"enter" is not a command here.`, and only `go garden`
went through. The wing's code
turns `<name>`, `enter <name>` and `step <name>` into a move through that
exit, and "hall" goes back. A wing does not declare "go", so a plain move
runs no wing code.

The signpost tells builders to dig with the wing's path:
`Dig("gno.land/r/nym-warren001/rooms/eastwing/v1", "cellar", "gno.land/r/you/cellar/v1", "out")`.

Capacity: a room has at most 12 exits. The hall keeps north (the Threshold)
and gives east and west to the wings, which leaves 9 exits for builders. Each
wing keeps one way back and has 11. That makes 31 builders' portals, against
11 in the hall alone today. Every other exit dug from the hall takes one
away: the arc's `glass` and the Registry's `ledger` would leave 29. Each
builder may open one portal in each of the three rooms.

The Portal Hall's own code is frozen, so it treats the wings' doorways as
portals. Once they are dug, its signpost counts two portals open before any
builder has dug one, and stepping east or west makes the others in the hall
hear "The east portal flares and hums, and … steps through it." Its signpost
does not mention the wings.

## Cost

Measured on a local gnodev v1.8.1, started with `startNode` and
`launchWorld` from `web/e2e/support/chain.ts` (tools/launch.sh, without the
end-to-end seed), on 14 December 2026. The code was this branch's, after the
review's changes. Packages were deployed without their tests, as
`tools/launch.sh -T` does. One byte of storage is 100 ugnot of deposit.

| Deploy | Gas | Storage | Deposit |
|---|---|---|---|
| `p/window` | 8,859,090 | 4,482 B | 0.448 GNOT |
| `rooms/belfry` | 36,056,581 | 14,344 B | 1.434 GNOT |
| `rooms/almanac` | 49,597,068 | 24,874 B | 2.487 GNOT |
| `rooms/eastwing` | 39,807,700 | 18,497 B | 1.850 GNOT |
| `rooms/westwing` | 40,133,230 | 18,453 B | 1.845 GNOT |

| Placing | Gas | Storage |
|---|---|---|
| `Propose("list", …)` with the reasons above, each of four | 14.5M to 15.1M | 412 to 490 B |
| `Dig` hall to each wing, both ways | 15.1M, 15.2M | 4,061 B, 4,057 B |
| `SetOpen`, each wing | 6.9M | 0 |
| `Dig` Commons to Almanac, Almanac to Belfry | 15.3M, 14.1M | 4,049 B, 4,043 B |
| A builder's `Dig` into a wing, by the wing's path: with a way back / without, into a room not yet on the map | 14.3M / 14.9M | 4,122 B / 2,694 B |
| A second portal by the same builder in the same wing | refused: "you already have an exit from eastwing; an open room gives each builder one" | |

A portal dug without a way back strands whoever walks through it until they
type `home`. That is the builder's choice; the signpost's example digs one.

Visitor commands. Later weeks were played in copies of the Almanac and the
Belfry at local scratch paths, with a week of 16 blocks. The copies differ
from the real rooms only in that number and in the Belfry path the Almanac
checks.

| Command | Gas | Storage |
|---|---|---|
| `present lens` (first errand, first leaf) | 12,860,847; 13,574,915 in the copy | 1,003 B; 1,357 B |
| `present rubbing and leaf` (page 1) | 16,674,094 | -719 B |
| `present lens and rubbing and leaf` (page 3, one week forgiven) | 17,802,089 | -1,531 B |
| `present feather and rubbing and leaf` (page 4) | 17,848,496 | -719 B |
| `present lens` with no lens (refused) | 8,737,677 | 0 |
| `read almanac` | 9.3M to 10.3M | 0 to 6 B |
| `ring bell` (a rubbing, first in the room / later weeks) | 11,422,194 / 11.7M to 12.1M | 1,457 B / 953 to 1,405 B |
| `ring bell` when this week's rubbing was taken already | 9.6M to 9.8M | 98 B |
| `ring bell` while carrying an older rubbing (refused) / `ring bell with rubbing` | 9,905,795 / 13,914,976 | 98 B / 98 B |
| walking into a wing from the hall (the hall's portal echo included) | 10.5M to 10.6M | 169 to 312 B |
| `read signpost` in a wing | 8.7M | 0 |
| a bare portal name / `enter <name>` / `hall` in a wing | 10.2M to 10.3M / 10,434,557 / 10,411,575 | 214 to 218 B / 66 B / 72 B |

The largest deposit any of these takes is 1,457 B (0.146 GNOT), under the
0.3 GNOT confirm prompt, and the most gas is 17,848,496, under 20M. Pages 2
and 5 (the star chart) were not played on chain; `TestSeason` plays them. A
refused ring still rings the bell for the others in the tower, so it stores
its echo (98 B) in the room's log, which is a ring of fixed size.

Full hands. The world's cost for a command grows with each held item the
command names, about 0.7M gas an item, whatever the room. These figures come
from the build's own local run, on the code before this review. The review
did not change `present`, and it did not repeat this run. With 23 items held:

| Command | Items named | Gas |
|---|---|---|
| `polish` (the Almanac answers "not a command" at once) | 0 | 10,843,614 |
| `polish lens and rubbing and leaf` (same) | 22 | 26,767,103 |
| `x rubbing` (a world verb) | 20 | 32,280,038 |
| `present lens and rubbing and leaf` | 22 | 32,154,508 |

A player who follows the rooms' own instructions carries one leaf and one
rubbing, so the errand names three items. To name 22, a player must collect
look-alikes or gifts. That cost is the world's, and with full hands the 20M
limit for a visitor command does not hold in any room.

`p/window` on the same chain: the test realm `fixtures/window`, deployed
there only (16,331,238 gas, 2,435 B), was served by the local gnoweb as
`<a href="/r/nym-warren001/world/v1:ghost/commons"><img src="data:image/svg+xml;charset=utf-8,%3Csvg…">`.

## Onyx

Onyx runs the Warren at commit 3b45dfc. The `.gno` files of kit, grammar,
scene, templates, mapsvg, kittest, world, stewards and the five launch rooms,
read with `vm/qfile` on 14 December 2026, are byte for byte those of 3b45dfc.
Only `gnomod.toml` differs: the chain adds its `[addpkg]` record. The new
packages' tests pass in a scratch tree of 3b45dfc with the new packages
copied in, after this review's changes too. The window README's snippet
passes there as well, against both that world and this one. None of the new
paths exists on Onyx yet.
