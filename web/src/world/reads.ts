// The world's reads over JSON-RPC (docs/design-web.md §3.4). Expressions are
// built only from validated values.

import { qeval } from "../chain/qeval.ts";
import type { Rpc } from "../chain/rpc.ts";
import {
  decodeFlags, decodeJournal, decodePlayerOrNull, decodeRoomOrNull, decodeRooms, decodeWorld, parseJSON,
} from "./decode.ts";
import type { Reads } from "./types.ts";
import { goString, isAddr, isName, isRoomRef } from "./validate.ts";

export class BadRefError extends Error {
  override readonly name = "BadRefError";
}

function roomRef(ref: string): string {
  if (!isRoomRef(ref)) throw new BadRefError(`not a room slug or path: ${ref.slice(0, 40)}`);
  return goString(ref);
}

export function createReads(rpc: Rpc, worldPath: string): Reads {
  const q = async (expr: string): Promise<string> => (await qeval(rpc, worldPath, expr)).value;
  return {
    async world() {
      return decodeWorld(parseJSON(await q("WorldJSON()"), "world"));
    },
    async room(ref) {
      return decodeRoomOrNull(parseJSON(await q(`RoomJSON(${roomRef(ref)})`), "room"));
    },
    async rooms(page) {
      if (!Number.isSafeInteger(page) || page < 1 || page > 1_000_000) throw new BadRefError("bad page");
      return decodeRooms(parseJSON(await q(`RoomsJSON(${String(page)})`), "rooms"));
    },
    async player(who) {
      if (!isName(who) && !isAddr(who)) throw new BadRefError("not a player name or address");
      return decodePlayerOrNull(parseJSON(await q(`PlayerJSON(${goString(who)})`), "player"));
    },
    mapSvg() {
      return q("MapSVG()");
    },
    async journal() {
      return decodeJournal(parseJSON(await q("JournalJSON()"), "journal"));
    },
    async flags(ref) {
      return decodeFlags(parseJSON(await q(`FlagsJSON(${roomRef(ref)})`), "flags"));
    },
    async sceneSvg(ref) {
      // async, so a bad ref rejects like every other read instead of throwing
      return await q(`SceneSVG(${roomRef(ref)})`);
    },
  };
}
