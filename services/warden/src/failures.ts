// Why a command failed, read from its result. A failed transaction keeps
// no events, so this is all there is. The error text of a VM panic is the
// panic value, which the panicking code chose: a room can make it say
// anything, including a fake stack trace (web/e2e/realms/liar does). So
// nothing here takes the room's word for anything it can forge:
//
//   - "gas": gas used reached gas wanted (numbers the chain set);
//   - "deposit": the storage deposit check failed after the code ran,
//     which is not a panic (no "VM panic" in the log);
//   - "panic": a VM panic raised in room code, under the world's call into
//     it (callRoom, or lookLines for a describe func);
//   - "rejected": a VM panic the world raised under its call into room
//     code: it refused what the room's code returned (a reply or text that
//     breaks the room contract) or a call the room's code made back into
//     the world. The room's code is at fault, but it did not panic, and
//     nothing it asked for was applied. The visitor's command failed all
//     the same, so rejections count toward a verdict (analyze.ts);
//   - "refused": a VM panic raised by the world itself, not under a room;
//   - "other": anything else (an unpaid fee, a malformed call).

import type { Tx } from "@warren/feed";

export type FailureKind = "panic" | "rejected" | "deposit" | "gas" | "refused" | "other";

export interface Failure {
  readonly kind: FailureKind;
  /** for "deposit": the bytes the cap stopped, and their price */
  readonly bytes?: number;
  readonly ugnot?: number;
  /** for "panic" and "rejected": the realm the stack shows the world calling, if the trace shows it */
  readonly realm?: string;
  /**
   * for "rejected": the slug of the room whose reply or describe text the
   * world refused, as the world itself wrote it ("warren: room <slug>: ..."),
   * when the world raised the panic in callRoom or lookLines. No room frame
   * is on the stack then, so this is how such a refusal finds its room.
   */
  readonly slug?: string;
}

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The VM's frames under the panic, innermost first: what follows
 * "panic: <value>", up to the blank line that ends them. The chain sets the
 * error to that same value, so the value is skipped whole however many
 * lines it has. A room cannot make its own panic's value end where another
 * frame begins: its own frame comes right after the value, and no frame has
 * "panic: " in it. null for an unknown layout.
 */
function frames(log: string, error: string): string[] | null {
  if (error === "") return null;
  const head = `\npanic: ${error}\n`;
  const at = log.lastIndexOf(head);
  if (at < 0) return null;
  const rest = log.slice(at + head.length);
  const end = rest.indexOf("\n\n");
  return (end < 0 ? rest : rest.slice(0, end)).split("\n");
}

/**
 * The realm whose code the world was running when it panicked: the frame
 * just inside the world's innermost call into a room (callRoom for a
 * handler, lookLines for a describe func). Calls nest: a room's reply that
 * moves its player runs the next room's describe func inside callRoom.
 * When the value cannot be skipped (an unknown layout), the last call in
 * the log is taken: any earlier is text inside the panic value.
 */
export function roomFrame(log: string, world: string, error = ""): string | null {
  const call = new RegExp(`^\\(\\*${esc(world)}\\.turn\\)\\.(callRoom|lookLines) at ${esc(world)}/[^/\\s]+\\.gno:\\d+`);
  const realmOf = (line: string): string | null => {
    const realm = /^.+ at (gno\.land\/[a-z0-9_./-]+)\/[^/\s]+\.gno:\d+$/.exec(line)?.[1];
    return realm !== undefined && realm !== world ? realm : null;
  };
  const fs = frames(log, error);
  if (fs !== null) {
    const i = fs.findIndex((l) => call.test(l));
    return i > 0 ? realmOf(fs[i - 1] ?? "") : null;
  }
  const lines = log.split("\n");
  for (let i = lines.length - 1; i > 0; i--) if (call.test(lines[i] ?? "")) return realmOf(lines[i - 1] ?? "");
  return null;
}

/** The frame where the panic was raised: the first under the value. null for an unknown layout. */
function raisedAt(log: string, error: string): string | null {
  return frames(log, error)?.[0] ?? null;
}

/** Whether the world itself raised the panic: the frame where it was raised is in the world's own code. An unknown layout reads as false. */
export function raisedByWorld(log: string, error: string, world: string): boolean {
  const first = raisedAt(log, error);
  return first !== null && new RegExp(`^.+ at ${esc(world)}/[^/\\s]+\\.gno:\\d+$`).test(first);
}

/**
 * The room the world named when it refused, in its own call into that room,
 * what the room's code returned: callRoom (a reply) or lookLines (a describe
 * func's text) raised the panic itself, and every panic those two raise is
 * "warren: room " + the room's slug + ": ...". The value is the world's
 * text here, not the room's: the frame shows the world raised it.
 */
export function rejectedRoom(log: string, error: string, world: string): string | null {
  const first = raisedAt(log, error);
  if (first === null || !new RegExp(`^\\(\\*${esc(world)}\\.turn\\)\\.(callRoom|lookLines) at ${esc(world)}/[^/\\s]+\\.gno:\\d+$`).test(first)) return null;
  return /^warren: room ([a-z0-9-]+): /.exec(error)?.[1] ?? null;
}

/** Whether the log shows the world calling into room code at all. */
function throughRoom(log: string, world: string): boolean {
  return new RegExp(`^\\(\\*${esc(world)}\\.turn\\)\\.(callRoom|lookLines) at `, "m").test(log);
}

export function classify(tx: Tx, world: string): Failure {
  if (tx.gasWanted > 0 && tx.gasUsed >= tx.gasWanted) return { kind: "gas" };
  const panicked = tx.log.includes("VM panic");
  if (!panicked) {
    const m = /not enough deposit to cover the storage usage: requires (\d+)ugnot for (\d+) bytes/.exec(tx.error);
    if (tx.error.startsWith("storage deposit processing") && m?.[1] !== undefined && m[2] !== undefined) {
      return { kind: "deposit", ugnot: Number(m[1]), bytes: Number(m[2]) };
    }
    if (/out of gas/i.test(tx.log)) return { kind: "gas" };
    return { kind: "other" };
  }
  if (throughRoom(tx.log, world)) {
    const realm = roomFrame(tx.log, world, tx.error);
    if (!raisedByWorld(tx.log, tx.error, world)) return realm !== null ? { kind: "panic", realm } : { kind: "panic" };
    const slug = rejectedRoom(tx.log, tx.error, world);
    return { kind: "rejected", ...(realm !== null ? { realm } : {}), ...(slug !== null ? { slug } : {}) };
  }
  return { kind: "refused" };
}
