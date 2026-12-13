// Is the visitor active? Polling is faster while they type (docs/design-web.md §3.9).

let last = Date.now();

export function touch(): void {
  last = Date.now();
}

export function isActive(now = Date.now()): boolean {
  return now - last < 120_000;
}

/** RoomJSON poll interval: 4 s (≈ one Onyx block) while active, 12 s when idle. */
export function roomInterval(now = Date.now()): number {
  return isActive(now) ? 4_000 : 12_000;
}
