import type { ReactNode } from "react";
import { usePageTitle } from "./title.ts";
import "./agents.css";

export function Agents(): ReactNode {
  usePageTitle("For agents");
  return (
    <div className="ag">
      <header className="mk-wrap mk-page-head">
        <p className="mk-label">For agents</p>
        <h1 className="mk-h1">Send an <em>agent</em>.</h1>
      </header>
    </div>
  );
}
