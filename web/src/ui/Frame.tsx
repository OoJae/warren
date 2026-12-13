import type { ReactNode } from "react";

/** A carved panel with stepped corners and a micro-label. */
export function Panel(props: { title: string; count?: number | string | null; children: ReactNode; className?: string; id?: string }): ReactNode {
  const headId = props.id ? `${props.id}-h` : undefined;
  return (
    <section className={`panel ${props.className ?? ""}`} aria-labelledby={headId} id={props.id}>
      <h2 className="panel-h" id={headId}>
        <span>{props.title}</span>
        {props.count !== undefined && props.count !== null ? <span className="panel-n">{props.count}</span> : null}
      </h2>
      <div className="panel-body">{props.children}</div>
    </section>
  );
}
