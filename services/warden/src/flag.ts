// The calls a person runs once the warden has found something. The warden
// holds no key and signs nothing: it prints them.
//
// Flag(room, reason) (world/v1 build.gno) may be called by any joined
// player, once per room per account, from a wallet or a session key; the
// reason is cleaned and cut to 140 bytes. It raises the room's flag count
// and files the report where the stewards read it (FlagsJSON). Unlisting is
// the stewards' act: Propose("unlist", room, reason) on the stewards realm.

import { STEWARDS_PATH, type Network } from "@warren/feed";
import { reasonOf, type RoomFindings } from "./analyze.ts";

/** Quote a word for a POSIX shell. */
export function shq(s: string): string {
  return /^[A-Za-z0-9_./:@-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}

export interface FlagCall {
  readonly room: string;
  readonly reason: string;
  /** a gnokey call any joined player (a steward among them) can run */
  readonly gnokey: string;
  /** the same call as a gnoweb form, filled in */
  readonly gnoweb: string;
  /** the stewards' follow-up: a proposal to unlist the room */
  readonly unlist: string;
}

function gnokeyCall(net: Network, pkg: string, func: string, args: readonly string[], maxDeposit: string): string {
  return [
    "gnokey maketx call",
    `-pkgpath ${shq(pkg)}`,
    `-func ${func}`,
    ...args.map((a) => `-args ${shq(a)}`),
    "-gas-fee 1000000ugnot -gas-wanted 30000000",
    `-max-deposit ${maxDeposit}`,
    `-broadcast -chainid ${shq(net.chainId)} -remote ${shq(net.rpc)}`,
    "YOUR_KEY",
  ].join(" ");
}

/** A gnoweb $help link with the function's form filled in (gnoweb prefills params from the query). */
export function helpLink(gnoweb: string, pkgPath: string, func: string, params: Readonly<Record<string, string>>): string {
  const path = pkgPath.replace(/^gno\.land/, "");
  const q = Object.entries(params)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("&");
  return `${gnoweb}${path}$help&func=${func}${q ? `&${q}` : ""}`;
}

/** policy: the realm that governs listing (WorldJSON's policy), the stewards by default. */
export function flagCall(net: Network, r: RoomFindings, policy: string = STEWARDS_PATH): FlagCall {
  const reason = reasonOf(r);
  // The slug is what players type; the path always works too.
  const room = r.slug !== "" ? r.slug : r.path;
  return {
    room,
    reason,
    gnokey: gnokeyCall(net, net.world, "Flag", [room, reason], "300000ugnot"),
    gnoweb: helpLink(net.gnoweb, net.world, "Flag", { room, reason }),
    unlist: gnokeyCall(net, policy || STEWARDS_PATH, "Propose", ["unlist", room, reason], "3000000ugnot"),
  };
}
