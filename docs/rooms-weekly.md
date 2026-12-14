# Rooms: the weekly errand, the Portal Hall's wings, and windows

Four rooms and one package, built after the launch. None is deployed yet.

| Package | What it is |
|---|---|
| `r/nym-warren001/rooms/almanac/v1` | The Almanac: a book that asks each week for items made in other rooms, and counts the weeks in a row a player brings them. |
| `r/nym-warren001/rooms/belfry/v1` | The Belfry: one rubbing of the great bell a week for each player, for the Almanac. |
| `r/nym-warren001/rooms/eastwing/v1`, `.../westwing/v1` | Two wings of the Portal Hall that builders dig portals from. |
| `p/nym-warren001/window/v1` | Turns `world.SceneSVG` into a Markdown image any realm's `Render` can show. See its README. |

Test fixtures, never deployed: `fixtures/copyist` (look-alike rubbings,
charts and leaves), `fixtures/nook` and `fixtures/attic` (builders' rooms for
the wings' tests), `fixtures/window` (a realm other than the world that shows
a live room through `p/window`).

## Placing them

Signed by the launch key, which owns the Commons and the Portal Hall and,
having deployed them, the four rooms. In this order, so that the wings take
the cells beside the hall before any builder's portal does:

```
addpkg  r/nym-warren001/rooms/belfry/v1, almanac/v1, eastwing/v1, westwing/v1
stewards.Propose("list", "almanac",  reason)    # each room has code, so it registers unlisted
stewards.Propose("list", "belfry",   reason)    # at the council's threshold of 1 each runs at once;
stewards.Propose("list", "eastwing", reason)    # with a larger council, other stewards Approve(id)
stewards.Propose("list", "westwing", reason)
world.Dig("portalhall", "east", "eastwing", "west")
world.Dig("portalhall", "west", "westwing", "east")
world.SetOpen("eastwing", true)
world.SetOpen("westwing", true)
world.Dig("commons", "west", "almanac", "east")
world.Dig("almanac", "up", "belfry", "down")
```

`p/nym-warren001/window/v1` is deployed on its own; nothing places it.

Map cells after the launch layout (asserted in `eastwing_test.gno` and
`almanac_test.gno`): east wing (1,1), west wing (-1,1), Almanac (-1,-1),
Belfry (-2,-2), found by the map's search from "up".

## The weekly errand

The week is `height / 172300`. That is 7.0 days at mainnet's 3.51 s a block
(measured over 20,000 blocks on 14 December 2026); on Onyx, at 3.55 to 3.67 s,
it is 7.1 to 7.3 days. Nothing turns the page: each command reads the height.
At 08:40 UTC on 14 December 2026 mainnet was at block 2,275,621 (week 13) and
Onyx at 1,850,774 (week 10).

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
  who no longer carries one, and the Belfry gives one rubbing a week. The
  feather and the chart are made once per player, so the Almanac only looks
  at them. `TestPages` checks both rules for every page.
- A streak is three flags the world keeps for the player in the Almanac:
  `wk`, `streak` and `grace`. A week in a row adds one. One missed week is
  forgiven once per streak; after that, a gap starts a new streak. A streak
  counts an account, not a person.
- Each errand gives a leaf, "leaf of week 12, streak 3", minted by the
  Almanac. A player who carries one brings it with the next errand, and the
  Almanac takes it back as it gives the new one. Likewise the Belfry takes
  back an older rubbing ("ring bell with rubbing") before it gives a new
  one. A player holds one of each, so no command names a stack of them (see
  Cost).
- Neither room stores anything in its own realm. For each room's refusal
  filetest, `gno test -v` lists the realms whose storage changed, and the
  only one is the world.

To add an errand, add a case to `page` in `errands.gno` and raise `pages`.
A package cannot be replaced at its path, so new errands mean
`rooms/almanac/v2`. The leaf carries the week and the streak in its name, so
a v2 can take a v1 leaf and carry the streak on. Any builder's room can be a
station: an errand names the realm that mints the item.

## The wings

A wing is a room with code, so the stewards must list it. A room without
code would be listed at once, but then a bare portal name or "enter <name>"
reaches the world's own parser, which answers `"<name>" is not a command
here`. Measured on a local chain in a copy of the Almanac, which handles no
exit words: `commons` answered `"commons" is not a command here. Did you mean go
commons?`. The wing's code turns `<name>`, `enter <name>` and `step <name>`
into a move through that exit. "hall" goes back. A wing does not declare
"go", so a plain move runs no wing code.

Capacity: a room has at most 12 exits. The hall keeps north (the Threshold)
and loses east and west to the wings, so 9 exits are left for builders. Each
wing keeps one way back and has 11. That is 31 builders' portals; the hall
alone has room for 11. Each builder may open one portal in each of the three rooms.

## Cost

Measured on a local gnodev v1.8.1 with the Warren launched (`npm run
node:dev`), on 14 December 2026. Packages were deployed without their tests,
as `tools/launch.sh -T` does. 1 byte of storage is 100 ugnot of deposit.

| Deploy | Gas | Storage | Deposit |
|---|---|---|---|
| `p/window` | 8,962,777 | 4,482 B | 0.448 GNOT |
| `rooms/belfry` | 36,559,024 | 14,319 B | 1.432 GNOT |
| `rooms/almanac` | 50,486,566 | 24,875 B | 2.488 GNOT |
| `rooms/eastwing` | 39,262,066 | 18,493 B | 1.849 GNOT |
| `rooms/westwing` | 40,711,092 | 18,449 B | 1.845 GNOT |

| Placing | Gas | Storage |
|---|---|---|
| `Propose("list", …)`, each of four | 15.8M to 16.4M | 278 to 345 B |
| `Dig` hall to each wing, both ways | 16.5M, 17.2M | 4,049 B, 4,063 B |
| `SetOpen`, each wing | 8.3M, 8.2M | 0 |
| `Dig` Commons to Almanac, Almanac to Belfry | 16.4M, 15.1M | 4,050 B, 4,049 B |
| A builder's `Dig` into a wing, with a way back / without | 17.0M / 13.3M | 4,172 B / 555 B |

Visitor commands in ordinary play (a player holding at most five items):

| Command | Gas | Storage |
|---|---|---|
| `present feather and rubbing and leaf` (page 4) | 16,025,504 | -722 B |
| `present lens and rubbing and leaf` (page 3, one week forgiven) | 15,966,471 | -1,537 B |
| `present rubbing and leaf` (page 1) | 14,885,744 | -722 B |
| `present lens` (first errand, first leaf) | 12,948,851 | 1,129 B |
| `ring bell` (first rubbing) | 11,413,061 | 1,457 B |
| `ring bell` while carrying last week's rubbing (refused) / `ring bell with rubbing` | 9,690,820 / 12,916,923 | 96 B / 96 B |
| `read almanac` | 8.9M to 10.0M | 0 |
| a bare portal name, `enter <name>` in a wing | 9,855,220, 9,950,271 | 218 B, 66 B |
| `read signpost` in a wing | 8,200,582 | 0 |

The largest deposit any of these takes is 1,457 B (0.146 GNOT), under the
0.3 GNOT confirm prompt. Pages 2 and 5 (the star chart) were not played on
chain; `TestSeason` plays them. Later weeks were played on scratch copies
with a week of 20 blocks, local only. The two refused and renewed rings
come from an earlier local run of the same room code.

Full hands. The world's cost for a command grows with each held item the
command names, about 0.7M gas an item, whatever the room. With 23 items
held:

| Command | Items named | Gas |
|---|---|---|
| `polish` (the Almanac answers "not a command" at once) | 0 | 10,843,614 |
| `polish lens and rubbing and leaf` (same) | 22 | 26,767,103 |
| `x rubbing` (a world verb) | 20 | 32,280,038 |
| `present lens and rubbing and leaf` | 22 | 32,154,508 |

Following the rooms' own instructions, a player carries one leaf and one
rubbing, so the errand names three items. To name 22, a player must collect
look-alikes or gifts. That cost is the world's, and the 20M limit for a
visitor command does not hold there for any room.

## Onyx

Onyx runs the Warren at commit 3b45dfc. The `.gno` files of kit, grammar,
scene, templates, mapsvg, kittest, world, stewards and the five launch rooms,
read with `vm/qfile` on 14 December 2026, are byte for byte those of 3b45dfc.
Only `gnomod.toml` differs: the chain adds its `[addpkg]` record. The new
packages' tests pass in a scratch tree of 3b45dfc with the new packages
copied in. So does the window README's snippet, against both that world and
this one. None of the new paths exists on Onyx yet.
