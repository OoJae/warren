// What became of a submitted package (docs/design-web.md §1.3), from the
// chain's own vm/qpkgmeta_json: live, parked for review ("inert"), or
// absent, told in plain words.

export type PkgStatus = "live" | "inert" | "absent";

export interface PkgMeta {
  readonly path: string;
  readonly status: PkgStatus;
  readonly creator: string;
  /** the block it was submitted in */
  readonly height: number;
  readonly maxDeposit: string;
  /** why a parked package is not live yet, in the chain's words */
  readonly reason: string;
  readonly pending: boolean;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** vm/qpkgmeta_json's answer; throws on anything else. */
export function parsePkgMeta(json: string): PkgMeta {
  const v: unknown = JSON.parse(json);
  if (!isRecord(v) || typeof v["path"] !== "string") throw new Error("not a package meta");
  const status = v["status"];
  if (status !== "live" && status !== "inert" && status !== "absent") throw new Error("unknown package status");
  const s = (k: string): string => (typeof v[k] === "string" ? v[k] : "");
  return {
    path: v["path"], status, creator: s("creator"), maxDeposit: s("max_deposit"), reason: s("reason"),
    height: typeof v["height"] === "number" ? v["height"] : 0,
    pending: v["pending"] === true,
  };
}

export type Phase = "submitted" | "review" | "live" | "dropped" | "taken";

export interface PhaseView {
  readonly phase: Phase;
  readonly label: string;
  readonly detail: string;
}

/**
 * The phase of a package this browser submitted. `meta` null: not read yet
 * since the submission. `creator`: who submitted it here.
 */
export function phaseOf(meta: PkgMeta | null, creator: string): PhaseView {
  if (meta === null) return { phase: "submitted", label: "Submitted", detail: "Sent. Waiting for the chain to show it." };
  switch (meta.status) {
    case "live":
      if (meta.creator !== "" && meta.creator !== creator) {
        return { phase: "taken", label: "Someone else's", detail: `A package by ${meta.creator} is live at this path. Choose another name or version.` };
      }
      return { phase: "live", label: "Live", detail: "Deployed: its init has run, and the world knows the room." };
    case "inert":
      return {
        phase: "review", label: "In review",
        detail: `Parked until the network's package approvers enable it${meta.reason !== "" ? ` (the chain says: ${meta.reason})` : ""}. Its deposit is taken then, up to the cap you sent${meta.maxDeposit !== "" ? ` (${meta.maxDeposit})` : ""}.`,
      };
    case "absent":
      return {
        phase: "dropped", label: "Dropped",
        detail: "The chain holds nothing at this path any more: an approver declined it, or it was withdrawn. You can submit it again.",
      };
  }
}
