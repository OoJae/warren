import { type ReactNode, useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { network } from "../config/networks.ts";
import { worldHomeUrl } from "../world/links.ts";
import { Mark, Wordmark } from "../brand/Mark.tsx";

export const REPO = "https://github.com/OoJae/warren";

const NAV: readonly [string, string][] = [
  ["/how-it-works", "How it works"],
  ["/builders", "Build a room"],
  ["/agents", "For agents"],
];

/** The brand's pages: a header that turns solid once the page scrolls, and a footer that says whose this is. */
export function MarketingShell({ children }: { children: ReactNode }): ReactNode {
  const [loc] = useLocation();
  const [scrolled, setScrolled] = useState(false);
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    const on = (): void => { setScrolled(window.scrollY > 8); };
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => { window.removeEventListener("scroll", on); };
  }, []);
  const gnoweb = worldHomeUrl(network);
  return (
    <div className="mk">
      <a className="skip" href="#mk-main">Skip to content</a>
      <header className={`mk-top${scrolled || menu ? " is-solid" : ""}`}>
        <Link href="/" className="mk-brand" aria-label="Warren, home">
          <Mark size={16} scale={2} />
          <Wordmark scale={2} className="mk-brand-word" />
        </Link>
        <button type="button" className="mk-menu-btn" aria-expanded={menu} aria-controls="mk-nav" onClick={() => { setMenu(!menu); }}>
          {menu ? "Close" : "Menu"}
        </button>
        <nav id="mk-nav" className={`mk-nav${menu ? " is-open" : ""}`} aria-label="Main">
          {NAV.map(([href, label]) => (
            <Link key={href} href={href} className="mk-nav-a" aria-current={loc === href ? "page" : undefined} onClick={() => { setMenu(false); }}>{label}</Link>
          ))}
          <Link href="/play" className="btn btn-gold btn-m mk-walk" onClick={() => { setMenu(false); }}>Walk in</Link>
        </nav>
      </header>
      <main id="mk-main" className="mk-main" tabIndex={-1}>{children}</main>
      <footer className="mk-foot">
        <div className="mk-wrap mk-foot-grid">
          <div className="mk-foot-brand">
            <Mark size={32} scale={2} />
            <p>Warren is built by its own team on Gno.land. It is not a Gno.land product.</p>
            <p className="mk-label">This site reads {network.label}</p>
          </div>
          <nav className="mk-foot-col" aria-label="Explore">
            <p className="mk-label">Explore</p>
            <Link href="/play">Walk in</Link>
            <Link href="/map">The map</Link>
            <Link href="/build">The Workshop</Link>
          </nav>
          <nav className="mk-foot-col" aria-label="Learn">
            <p className="mk-label">Learn</p>
            <Link href="/how-it-works">How it works</Link>
            <Link href="/builders">Build a room</Link>
            <Link href="/agents">For agents</Link>
            <Link href="/brand">Brand</Link>
          </nav>
          <nav className="mk-foot-col" aria-label="Source">
            <p className="mk-label">Source</p>
            <a href={REPO} target="_blank" rel="noopener noreferrer">GitHub ↗</a>
            <a href={`${REPO}/blob/main/AGENTS.md`} target="_blank" rel="noopener noreferrer">AGENTS.md ↗</a>
            {gnoweb ? <a href={gnoweb} target="_blank" rel="noopener noreferrer">The world on gnoweb ↗</a> : null}
          </nav>
        </div>
      </footer>
    </div>
  );
}
