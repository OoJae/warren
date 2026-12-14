// A sandbox build's first step (docs/design-web.md §3.3): before any module
// reads `network`, ask the sandbox's /health for the chain id it runs now,
// which changes at every nightly wipe. Until it answers "up", the page shows
// a plain notice with a Try again button instead of a broken app, and tries
// again by itself. Built with the DOM's own calls: React is not mounted yet,
// and nothing here is markup from a string.

import { HealthError, type SandboxHealth, readHealth } from "./health.ts";

/** Why the app cannot start yet. */
export type BootProblem = "unreachable" | "resetting" | "failed" | "bad";

/** What the notice says for each problem, and how soon it tries again by itself (null: only on a click). */
export const BOOT_NOTICE: Readonly<Record<BootProblem, { title: string; text: string; retryMs: number | null }>> = {
  unreachable: {
    title: "The sandbox cannot be reached",
    text: "Its server did not answer. It may be down for a moment, or this page may have no connection. This page tries again every 30 seconds.",
    retryMs: 30_000,
  },
  resetting: {
    title: "The sandbox is being reset",
    text: "Its chain is wiped and the Warren launched again, which takes a minute or two. This page opens by itself when it is back.",
    retryMs: 10_000,
  },
  failed: {
    title: "The sandbox is down",
    text: "Its last reset did not finish. It tries again by itself every 15 minutes; this page checks every minute.",
    retryMs: 60_000,
  },
  bad: {
    title: "The sandbox cannot be reached",
    text: "Something answered at the sandbox's address, but not as a Warren sandbox does. This build may point at the wrong server.",
    retryMs: null,
  },
};

export interface BootOptions {
  readonly rpcUrl: string;
  /** where the notice goes; null shows nothing (the loop still runs) */
  readonly root: HTMLElement | null;
  readonly fetch?: typeof fetch;
  /** resolves after `ms`; tests make it instant */
  readonly wait?: (ms: number) => Promise<void>;
  /** called with each problem shown, for tests and logs */
  readonly onProblem?: (p: BootProblem) => void;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Shows the notice for `p` in `root`; resolves on Try again, or after the problem's own wait. */
function notice(root: HTMLElement | null, p: BootProblem, wait: (ms: number) => Promise<void>): Promise<void> {
  const n = BOOT_NOTICE[p];
  if (root === null) return wait(n.retryMs ?? 30_000);
  const doc = root.ownerDocument;
  const page = doc.createElement("div");
  page.className = "page page-narrow nothing boot-notice";
  page.setAttribute("role", "alert");
  const h = doc.createElement("h1");
  h.textContent = n.title;
  const text = doc.createElement("p");
  text.className = "muted";
  text.textContent = n.text;
  const actions = doc.createElement("p");
  actions.className = "nothing-actions";
  const button = doc.createElement("button");
  button.type = "button";
  button.className = "btn btn-gold btn-m";
  button.textContent = "Try again";
  actions.append(button);
  page.append(h, text, actions);
  root.replaceChildren(page);
  doc.title = "Warren sandbox";
  return new Promise((resolve) => {
    button.addEventListener("click", () => {
      button.disabled = true;
      button.textContent = "Trying…";
      resolve();
    }, { once: true });
    if (n.retryMs !== null) void wait(n.retryMs).then(resolve);
  });
}

/**
 * The sandbox's health once it is up: the page's chain id for its whole
 * life. Never gives up: an unreachable or resetting sandbox keeps the notice
 * on screen until it answers.
 */
export async function bootSandbox(o: BootOptions): Promise<SandboxHealth> {
  const wait = o.wait ?? sleep;
  for (;;) {
    let problem: BootProblem;
    try {
      const h = await readHealth(o.rpcUrl, o.fetch);
      if (h.phase === "up") {
        o.root?.replaceChildren();
        return h;
      }
      problem = h.phase === "failed" ? "failed" : "resetting";
    } catch (e) {
      problem = e instanceof HealthError && e.bad ? "bad" : "unreachable";
    }
    o.onProblem?.(problem);
    await notice(o.root, problem, wait);
  }
}
