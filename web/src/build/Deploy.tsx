// Deploying a room from the Workshop (docs/design-web.md §1.3). The
// connected key signs MsgAddPackage (/vm.m_addpkg): the burner signs in the
// page, Adena in its own window. The cost is always simulated and shown
// before anything is signed. Whatever the wallet, the same package can be
// sent with gnokey: every file has a copy button, and the commands carry the
// real path and the simulated gas and deposit when there are any.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useId, useMemo, useState } from "react";
import { WarrenTxError, gnot } from "@warren/session-signer/core";
import { SANDBOX_MAX_TX_GAS, network, reviewsRooms } from "../config/networks.ts";
import { messageOf } from "../session/start.ts";
import { usePlay } from "../session/store.ts";
import type { DeployCost, PlayControl } from "../session/types.ts";
import { Button } from "../ui/Button.tsx";
import { Copy } from "../ui/Copy.tsx";
import { ask } from "../ui/ask.tsx";
import { rpc } from "../world/client.ts";
import { GAS_ESTIMATE, depositCap, deployFee, deployGas, deployCommand, amountText } from "./deposit.ts";
import { type MemFile, packageName, sourceBytes } from "./files.ts";
import { claSigned, mayDeployTo, pkgMeta, submissionPolicy } from "./remote.ts";
import { prepare, remember, submissionAt } from "./resubmit.ts";
import type { PkgMeta } from "./status.ts";

const NAMESPACE = /^[a-z][a-z0-9]*(?:[_-][a-z0-9]+)*$/u;

export interface Preflight {
  /** the network parks new packages for review ("inert") */
  readonly parks: boolean;
  readonly policy: string | null;
  /** r/sys/names' answer; null where the network does not ask */
  readonly mayDeploy: boolean | null;
  readonly cla: boolean | null;
  /** what is at the path now; null when it could not be read */
  readonly meta: PkgMeta | null;
}

async function preflight(path: string, signer: string, namespace: string): Promise<Preflight> {
  const [policy, mayDeploy, cla, meta] = await Promise.all([
    submissionPolicy(rpc),
    NAMESPACE.test(namespace) ? mayDeployTo(rpc, signer, namespace) : Promise.resolve(null),
    claSigned(rpc, signer),
    pkgMeta(rpc, path).catch(() => null),
  ]);
  return { policy, parks: policy === "inert" || (policy === null && reviewsRooms(network)), mayDeploy, cla, meta };
}

/** Why the chain would refuse this deploy before it runs a line of it, or null. */
function refusal(p: Preflight, path: string, namespace: string): string | null {
  if (p.meta?.status === "live") return `A package is live at ${path} already: a path is deployed once. Choose another name or version.`;
  if (p.meta?.status === "inert") return `A package at ${path} is waiting for review already. Watch it below, or choose another name or version.`;
  if (p.mayDeploy === false) return `The network's name registry (r/sys/names) does not let this key deploy under "${namespace}". Use your address as the namespace, or register the name first.`;
  if (p.cla === false) return "This network asks deployers to sign its contributor agreement (r/sys/cla) first.";
  return null;
}

interface Failure {
  readonly message: string;
  /** the chain's or a room's own words: untrusted, shown as text */
  readonly said: string | null;
  readonly detail: string;
}

export function failure(e: unknown, wallet: string | null): Failure {
  if (e instanceof WarrenTxError) {
    if (e.code === "unsupported" && wallet === "adena") {
      return { message: "This Adena could not sign a package deploy. Deploy with gnokey instead: the commands are below.", said: null, detail: e.detail };
    }
    if (e.code === "deposit-cap") {
      const what = e.bytes !== null && e.ugnot !== null ? `${String(e.bytes)} bytes (${gnot(e.ugnot)} GNOT)` : "more than the cap";
      return { message: `The package would store ${what}, over the deposit cap sent with it. Nothing happened. Preview the cost again.`, said: null, detail: e.detail };
    }
    return { message: e.message, said: e.worldText, detail: e.detail };
  }
  return { message: messageOf(e), said: null, detail: "" };
}

export function FailureView(props: { f: Failure }): ReactNode {
  return (
    <div className="dialog-error" role="alert">
      <p>{props.f.message}</p>
      {props.f.said !== null && props.f.said !== props.f.message ? <p>The chain said: <q>{props.f.said}</q></p> : null}
      {props.f.detail !== "" ? (
        <details>
          <summary>Details</summary>
          <pre className="code">{props.f.detail}</pre>
        </details>
      ) : null}
    </div>
  );
}

interface Costed {
  /** what the cost was simulated for: path and files */
  readonly sig: string;
  /** null: the wallet simulates it itself (Adena) */
  readonly cost: DeployCost | null;
}

/** The numbers a deploy is sent with: from a simulation, or the fallbacks when there is none. */
export function deployNumbers(cost: DeployCost | null, files: readonly MemFile[], parks: boolean): { gas: bigint; fee: bigint; cap: bigint; simulated: boolean } {
  const bytes = sourceBytes(files);
  if (!cost) {
    const gas = GAS_ESTIMATE;
    return { gas, fee: deployFee(gas, null), cap: depositCap({ simulated: null, sourceBytes: bytes, parks }), simulated: false };
  }
  const gas = deployGas(cost.gasUsed);
  return {
    gas, fee: deployFee(gas, cost.price), simulated: true,
    cap: depositCap({ simulated: cost.depositUgnot > 0n ? cost.depositUgnot : null, sourceBytes: bytes, parks }),
  };
}

export function DeploySection(props: {
  path: string;
  namespace: string;
  files: readonly MemFile[];
  /** the room's .gno file, where a resubmission's one-line mark goes */
  main: string;
  /** why the page will not deploy it yet (the check's errors, a bad path), or null */
  blocked: string | null;
  /** the files were changed to tell a resubmission apart */
  onMarked: (files: readonly MemFile[], n: number) => void;
  onSent: (path: string) => void;
}): ReactNode {
  const qc = useQueryClient();
  const control = usePlay((s) => s.control);
  const status = usePlay((s) => s.status);
  const wallet = usePlay((s) => s.wallet);
  const master = control?.master ?? null;
  const { path, files, namespace } = props;
  const sig = useMemo(() => `${path}\n${files.map((f) => `${f.name}\n${f.body}`).join("\n")}`, [path, files]);
  const pre = useQuery({
    queryKey: [network.key, "preflight", path, master ?? "", namespace],
    queryFn: () => preflight(path, master ?? "", namespace),
    enabled: master !== null && props.blocked === null,
    staleTime: 15_000,
    retry: 1,
  });
  const [costed, setCosted] = useState<Costed | null>(null);
  const [busy, setBusy] = useState<"" | "preview" | "deploy">("");
  const [error, setError] = useState<Failure | null>(null);
  const [marked, setMarked] = useState<number | null>(null);
  const ids = { cost: useId() };
  const parks = pre.data?.parks ?? reviewsRooms(network);
  const current = costed !== null && costed.sig === sig ? costed : null;
  const nums = deployNumbers(current?.cost ?? null, files, parks);
  const stop = props.blocked ?? (pre.data ? refusal(pre.data, path, namespace) : null);

  const preview = async (c: PlayControl): Promise<void> => {
    setBusy("preview");
    setError(null);
    try {
      // simulated with the generous cap; the deploy sends the cap the simulation sizes
      const cap = depositCap({ simulated: null, sourceBytes: sourceBytes(files), parks: true });
      const cost = await c.previewDeploy({ path, name: packageName(path), files, maxDeposit: `${cap.toString()}ugnot` });
      setCosted({ sig, cost });
    } catch (e) {
      setError(failure(e, wallet));
    } finally {
      setBusy("");
    }
  };

  const deploy = async (c: PlayControl, n: ReturnType<typeof deployNumbers>): Promise<void> => {
    setError(null);
    const p = await prepare(files, props.main, submissionAt(network.chainId, path));
    if (c.wallet === "burner") {
      const ok = await ask({
        title: "Deploy this room?",
        lines: [
          `Your burner key signs it and becomes the room's owner.${p.mark !== null ? ` One line changes first: // resubmitted ${String(p.mark)}.` : ""}`,
          parks ? "The network parks it for review; the deposit is taken when it is enabled, up to the cap."
            : network.key === "sandbox" ? "It goes live at once, and its init registers the room. The sandbox's lister lists it within seconds if the code check finds no errors in it."
              : "It goes live at once, and its init registers the room.",
        ],
        facts: [["Path", path], ["Fee", `${gnot(current?.cost?.feeUgnot ?? n.fee)} GNOT`], ["Deposit cap", `${amountText(n.cap)} GNOT`]],
        yes: "Deploy",
      });
      if (!ok) return;
    }
    if (p.mark !== null) {
      setMarked(p.mark);
      props.onMarked(p.files, p.mark);
    }
    setBusy("deploy");
    try {
      const out = await c.deploy({ path, name: packageName(path), files: p.files, maxDeposit: `${n.cap.toString()}ugnot` });
      remember({ chainId: network.chainId, path, creator: c.master, hash: out.hash, height: out.height, at: Date.now(), fingerprint: p.fingerprint });
      setCosted(null);
      props.onSent(path);
      // the path is taken now (or waiting for review): ask again, so the page says so
      void qc.invalidateQueries({ queryKey: [network.key, "preflight"] });
    } catch (e) {
      setError(failure(e, wallet));
    } finally {
      setBusy("");
    }
  };

  const facts = (
    <dl className="facts deploy-facts" id={ids.cost}>
      {current?.cost ? (
        <>
          <div><dt>Gas</dt><dd>{current.cost.gasUsed.toLocaleString("en")} <span className="muted">simulated</span></dd></div>
          <div><dt>Fee</dt><dd>{gnot(current.cost.feeUgnot)} GNOT</dd></div>
          <div>
            <dt>Storage</dt>
            <dd>
              {current.cost.depositUgnot > 0n
                ? `${String(current.cost.bytes)} bytes: ${amountText(current.cost.depositUgnot)} GNOT deposit`
                : "nothing taken now: the deposit is taken when the package is enabled"}
            </dd>
          </div>
        </>
      ) : null}
      <div><dt>Cap</dt><dd>{amountText(nums.cap)} GNOT <span className="muted">the most its storage may take</span></dd></div>
      {network.key === "sandbox" ? (
        <div><dt>Gas cap</dt><dd>{SANDBOX_MAX_TX_GAS.toLocaleString("en")} <span className="muted">the most gas the sandbox lets one transaction ask for</span></dd></div>
      ) : null}
    </dl>
  );

  return (
    <div className="deploy">
      {props.blocked !== null ? <p className="field-msg field-bad">{props.blocked}</p> : null}
      {control === null ? (
        status === "playing" ? (
          <p className="note">This wallet cannot sign a deploy here. Use a key in this browser or Adena, or gnokey below.</p>
        ) : (
          <div className="deploy-row">
            <p className="muted">Deploying needs a key: it signs the package and becomes the room&apos;s owner.</p>
            <Button variant="gold" disabled={status === "connecting"} onClick={() => { usePlay.getState().startBuilding(); }}>
              {status === "connecting" ? "Connecting…" : "Connect a wallet"}
            </Button>
          </div>
        )
      ) : (
        <>
          <dl className="facts deploy-facts">
            <div><dt>Signer</dt><dd><code>{control.master}</code> <span className="muted">{control.wallet === "burner" ? "burner key" : "Adena"}</span></dd></div>
            <div><dt>Path</dt><dd><code>{path}</code></dd></div>
            {pre.data ? (
              <div>
                <dt>Network</dt>
                <dd>
                  {pre.data.parks
                    ? `${network.label} parks new packages until its approvers enable them.`
                    : network.key === "sandbox"
                      ? `The ${network.label} deploys packages at once, under the signer's own address only.`
                      : `${network.label} deploys packages at once.`}
                  {pre.data.mayDeploy === true ? ` This key may deploy under ${namespace}.` : ""}
                  {pre.data.cla === true ? " Contributor agreement: nothing more to sign." : ""}
                </dd>
              </div>
            ) : null}
          </dl>
          {pre.isPending && props.blocked === null ? <p className="muted"><span className="spinner" aria-hidden="true" /> Asking the chain about this path…</p> : null}
          {pre.isError ? <p className="field-msg field-bad">Could not ask the chain about this path. Check your connection and try again.</p> : null}
          {stop !== null && props.blocked === null ? <p className="field-msg field-bad" role="status">{stop}</p> : null}
          {stop === null && pre.data ? (
            <>
              <div className="deploy-row">
                <Button variant="wood" disabled={busy !== ""} onClick={() => { void preview(control); }}>
                  {busy === "preview" ? "Simulating…" : current ? "Simulate again" : "Preview the cost"}
                </Button>
                {current ? (
                  <Button
                    variant="gold" disabled={busy !== ""} aria-describedby={ids.cost}
                    onClick={() => { void deploy(control, nums); }}
                  >
                    {busy === "deploy" ? (control.wallet === "adena" ? "Waiting for Adena…" : "Deploying…") : "Deploy"}
                  </Button>
                ) : null}
              </div>
              {current ? (
                current.cost === null ? (
                  <p className="note">
                    Adena simulates this deploy itself and shows its fee before you approve: the chain only prices new code
                    for a signed transaction, so the page cannot. The page sets the deposit cap below.
                  </p>
                ) : <p className="muted" role="status">Simulated just now on {network.label}: nothing was sent.</p>
              ) : null}
              {current ? facts : null}
            </>
          ) : null}
          {marked !== null ? (
            <p className="note" role="status">
              These exact bytes were sent to this path before, and the chain drops a resubmission it has seen. So one line
              changed: the file now ends <code>{`// resubmitted ${String(marked)}`}</code>.
            </p>
          ) : null}
          {error ? <FailureView f={error} /> : null}
        </>
      )}
      <CommandLineFallback path={path} files={files} nums={nums} open={control === null && status !== "connecting"} />
    </div>
  );
}

function CommandLineFallback(props: { path: string; files: readonly MemFile[]; nums: ReturnType<typeof deployNumbers>; open: boolean }): ReactNode {
  const { path, files, nums } = props;
  const parts = { path, dir: ".", gas: nums.gas, fee: nums.fee, deposit: nums.cap, chainId: network.chainId, remote: network.rpcUrl };
  const simulate = deployCommand({ ...parts, simulateOnly: true });
  const send = deployCommand({ ...parts, simulateOnly: false });
  return (
    <details className="cli" open={props.open}>
      <summary>Deploy with gnokey instead</summary>
      <p className="muted">
        Save these files in one folder, then run the commands from it with your own key in place of <code>YOUR_KEY</code>.
        {nums.simulated
          ? " The gas and deposit cap come from the simulation above."
          : " Without a simulation here the gas and cap are generous estimates: the first command prints the real gas, and the deposit is only ever what the room stores."}
      </p>
      {files.map((f) => (
        <div className="cli-file" key={f.name}>
          <div className="cli-file-h"><code>{f.name}</code> <Copy text={f.body} label={f.name} /></div>
          <pre className="code"><code>{f.body}</code></pre>
        </div>
      ))}
      <p className="field-label">1. Simulate: nothing is sent</p>
      <div className="deploy-cmd">
        <pre className="code"><code>{simulate}</code></pre>
        <Copy text={simulate} label="the simulate command" />
      </div>
      <p className="field-label">2. Deploy</p>
      <div className="deploy-cmd">
        <pre className="code"><code>{send}</code></pre>
        <Copy text={send} label="the deploy command" />
      </div>
    </details>
  );
}
