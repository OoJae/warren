import { type ReactNode, useState } from "react";
import { useLocation } from "wouter";
import { FRAMED_MESSAGE, framed } from "../app/framed.ts";
import { network } from "../config/networks.ts";
import { usePlay } from "../session/store.ts";
import { startAdena } from "../session/start.ts";
import { useBurnerHint } from "../session/burnerHint.ts";
import { connector } from "../wallet/registry.ts";
import { hasAdena } from "../wallet/adenaApi.ts";
import { Button } from "../ui/Button.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { useTerminal } from "../terminal/store.ts";
import { cleanName } from "../text/sanitize.ts";
import { reads } from "../world/client.ts";
import { roomRoute } from "../world/links.ts";
import { TwinChoice } from "./Twin.tsx";

/**
 * The Play chooser (docs/design-web.md §5.10): Adena (recommended), play
 * on testnet without a wallet (a burner), keep looking around; the dev mock
 * appears only in dev and e2e builds that inject it.
 */
export function PlayDialog(): ReactNode {
  const play = usePlay();
  const burner = useBurnerHint((s) => s.hint);
  const [, navigate] = useLocation();
  const [busy, setBusy] = useState(false);
  const mock = connector("mock");
  const adena = hasAdena();

  const startMock = (): void => {
    const c = connector("mock");
    if (!c || framed) return;
    setBusy(true);
    play.connecting();
    c.connect(network).then(async ({ adapter, port }) => {
      play.playing(adapter, port);
      const me = await reads.player(port.master).catch(() => null);
      const say = useTerminal.getState().append;
      if (me) {
        say([{ lane: "client", kind: "system", text: `Welcome back, ${cleanName(me.name)}.` }]);
        navigate(roomRoute(me.slug));
      } else {
        say([{ lane: "client", kind: "hint", text: "Connected. Choose a name to join: type join <name>." }]);
      }
    }, (e: unknown) => {
      play.failed(e instanceof Error ? e.message : "Could not connect.");
    }).finally(() => { setBusy(false); });
  };

  const connecting = play.status === "connecting" || busy;
  // Adena would need the sandbox as a custom network, and its chain id changes at every nightly wipe
  const sandbox = network.key === "sandbox";
  // From the Workshop: the same wallets, to sign a deploy and a Dig; no Join asked for now.
  const build = play.purpose === "build";
  const title = build ? "Connect to build" : "Play in the Warren";
  if (framed) {
    return (
      <Dialog open={play.dialog === "play"} title={title} onClose={play.closeDialog}>
        <p className="dialog-lede">{FRAMED_MESSAGE}</p>
        <div className="dialog-actions">
          <a className="btn btn-gold btn-m" href={window.location.href} target="_blank" rel="noopener noreferrer">Open Warren ↗</a>
          <Button variant="ghost" onClick={play.closeDialog}>Keep looking</Button>
        </div>
      </Dialog>
    );
  }
  const adenaChoice = (
    <li className="choice" key="adena">
      <div className="choice-text">
        <h3>Connect Adena {adena ? <span className="rec">recommended</span> : null}</h3>
        <p>Your Adena wallet grants this page a play session: a key that can only send commands to the Warren world, with a daily allowance and an expiry.</p>
      </div>
      {adena ? (
        <Button variant="gold" disabled={connecting} onClick={() => { void startAdena(); }}>
          {play.status === "connecting" && play.wallet === null ? "Waiting for Adena…" : "Connect Adena"}
        </Button>
      ) : (
        <a className="btn btn-wood btn-m" href="https://adena.app" target="_blank" rel="noopener noreferrer">Install Adena ↗</a>
      )}
    </li>
  );
  const burnerChoice = network.instantPlay ? (
    <li className="choice" key="burner">
      <div className="choice-text">
        {burner === null ? (
          sandbox ? (
            <>
              <h3>Play without a wallet</h3>
              <p>A throwaway key made in this browser, funded by the sandbox&apos;s faucet in one click. As safe as this tab, and only for the {network.label}.</p>
            </>
          ) : (
            <>
              <h3>Play on testnet without a wallet</h3>
              <p>A throwaway key made in this browser, funded from the free testnet faucet. As safe as this tab, and only for {network.label}.</p>
            </>
          )
        ) : (
          <>
            <h3>Your key in this browser</h3>
            <p>This browser keeps the throwaway key you made{burner !== "" ? `, and ${burner}, its player` : ""}. Go on where you left off.</p>
          </>
        )}
      </div>
      <Button variant={adena && burner === null && !sandbox ? "wood" : "gold"} disabled={connecting} onClick={() => { play.openDialog("burner"); }}>
        {burner === null ? "Make my key" : "Continue"}
      </Button>
    </li>
  ) : null;
  return (
    <Dialog open={play.dialog === "play"} title={title} onClose={play.closeDialog}>
      {build ? (
        <p className="dialog-lede">
          Your room is deployed by the key you connect here: it becomes the room&apos;s owner, and pays its storage on {network.label}.
          You can join and play with the same key later.
        </p>
      ) : sandbox ? (
        <p className="dialog-lede">
          Join with a name, and every command you type becomes a transaction on the {network.label}, signed by a key this
          page makes in your browser: no wallet, no pop-ups.
        </p>
      ) : (
        <p className="dialog-lede">
          Join with a name, and every command you type becomes a transaction on {network.label}. Approve once; after that,
          no pop-ups.
        </p>
      )}
      <ul className="choices">
        {/* mainnet: the testnet twin, first and gold when there is no Adena here to connect (as in a phone's browser) */}
        {!build && !adena ? <TwinChoice first /> : null}
        {/* without Adena installed (A9), or with a key in this browser already, the one-click way in comes first */}
        {sandbox ? burnerChoice : (adena && burner === null) || burnerChoice === null ? <>{adenaChoice}{burnerChoice}</> : <>{burnerChoice}{adenaChoice}</>}
        {!build && adena ? <TwinChoice first={false} /> : null}
        {mock?.available() && !build && !sandbox ? (
          <li className="choice choice-dev">
            <div className="choice-text">
              <h3>Dev mock wallet</h3>
              <p>Signs as a seeded test player on the local chain. Dev and e2e builds only.</p>
            </div>
            <Button variant="wood" disabled={connecting} onClick={startMock}>Play as mock</Button>
          </li>
        ) : null}
        <li className="choice choice-quiet">
          <div className="choice-text">
            <h3>{build ? "Not yet" : "Keep looking around"}</h3>
            <p>{build ? "Write and check your room first: nothing is sent until you deploy." : "Ghosts walk free: no wallet, no transactions. You can join any time."}</p>
          </div>
          <Button variant="ghost" onClick={play.closeDialog}>{build ? "Not now" : "Keep looking"}</Button>
        </li>
      </ul>
      {sandbox ? (
        <p className="muted small">
          No wallets here: Adena would need the sandbox added as a network of its own, and its chain id changes at every nightly wipe.
        </p>
      ) : null}
      {play.error ? <p className="dialog-error" role="alert">{play.error}</p> : null}
    </Dialog>
  );
}
