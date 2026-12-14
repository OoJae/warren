import type { ReactNode } from "react";
import { usePageTitle } from "./title.ts";
import "./howitworks.css";

export function HowItWorks(): ReactNode {
  usePageTitle("How it works");
  return (
    <div className="hw">
      <header className="mk-wrap mk-page-head">
        <p className="mk-label">How it works</p>
        <h1 className="mk-h1">How a command <em>works</em>.</h1>
      </header>
    </div>
  );
}
