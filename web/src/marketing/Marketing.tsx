import { type ReactNode, useEffect } from "react";
import { Route, Switch, useLocation } from "wouter";
import { Landing } from "../landing/Landing.tsx";
import { Brand } from "./Brand.tsx";
import { MarketingShell } from "./MarketingShell.tsx";
import "./marketing.css";

/** The brand's pages, one chunk: the front page and the pages that explain the world. */
export default function Marketing(): ReactNode {
  const [loc] = useLocation();
  // a new page starts at its top, as a link to another site would
  useEffect(() => { window.scrollTo(0, 0); }, [loc]);
  return (
    <MarketingShell>
      <Switch>
        <Route path="/brand"><Brand /></Route>
        <Route><Landing /></Route>
      </Switch>
    </MarketingShell>
  );
}
