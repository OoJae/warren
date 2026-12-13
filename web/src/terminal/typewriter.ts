// The typewriter (docs/design-web.md §5.6): the newest block of world lines
// reveals at 900 chars/s, at most 600 ms a block.

export const CHARS_PER_SEC = 900;
export const MAX_BLOCK_MS = 600;

/** chars/ms so that `total` characters take at most MAX_BLOCK_MS. */
export function rateFor(total: number): number {
  return Math.max(CHARS_PER_SEC / 1000, total / MAX_BLOCK_MS);
}

/**
 * How many characters of each line are visible `elapsed` ms into a block,
 * lines revealing one after another.
 */
export function revealed(lengths: readonly number[], elapsed: number): number[] {
  const total = lengths.reduce((a, b) => a + b, 0);
  let budget = Math.floor(Math.max(0, elapsed) * rateFor(total));
  return lengths.map((n) => {
    const v = Math.min(n, budget);
    budget -= v;
    return v;
  });
}

export function blockDone(lengths: readonly number[], elapsed: number): boolean {
  const r = revealed(lengths, elapsed);
  return r.every((v, i) => v >= (lengths[i] ?? 0));
}
