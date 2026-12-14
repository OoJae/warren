// The testnet twin (config/site.ts) where a mainnet visitor would otherwise
// stop: no wallet (every phone, and any browser without Adena) or no GNOT.
// Nothing renders where the twin is not offered (a testnet build, or no
// VITE_WARREN_TWIN_URL).

import type { ReactNode } from "react";
import { useLocation } from "wouter";
import { network } from "../config/networks.ts";
import { twinHref } from "../config/site.ts";

/** A row of the Play chooser. */
export function TwinChoice(props: { first: boolean }): ReactNode {
  const [loc] = useLocation();
  const href = twinHref(loc);
  if (href === null) return null;
  return (
    <li className="choice">
      <div className="choice-text">
        <h3>Play free on the testnet</h3>
        <p>
          The same Warren on the Onyx testnet: a throwaway key made in your browser plays with free testnet GNOT, which
          you ask the faucet for once (it has a captcha), so you need no wallet. Players and things there are separate
          from {network.label}&apos;s.
        </p>
      </div>
      <a className={`btn ${props.first ? "btn-gold" : "btn-wood"} btn-m`} href={href}>Play on the testnet</a>
    </li>
  );
}

/** Under the Join form, when the account may hold no GNOT, or holds too little. */
export function TwinNote(): ReactNode {
  const [loc] = useLocation();
  const href = twinHref(loc);
  if (href === null) return null;
  return (
    <p className="field-msg">
      Short of GNOT on this account? You can <a href={href}>play free on the testnet</a> instead, without a wallet.
    </p>
  );
}
