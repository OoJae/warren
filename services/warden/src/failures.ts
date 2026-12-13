// Why a command failed, read from its result. A failed transaction keeps
// no events, so this is all there is. The error text of a VM panic is the
// panic value, which the panicking code chose: a room can make it say
// anything, including a fake stack trace (web/e2e/realms/liar does). So
// nothing here takes the room's word for anything it can forge:
//
//   - "gas": gas used reached gas wanted (numbers the chain set);
//   - "deposit": the storage deposit check failed after the code ran,
//     which is not a panic (no "VM panic" in the log);
//   - "panic": a VM panic whose stack passes through the world's call into
//     room code (callRoom, or lookLines for a describe func);
//   - "refused": a VM panic raised by the world itself;
//   - "other": anything else (an unpaid fee, a malformed call).

import type { Tx } from "@warren/feed";

export type FailureKind = "panic" | "deposit" | "gas" | "refused" | "other";

export interface Failure {
  readonly kind: FailureKind;
  /** for "deposit": the bytes the cap stopped, and their price */
  readonly bytes?: number;
  readonly ugnot?: number;
  /** for "panic": the realm the stack shows the world calling, if the trace shows it */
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
    const realm = roomFrame(tx.log, world);
    return realm !== null ? { kind: "panic", realm } : { kind: "panic" };
  }
  return { kind: "refused" };
}
