// What a sandbox page knows of its sandbox after boot: /health as it last
// answered, and whether the RPC has said 503 (being reset) since. The banner
// polls /health every minute, and sooner while the sandbox is being reset;
// any 503 from the RPC asks at once.

import { create } from "zustand";
import { bootedSandbox } from "./booted.ts";
import { type SandboxHealth, readHealth } from "./health.ts";

export interface SandboxState {
  readonly boot: SandboxHealth | null;
  readonly latest: SandboxHealth | null;
  readonly unreachable: boolean;
  readonly rpc503: boolean;
}

export const useSandbox = create<SandboxState>()(() => ({ boot: bootedSandbox, latest: bootedSandbox, unreachable: false, rpc503: false }));

let polling: Promise<void> | null = null;

/** Read /health once now (one read at a time); the answer replaces what the page knew. */
export function pollHealth(rpcUrl: string, fetchFn?: typeof fetch): Promise<void> {
  polling ??= readHealth(rpcUrl, fetchFn).then(
    (h) => { useSandbox.setState({ latest: h, unreachable: false, rpc503: false }); },
    () => { useSandbox.setState({ unreachable: true }); },
  ).finally(() => { polling = null; });
  return polling;
}

/**
 * A fetch for the page's RPC clients on the sandbox: the same fetch, but a
 * 503 (the sandbox is being reset) shows in the banner at once, and /health
 * is asked whether a new chain is up.
 */
export function watchedFetch(rpcUrl: string, base: typeof fetch = (i, o) => fetch(i, o)): typeof fetch {
  return async (input, init) => {
    const res = await base(input, init);
    if (res.status === 503 && !useSandbox.getState().rpc503) {
      useSandbox.setState({ rpc503: true });
      void pollHealth(rpcUrl);
    }
    return res;
  };
}
