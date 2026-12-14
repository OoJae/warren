# Brand grids

The mark and the wordmark, drawn on pixel grids like the sprites beside them.
`tools/tiles/brand.mjs` turns them into every brand file; nothing here is
edited by hand downstream.

| File | Grid | Characters |
|---|---|---|
| `mark-32.txt` | 32 × 32 | `.` clear, `0`–`f` the palette (`../palette.txt`) |
| `mark-16.txt` | 16 × 16 | the same |
| `wordmark.txt` | 60 × 9 | `.` clear, `#` ink (drawn in warm white or ink) |

After editing a grid:

```sh
node tools/tiles/brand.mjs          # writes the files below
node tools/tiles/brand.mjs --check  # CI: exits 1 if any is stale
```

It writes:

- `web/src/brand/brand_gen.ts`: the palette and its names, the shade, lamp
  and crystal steps, and the three grids.
- `web/src/landing/voxel/grids_gen.ts`: every sprite grid of
  `../sprites`, for the front page's voxel renderer.
- `web/public/brand/`: `mark.svg`, `mark-16.svg`, `favicon.svg`,
  `wordmark.svg`, `wordmark-ink.svg`, `lockup.svg`, `lockup-ink.svg`,
  `lockup-stacked.svg`, and three palette PNGs: `touch-icon.png` (180),
  `favicon-32.png` and `social.png` (1200 × 630, the Commons lit in
  dithered steps).

The PNGs are checked by their pixels, not their bytes, so a different zlib
cannot fail the check. The rules for using the mark are in
[docs/brand.md](../../../docs/brand.md).
