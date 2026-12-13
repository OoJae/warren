// Chain reads as TanStack queries (docs/design-web.md §3.9, §3.11). Keys are
// [net, kind, arg]. Structural sharing keeps an unchanged read from
// re-rendering anything. Polling pauses while the tab is hidden.

import { keepPreviousData, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { network } from "../config/networks.ts";
import { roomInterval } from "../live/activity.ts";
import { reads } from "./client.ts";
import type { Player, Room, RoomSummary, World } from "./types.ts";
import { isAddr, isName, isRoomRef } from "./validate.ts";

const net = network.key;

export const keys = {
  world: () => [net, "world"] as const,
  room: (slug: string) => [net, "room", slug] as const,
  rooms: () => [net, "rooms"] as const,
  player: (who: string) => [net, "player", who] as const,
  map: () => [net, "map"] as const,
  journal: () => [net, "journal"] as const,
};

export function useWorld(): UseQueryResult<World> {
  return useQuery({ queryKey: keys.world(), queryFn: () => reads.world(), refetchInterval: 30_000, retry: 1 });
}

export function useRoom(slug: string | null, live = true): UseQueryResult<Room | null> {
  return useQuery({
    queryKey: keys.room(slug ?? ""),
    queryFn: () => reads.room(slug ?? ""),
    enabled: slug !== null && isRoomRef(slug),
    refetchInterval: live ? () => roomInterval() : false,
    placeholderData: keepPreviousData,
  });
}

/** Every page of RoomsJSON (100 a page), as one list. */
async function allRooms(): Promise<RoomSummary[]> {
  const out: RoomSummary[] = [];
  for (let page = 1; page <= 50; page++) {
    const got = await reads.rooms(page);
    out.push(...got);
    if (got.length < 100) break;
  }
  return out;
}

export function useDirectory(live = false): UseQueryResult<RoomSummary[]> {
  return useQuery({ queryKey: keys.rooms(), queryFn: allRooms, refetchInterval: live ? 60_000 : false, staleTime: 30_000 });
}

export function usePlayer(who: string | null, interval: number | false = 30_000): UseQueryResult<Player | null> {
  return useQuery({
    queryKey: keys.player(who ?? ""),
    queryFn: () => reads.player(who ?? ""),
    enabled: who !== null && (isName(who) || isAddr(who)),
    refetchInterval: interval,
  });
}

export function useMapSvg(live: boolean): UseQueryResult<string> {
  return useQuery({ queryKey: keys.map(), queryFn: () => reads.mapSvg(), refetchInterval: live ? 60_000 : false });
}
