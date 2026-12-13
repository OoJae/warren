// Values that may go into a read expression or a link (docs/design-web.md
// §3.4, §3.12). Nothing else is ever interpolated.

export const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,22}[a-z0-9])?$/;
export const NAME = /^[a-z][a-z0-9_-]{2,15}$/;
export const PATH = /^gno\.land\/r\/[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)*$/;
/** An exit's name as the world keeps it (kit.IsWord, MaxExitName 16): "north", "trapdoor". */
export const EXIT = /^[a-z0-9][a-z0-9_-]{0,15}$/;
export const ADDR = /^g1[02-9ac-hj-np-z]{38}$/;
export const RESERVED = [
  "admin", "all", "commons", "everyone", "ghost", "library", "me", "mod", "moderator",
  "observatory", "official", "policy", "portalhall", "steward", "stewards", "system", "threshold", "tinker",
  "warden", "warren", "world", "you",
] as const;

export const isSlug = (s: string): boolean => SLUG.test(s);
export const isName = (s: string): boolean => NAME.test(s);
export const isPath = (s: string): boolean => s.length <= 256 && PATH.test(s) && !s.includes("//") && !s.includes("..");
export const isExitName = (s: string): boolean => EXIT.test(s);
export const isAddr = (s: string): boolean => ADDR.test(s);
export const isRoomRef = (s: string): boolean => isSlug(s) || isPath(s);
export const isReserved = (s: string): boolean => (RESERVED as readonly string[]).includes(s);

/** Why a player name is refused, or "" if it may be tried (the chain decides if it is taken). */
export function nameProblem(s: string): string {
  if (s.length < 3 || s.length > 16) return "3 to 16 characters";
  if (!/^[a-z]/.test(s)) return "start with a letter (a–z)";
  if (!NAME.test(s)) return "only a–z, 0–9, _ and -";
  if (isReserved(s)) return `“${s}” is reserved`;
  return "";
}

/** A Go string literal for a read expression: RoomJSON("…"). JSON quoting is a valid Go literal for these values. */
export function goString(s: string): string {
  return JSON.stringify(s);
}
