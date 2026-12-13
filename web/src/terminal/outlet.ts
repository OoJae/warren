// A way for the shell (dialogs, the session panel) to print what the world
// answered through the terminal of the room on screen, with the same
// classification and clickable tokens as a typed command. The room view
// registers the printer while it is mounted.

export interface WorldPrint {
  /** the player's name, so the world's "You…" lines and their own speech read right */
  readonly self: string | null;
  /** the slug the player is now in, when the call moved them (its look is already in `lines`) */
  readonly arrive: string | null;
}

type Printer = (lines: readonly string[], p: WorldPrint) => void;

let printer: Printer | null = null;

export function setWorldPrinter(p: Printer | null): void {
  printer = p;
}

/** Print world output; false when no room view is mounted (the caller may say it another way). */
export function printWorld(lines: readonly string[], p: WorldPrint): boolean {
  if (!printer) return false;
  printer(lines, p);
  return true;
}
