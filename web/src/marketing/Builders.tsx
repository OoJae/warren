import type { ReactNode } from "react";
import { usePageTitle } from "./title.ts";
import "./builders.css";

export function Builders(): ReactNode {
  usePageTitle("Build a room");
  return (
    <div className="bd">
      <header className="mk-wrap mk-page-head">
        <p className="mk-label">Build a room</p>
        <h1 className="mk-h1">Build a <em>room</em>.</h1>
      </header>
    </div>
  );
}
