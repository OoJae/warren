import type { ReactNode } from "react";
import { Link } from "wouter";

/** A "nothing here" room. */
export function NotFound(props: { title?: string; detail?: string; children?: ReactNode }): ReactNode {
  return (
    <div className="page page-narrow nothing">
      <div className="nothing-art" aria-hidden="true">
        <span>?</span>
      </div>
      <h1>{props.title ?? "Nothing here"}</h1>
      <p className="muted">{props.detail ?? "This passage ends in packed earth. Nobody has dug a room here yet."}</p>
      <p className="nothing-actions">
        {props.children}
        {/* "/" is the spawn (WorldJSON.spawn), or a joined player's room */}
        <Link href="/" className="btn btn-gold btn-m">Back to the Warren</Link>
      </p>
    </div>
  );
}
