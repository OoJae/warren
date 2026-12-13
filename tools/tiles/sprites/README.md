# Warren scene sprites

Every sprite-state of the scene vocabulary (docs/design-core.md §5.4) is one
text grid in this directory. These grids are the source of truth: the scene
renderer's tables are generated from them, never edited by hand.

## Format

- Exactly 16 lines of exactly 16 characters, newline-terminated.
- `.` is transparent; `0`–`9`, `a`–`f` index the 16-colour palette in
  `../palette.txt`.
- One file per state: `<name>.txt` for stateless sprites,
  `<name>.<state>.txt` for stateful ones. The default state is the first one
  listed in the vocabulary: `lever.up`, `chest.closed`, `door.closed`,
  `book.closed`, `crystal.dim`, `window.day`, `cauldron.cold`, `gear.still`,
  `portal.dormant`, `warden.awake`, `cat.asleep`, `owl.awake`,
  `candle.lit`, `torch.lit`, `lantern.lit`, `trapdoor.closed`.
- Walls and floors share names in the spec (`bg=stone`, `floor=stone`), so
  their files carry a prefix: `wall-<name>.txt` and `floor-<name>.txt`. They
  are fully opaque. Walls tile seamlessly left-to-right across row 0; floors
  tile seamlessly in both directions across rows 1–7.

## Conventions the renderer relies on

- **Avatar tint.** In `avatar.txt`, palette index `f` marks the tintable
  cloth and nothing else. The renderer emits those pixels as `currentColor`
  and sets `color` per player on the `<use>`. In every other sprite `f` is
  the ordinary crystal/sky blue.
- **Flames.** In the `lit` states of candle, torch and lantern, indices `a`,
  `b` and `6` are used only for flame and glow pixels, and the `out` states
  use none of them — so the renderer can flicker exactly the flame.
- **Gear.** Both gear states are point-symmetric about the tile centre (8,8),
  so `gear.turning` can spin in place with `<animateTransform>`.
- **Arch.** Columns 7 and 8 of `arch.txt` are identical, so the arch can be
  three-sliced (left half, middle column repeated, right half) into the
  two-tile north doorway at x = 5–6.
- **Sleepers' z.** In `warden.asleep`, `cat.asleep` and `owl.asleep` the
  parchment index `5` in the top-right quarter (x ≥ 12, y < 8) is the `z`
  and nothing else, so the renderer can blink exactly the `z`. Keep the rest
  of the sprite off `5` there.
- **Wisp.** Rows 0–13 of `wisp.txt` are the flame, which bobs a pixel; rows
  14–15 are its shadow, which stays put, so keep the flame off them. The
  wisp has no ink outline (it is light) and casts a cool pool of light.

## Style

- One light source, top-left: highlights on top and left edges, shade on
  bottom and right.
- Outlines are selective: ink `0` (or deep shadow `1`) where a silhouette
  needs separating, not a uniform black box.
- Three or four shades per material (stone `2 3 4 5`, wood `7 8 9`, brass
  `8 9 a`, moss `c d`, crystal `e f 6`).
- Floors sit in the darker half of each ramp so props stand out on them
  (sand is the one light floor; its ripples stay sparse). Floors are judged
  tiled across a whole 12×7 room, not one tile: anything distinctive in a
  floor tile repeats 84 times, so floors keep to long planks, large slabs
  and small sparse motifs.
- Props that stand on the floor carry a contact shadow in `1` just past the
  bottom-right of their base (light comes from the top-left); the rug's is
  its one-pixel under-edge. Wall-mounted and flush pieces (window, banner,
  torch, arch, ladder, trapdoor) have none, and neither do the gears, which
  must stay point-symmetric.
- Wall-mounted pieces (window, banner, torch, arch) also read on the floor;
  props sit on the bottom rows of their cell. Every wall ends in an ink row,
  which is the wall/floor line.
- Players are small hooded wanderers with rabbit ears (it is a warren); the
  statue is a stone rabbit in profile, so the two never read alike.
- Folk are never hooded and never use `f`: the warden shows a face, a white
  beard and a navy cap with a gold badge over a brown coat, and carries a
  red ledger and a brass lantern, so no one takes the keeper for a player.
- Creatures (cat, owl, frog, mole, wisp) sit low in their cell with a
  contact shadow, in one or two strong colours each; their asleep states
  shut the eyes to a line.

## Previews

`node tools/tiles/sheet.mjs` validates every grid and writes
`tools/tiles/out/`: `sheet.png` (+ `sheet.txt`, cell names in order),
`tiling.png` (each wall and floor 3×3, for seams) and composed room mockups.
The mockup specs are checked against §5.1 (≤ 512 bytes, ≤ 24 clauses, known
sprites and states, unique names and cells) and keep off every cell an exit
can claim: `Validate(spec)` cannot see a room's exits, so (1,0) (3,0) (5,0)
(6,0) (8,0) (10,0) (0,4) (11,4) (1,1) (10,6) (5,7) (6,7) are reserved in
every spec. Wall props therefore go at x = 0, 2, 4, 7, 9 or 11.
