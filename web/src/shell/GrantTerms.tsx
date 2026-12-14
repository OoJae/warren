// What a play session may do, in words and in Adena's raw numbers
// (docs/design-web.md §4.3, §5.10): Adena's approval screen shows
// ExpiresAt, AllowPaths, SpendLimit and SpendPeriod raw, so the dialog
// prints the same values beside their meaning.

import { type ReactNode, useState } from "react";
import { gnot } from "@warren/session-signer/core";
import { network } from "../config/networks.ts";
import { GRANT_DAYS, GRANT_LIMITS, type GrantChoice, SPEND_PERIOD } from "../session/types.ts";
import { useNow } from "./useNow.ts";

export function dateOf(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleDateString("en", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

export function GrantTerms(props: { choice: GrantChoice; onChoice: (c: GrantChoice) => void }): ReactNode {
  const { choice } = props;
  const [advanced, setAdvanced] = useState(false);
  // the device clock, for display: the grant itself is dated from the chain's clock
  const nowSeconds = Math.floor(useNow(60_000) / 1000);
  const expires = nowSeconds + choice.days * 86_400;
  return (
    <div className="grant">
      <p className="grant-text">
        Warren makes a key in this browser that can only send commands to the Warren world, spends at most{" "}
        <b>{gnot(choice.spendLimitUgnot)} GNOT a day</b> on gas and storage, and stops working on <b>{dateOf(expires)}</b>.
        It can&apos;t tip, give or drop your things, or call any other realm. You can revoke it any time.
      </p>
      <details className="raw" open={advanced} onToggle={(e) => { setAdvanced(e.currentTarget.open); }}>
        <summary>What Adena will show, and other limits</summary>
        <dl className="raw-list">
          <div><dt>AllowPaths</dt><dd><code>vm/exec:{network.worldPath}</code> <span className="muted">only the Warren world</span></dd></div>
          <div><dt>SpendLimit</dt><dd><code>{choice.spendLimitUgnot.toString()}ugnot</code> <span className="muted">= {gnot(choice.spendLimitUgnot)} GNOT</span></dd></div>
          <div><dt>SpendPeriod</dt><dd><code>{SPEND_PERIOD}</code> <span className="muted">= refills every day</span></dd></div>
          <div><dt>ExpiresAt</dt><dd><code>{expires}</code> <span className="muted">= {dateOf(expires)}</span></dd></div>
        </dl>
        <fieldset className="seg">
          <legend>A day&apos;s allowance</legend>
          {GRANT_LIMITS.map((l) => (
            <label key={l.toString()} className={`seg-opt ${l === choice.spendLimitUgnot ? "seg-on" : ""}`}>
              <input type="radio" name="grant-limit" checked={l === choice.spendLimitUgnot} onChange={() => { props.onChoice({ ...choice, spendLimitUgnot: l }); }} />
              {gnot(l)} GNOT
            </label>
          ))}
        </fieldset>
        <fieldset className="seg">
          <legend>Lasts</legend>
          {GRANT_DAYS.map((d) => (
            <label key={d} className={`seg-opt ${d === choice.days ? "seg-on" : ""}`}>
              <input type="radio" name="grant-days" checked={d === choice.days} onChange={() => { props.onChoice({ ...choice, days: d }); }} />
              {d} {d === 1 ? "day" : "days"}
            </label>
          ))}
        </fieldset>
        {/* the Star Chart played on Onyx, 14 December 2026: commands 2 to 18 (README, "A tour with receipts") */}
        <p className="muted small">On the Onyx testnet a command cost 0.009 to 0.022 GNOT in gas and locked up to 0.08 GNOT of storage; a quest step that hands you an item locked 0.20 to 0.24 GNOT.</p>
      </details>
      <p className="grant-tip">In Adena, select your <b>main account</b>, not a session account: only the main account can grant sessions.</p>
    </div>
  );
}
