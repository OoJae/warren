// The brand's pages: they render outside the game's shell (no top bar, no
// dialogs), in a chunk of their own, with the display and body faces that
// the game never loads.

export const MARKETING_ROUTES: ReadonlySet<string> = new Set(["/", "/how-it-works", "/builders", "/agents", "/brand"]);

export function isMarketing(path: string): boolean {
  return MARKETING_ROUTES.has(path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path);
}

/** The faces the brand's pages set first: preloaded at boot on those pages only (main.tsx). */
export const MARKETING_FONTS: readonly string[] = [
  "/fonts/IMFellEnglish-Roman.woff2",
  "/fonts/IMFellEnglish-Italic.woff2",
  "/fonts/AtkinsonHyperlegibleNext-Variable.woff2",
];
