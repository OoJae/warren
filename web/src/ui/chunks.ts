// Loading a part of the client on demand, with some patience. For a few
// seconds after a deploy, the host can answer a new chunk's address with the
// site's page instead of the script (seen on Cloudflare Pages: text/html
// where JavaScript should be), and the import fails. Chromium asks again on
// the next import of the same address, so waiting and trying again gets the
// chunk; a browser that keeps the failure gets one reload of the page for a
// whole page's chunk.

const WAITS: readonly number[] = [1000, 3000, 8000];

/** load, and on a failure wait and load again, once after each of `waits` ms. */
export async function retrying<T>(load: () => Promise<T>, waits: readonly number[] = WAITS): Promise<T> {
  for (const ms of waits) {
    try {
      return await load();
    } catch {
      await new Promise((r) => setTimeout(r, ms));
    }
  }
  return load();
}

const RELOADED = "warren.chunk-reload";
const ONCE_IN = 60_000;

/**
 * For a whole page's chunk, once retrying has given up: reload the page, so a
 * browser that keeps a failed import starts afresh. At most once a minute,
 * and never without storage to remember it by, so it cannot loop: otherwise
 * the failure stands, for ChunkBoundary to show.
 */
export function orReload<T>(e: unknown): Promise<T> {
  try {
    const last = Number(sessionStorage.getItem(RELOADED)) || 0;
    if (Date.now() - last > ONCE_IN) {
      sessionStorage.setItem(RELOADED, String(Date.now()));
      location.reload();
      return new Promise<T>(() => { /* the page is going */ });
    }
  } catch {
    // no storage: no reload
  }
  return Promise.reject(e instanceof Error ? e : new Error(String(e)));
}
