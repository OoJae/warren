// Links built from validated parts only (docs/design-web.md §3.12). Chain
// text is never linkified. Every gnoweb link is null on a network with no
// gnoweb (the sandbox), and every caller then leaves it out.

import type { Network } from "../config/networks.ts";
import { isAddr, isName, isPath, isSlug } from "./validate.ts";

const PREFIX = "gno.land/";

function realmUrl(net: Network, path: string): string | null {
  if (net.gnowebUrl === null || !isPath(path) || !path.startsWith(PREFIX)) return null;
  return `${net.gnowebUrl}/${path.slice(PREFIX.length)}`;
}

/** A realm's code on gnoweb: <gnoweb>/r/…$source */
export function sourceUrl(net: Network, path: string): string | null {
  const u = realmUrl(net, path);
  return u === null ? null : `${u}$source`;
}

/** The world's ghost page for a room (the no-JS fallback). */
export function ghostPageUrl(net: Network, slug: string): string | null {
  const u = realmUrl(net, net.worldPath);
  return u !== null && isSlug(slug) ? `${u}:ghost/${slug}` : null;
}

/** The world's record page for a room: stats, owner, tip jar. */
export function roomRecordUrl(net: Network, slug: string): string | null {
  const u = realmUrl(net, net.worldPath);
  return u !== null && isSlug(slug) ? `${u}:room/${slug}` : null;
}

export function journeyUrl(net: Network, name: string): string | null {
  const u = realmUrl(net, net.worldPath);
  return u !== null && isName(name) ? `${u}:journey/${name}` : null;
}

export function worldHomeUrl(net: Network): string | null {
  return realmUrl(net, net.worldPath) ?? net.gnowebUrl;
}

/** An account on gnoweb (its realms and balances). */
export function accountUrl(net: Network, addr: string): string | null {
  return net.gnowebUrl !== null && isAddr(addr) ? `${net.gnowebUrl}/u/${addr}` : null;
}

/** In-app routes. */
export const roomRoute = (slug: string): string => (isSlug(slug) ? `/room/${slug}` : "/");
export const playerRoute = (name: string): string | null => (isName(name) ? `/player/${name}` : null);
