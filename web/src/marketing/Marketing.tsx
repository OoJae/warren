import { type ReactNode, useEffect } from "react";
import { Route, Switch, useLocation } from "wouter";
import { Landing } from "../landing/Landing.tsx";
import { Agents } from "./Agents.tsx";
import { Brand } from "./Brand.tsx";
import { Builders } from "./Builders.tsx";
import { HowItWorks } from "./HowItWorks.tsx";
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
        <Route path="/how-it-works"><HowItWorks /></Route>
        <Route path="/builders"><Builders /></Route>
        <Route path="/agents"><Agents /></Route>
        <Route><Landing /></Route>
      </Switch>
    </MarketingShell>
  );
}
