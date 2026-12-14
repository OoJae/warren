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
//     nothing it asked for was applied;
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
}

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The realm whose code the world was running when it panicked: the frame
 * just inside the world's last call into a room. The last such call in the
 * log is the real one; any earlier is text inside the panic value.
 */
export function roomFrame(log: string, world: string): string | null {
  const lines = log.split("\n");
  const call = new RegExp(`^\\(\\*${esc(world)}\\.turn\\)\\.(callRoom|lookLines) at ${esc(world)}/[^/\\s]+\\.gno:\\d+`);
  for (let i = lines.length - 1; i > 0; i--) {
    if (!call.test(lines[i] ?? "")) continue;
    const m = /^.+ at (gno\.land\/[a-z0-9_./-]+)\/[^/\s]+\.gno:\d+$/.exec(lines[i - 1] ?? "");
    const realm = m?.[1];
    return realm !== undefined && realm !== world ? realm : null;
  }
  return null;
}

/**
 * Whether the world itself raised the panic: whether the frame where it was
 * raised, the first after "panic: <value>", is in the world's own code. The
 * VM prints the value, then the frames, innermost first, and the chain sets
 * the error to that same value, so the value is skipped whole however many
 * lines it has. A room cannot make its own panic pass: its own frame comes
 * right after the value, and no frame has "panic: " in it, so the value
 * cannot be made to end where a world frame begins. An unknown layout
 * reads as false.
 */
export function raisedByWorld(log: string, error: string, world: string): boolean {
  if (error === "") return false;
  const head = `\npanic: ${error}\n`;
  const at = log.lastIndexOf(head);
  if (at < 0) return false;
  const first = log.slice(at + head.length).split("\n", 1)[0] ?? "";
  return new RegExp(`^.+ at ${esc(world)}/[^/\\s]+\\.gno:\\d+$`).test(first);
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
    const kind = raisedByWorld(tx.log, tx.error, world) ? "rejected" : "panic";
    const realm = roomFrame(tx.log, world);
    return realm !== null ? { kind, realm } : { kind };
  }
  return { kind: "refused" };
}
