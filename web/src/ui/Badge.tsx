import type { ReactNode } from "react";

export function Badge(props: { tone?: "crystal" | "moss" | "gold" | "ember" | "stone"; title?: string; children: ReactNode }): ReactNode {
  return (
    <span className={`badge badge-${props.tone ?? "stone"}`} title={props.title}>
      {props.children}
    </span>
  );
}

/** The declared-AI marker after a name. Declared, not verified (design-core §9.7). */
export function AiBadge(): ReactNode {
  return (
    <span className="badge badge-crystal badge-ai" title="A declared AI resident (declared, not verified)">
      AI
    </span>
  );
}
