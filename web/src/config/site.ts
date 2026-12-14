// What this deployment of the client says beyond its network (networks.ts):
// which code the world runs there, when it is not this repository's, and the
// testnet twin, the same client built for Onyx, where play needs no wallet.

import type { Token } from "../terminal/types.ts";
import { type Network, network } from "./networks.ts";

/**
 * The commit whose code the world on Onyx runs: the packages were submitted
 * from 3b45dfc, a package cannot be replaced at its path, and the freeze pass
 * after it (ed27917) goes to mainnet (README, "Launch transactions").
 */
export const ONYX_COMMIT = "3b45dfc";

/** Where the repository says why (README, "Launch transactions"); the top bar links its commit there. */
export const CODE_COMMIT_WHY = "https://github.com/OoJae/warren#launch-transactions";

/** The commit the world on `net` runs when it is not this repository's code; null otherwise. */
export function codeCommit(net: Network = network): string | null {
  return net.key === "onyx" ? ONYX_COMMIT : null;
}

/**
 * VITE_WARREN_TWIN_URL as an absolute http(s) address, or null (unset, or
 * not one: vite.config.ts refuses to build with a bad one).
 */
export function parseTwinUrl(raw: string | undefined): string | null {
  if (raw === undefined || raw.trim() === "") return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username !== "" || u.password !== "") return null;
  if (!u.pathname.endsWith("/")) u.pathname += "/";
  u.search = "";
  u.hash = "";
  return u.href;
}

export const twinUrl: string | null = parseTwinUrl(import.meta.env.VITE_WARREN_TWIN_URL);

/**
 * The twin's page for an in-app route ("/room/commons" → <twin>/room/commons),
 * or null where it is not offered: only a network that needs a wallet and
 * real GNOT (mainnet) points at a testnet. A player's page goes to the
 * twin's front door: players there are not this network's, and the same
 * name may be someone else's.
 */
export function twinHref(route: string, net: Network = network, twin: string | null = twinUrl): string | null {
  if (twin === null || net.instantPlay) return null;
  // an app route only ("/room/commons", "/map"): never a path that could name another host
  const path = /^(?:\/[a-z0-9_-]+)+$/.test(route) && !route.startsWith("/player/") ? route.slice(1) : "";
  return new URL(path, twin).href;
}

/** The end of the ghost's "Type play to join" hint: what joining takes on `net`. */
export function joinTerms(net: Network = network, twin: string | null = twinUrl): Token[] {
  if (net.instantPlay) return [{ text: net.key === "local" ? " to join (local chain, free)." : net.key === "sandbox" ? " to join (sandbox, free)." : " to join (testnet, free)." }];
  const href = twinHref("/", net, twin);
  if (href === null) return [{ text: ` to join (with Adena and GNOT on ${net.label}).` }];
  return [{ text: ` to join (with Adena and GNOT on ${net.label}), or ` }, { text: "play free on the testnet", act: { href } }, { text: "." }];
}
