# Warren's brand

Warren's rooms are drawn by the chain in 16 colours, on a pixel grid. The
brand adds nothing to that art. It uses the same palette and the same
pixels, and its type frames them without competing. The live sheet is the
`/brand` page; this file is the reasoning behind it.

## The front page's one job

A visitor should walk into the Commons as a ghost, in one click and without a
wallet, and leave having seen that every room is someone's program.

## Mark and wordmark

- **Mark.** A W dug as tunnels through soil, under a strip of moss. The left
  chamber holds a lantern: someone is home. It has two grids:
  - `tools/tiles/brand/mark-32.txt`, used from 64 px up;
  - `mark-16.txt`, used from 16 to 63 px.
- **Wordmark.** WARREN on the same pixel grid as the mark, with two-pixel
  stems: `wordmark.txt`.
- **Lockups.**
  - Horizontal: the 16-pixel mark, a gap of 6 art pixels, then the wordmark.
  - Stacked: the 32-pixel mark centred above the wordmark.
- **Rules:**
  - **Clear space:** two of the mark's own pixels on every side.
  - **Scale:** whole numbers only, never smoothed.
  - **Never** recolour it, outline it, round it or set it on a gradient.
- **Favicon and touch icon:** the mark. The lantern (`web/public/favicon.svg`)
  stays as the game's lantern icon.

## Colour

The pages use six of the sixteen colours. The other ten belong to the art.

| Role | Colour | Use |
|---|---|---|
| Burrow | `#14101a` | the page |
| Shadow | `#2b2233` | surfaces, rules |
| Stone | `#9a8a7c` | labels, secondary text |
| Parchment | `#d9c9a8` | body text |
| Warm white | `#fff4d6` | headlines |
| Lantern gold | `#f2b84b` | the one accent: the primary action, focus, a lit lantern |

The brand sheet measures each colour's contrast on Burrow, and
`web/test/brand.test.ts` checks that every text colour passes WCAG AA.

## Light

No colour is ever blended. Light changes a colour only by whole steps
through the sixteen:

- **Shade:** a face turned away from the light takes the next darker colour
  (`darkStep`).
- **Pools:** a lamp's pool lifts a colour one step warmer (`warmStep`); a
  crystal's or a live portal's lifts it one step cooler (`coolStep`).
- **Edges:** a pool's edge is dithered with a 4×4 ordered matrix, never faded.

`tools/tiles/brand.mjs` holds the three tables. They feed the brand sheet,
the social card and the voxel renderer's shader.

## Type

| Face | Job | Why |
|---|---|---|
| IM Fell English, roman and italic | headlines, with one italic word each | Warren is a book you type into. The Fell types are 17th-century print. |
| Atkinson Hyperlegible Next | body text | Drawn for readers with low vision; the game treats legibility as a feature too. |
| Departure Mono | the world's own voice: commands, realm paths, labels, counts | the game's face, on its 11 px grid |

- **Licence:** all three are under the SIL Open Font License, and the
  licence texts are in `web/public/fonts/`.
- **Subsets:**
  - Fell: basic Latin and typographic punctuation, kern and liga.
  - Atkinson: Latin-1, kern, liga, tnum and case.
- **Loading:** the game loads only Departure Mono. Fell and Atkinson load
  only on the brand's pages: they are preloaded when the page is one of
  them, and declared in `marketing.css`. Fallback faces sized to their
  metrics keep the swap from moving the page.
- **Budgets** (`web/scripts/size.mjs`): 40 KB for the game's fonts, 110 KB for
  the pages' fonts.

## Motion

Two moments are choreographed; everything else is feedback.

1. **Arrival.** The headline rises line by line through a mask:
   `--ease-out`, 1.1 s, 0.08 s between lines.
2. **The dig.** The front page's rooms go from pixels to voxels (below).

Feedback is pixel-honest:

- A button presses down 2 px in two steps.
- Rooms dissolve in a four-step dither, as they do in the game.

**Reduced motion** (the system setting, or the game's own setting): the dig
shows still pictures, the headline is simply there, and nothing moves.

## The dig

The front page is a cut through the burrow, and scrolling digs down it.

- **Layout.** One WebGL2 canvas sits fixed behind the page and draws each room
  at its place in the page. The page scrolls natively, so keyboard and
  assistive technology work as usual. Only each room's turn is eased; a
  room's position follows the page exactly.
- **The Commons.** At the top of the page the canvas does not draw it at all:
  the hero shows the chain's own picture (`scene.svg`), pixel for pixel. Once
  the page starts to move, the canvas takes over. The floor folds down about
  the wall's foot, the pieces stand up and the room turns: the flat picture
  becomes a room you could stand in.
- **The rooms below.** Each arrives as a flat picture and unfolds as it
  reaches the middle of the screen.
- **The last chamber.** An empty, unlit cave: "This one is yours". It lights
  when you reach for "Build a room".

How the rooms are built (`web/src/landing/voxel`):

- `mesh.ts` builds each room from the sprite grids:
  - The wall is a slab.
  - The floor is a slab with the soil showing in layers at its cut edges.
  - Each piece is thickened from its outline inward, so it reads as a solid
    rather than a cut-out.
  - Faces of one colour on one plane are merged, and faces between two solid
    voxels are never built.
- `renderer.ts` and `shaders.ts` draw them:
  - The camera is orthographic, with no antialiasing.
  - Colour comes by palette index. Light comes only as the steps above,
    dithered in art space, so the pools stay put as a room folds.
- `scroll.ts` holds the poses as pure functions of a room's place on screen.

What the dig shows:

- **Data.** The rooms are read live from `RoomJSON`; the fallbacks in
  `landing/chambers.ts` are the specs the realms deployed.
- **The one try-it.** "pull lever" flips the Tinker's lever on the page only,
  with the room's own replies from `tinker.gno`. The page says it is a
  preview, and that in the world it is a transaction.
- **Without WebGL2,** or when the context is lost, the pictures stay.

## Copy

- Name no other project.
- Claim no "first" or "only".
- Never imply that Warren is an official Gno.land product; the footer says it
  is not.
- Every number on a page is read from the chain or measured.
- Quote the world's own text where possible: the rooms' blurbs and replies.

## Files

| Path | What |
|---|---|
| `tools/tiles/brand/` | the mark and wordmark grids (README there) |
| `tools/tiles/brand.mjs` | generates `web/src/brand/brand_gen.ts`, `web/src/landing/voxel/grids_gen.ts` and `web/public/brand/*`; CI runs `--check` |
| `web/src/brand/` | `Mark`, `Wordmark`, `Sprite`, the pixel-path helper, the contrast measure |
| `web/src/marketing/` | the pages' shell, routes, styles and the brand sheet |
| `web/src/landing/` | the front page and the dig |
