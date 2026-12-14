// After a deploy (docs/design-web.md §1.3): what became of each package
// this browser sent, from the chain's vm/qpkgmeta_json, polled while it is
// on its way (submitted, in review, live, dropped); a link to the network's
// review board, whose JSON a page cannot read (it sends no CORS headers);
// and, once the room is live and listed, a way in dug from the Portal Hall
// or one of its wings, by the world's Dig rules.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useId, useState } from "react";
import { Link } from "wouter";
import { direction } from "../command/grammar.ts";
import { type Network, WORLD_PATH, network } from "../config/networks.ts";
import { usePlay } from "../session/store.ts";
import { cleanTitle } from "../text/sanitize.ts";
import { Badge } from "../ui/Badge.tsx";
import { Button } from "../ui/Button.tsx";
import { ask } from "../ui/ask.tsx";
import { reads, rpc } from "../world/client.ts";
import { roomRoute } from "../world/links.ts";
import { keys, useRoom } from "../world/queries.ts";
import type { Room } from "../world/types.ts";
import { isExitName } from "../world/validate.ts";
import { FailureView, failure } from "./Deploy.tsx";
import { pkgMeta } from "./remote.ts";
import { type Submission, submissions } from "./resubmit.ts";
import { type Phase, phaseOf } from "./status.ts";

/** The open room every builder may dig one way in from (the world's Dig: one exit per builder). */
export const PORTAL_HALL = "portalhall";
const NS = WORLD_PATH.slice(0, WORLD_PATH.indexOf("/world/"));
/**
 * Open rooms a builder may dig from, one exit each: the Portal Hall (a launch
 * room, whose slug is reserved) and its two wings, named by package path,
 * since slugs beyond the launch rooms go to whoever registers first. A wing
 * is offered only where it is registered and open (on Onyx; not in the launch).
 */
export const DIG_FROM = [
  { ref: PORTAL_HALL, name: "Portal Hall", the: "the Portal Hall", short: "the hall" },
  { ref: `${NS}/rooms/eastwing/v1`, name: "East wing", the: "the east wing", short: "the east wing" },
  { ref: `${NS}/rooms/westwing/v1`, name: "West wing", the: "the west wing", short: "the west wing" },
] as const;
type DigFrom = (typeof DIG_FROM)[number];
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const MAX_EXITS = 12;
/** A Dig with its way back stores ~4.1 KB (README): 0.41 GNOT at 100 ugnot a byte; the cap leaves room. */
const DIG_DEPOSIT = "1000000ugnot";

const TONE: Record<Phase, "gold" | "crystal" | "moss" | "ember" | "stone"> = {
  submitted: "gold", review: "crystal", live: "moss", dropped: "ember", taken: "ember",
};

/** The review board's page for a package, on networks that review packages. */
export function boardUrl(path: string): string | null {
  if (network.gpasUrl === null) return null;
  const u = new URL("/", network.gpasUrl);
  u.searchParams.set("path", path);
  return u.toString();
}

/** `sent` changes with every new submission, so the list (this browser's storage) is read again. */
export function Submissions(props: { current: string; sent: number }): ReactNode {
  const list = submissions(network.chainId);
  const [picked, setPicked] = useState<string | null>(null);
  if (list.length === 0) return <p className="muted">Nothing sent from this browser to {network.label} yet.</p>;
  const watched = list.find((s) => s.path === picked) ?? list.find((s) => s.path === props.current) ?? list.at(0);
  return (
    <div className="status">
      {list.length > 1 ? (
        <div className="status-list" role="group" aria-label="Your submissions">
          {list.slice(0, 8).map((s) => (
            <button
              key={s.path} type="button" className={`tok ${s.path === watched?.path ? "tok-on" : ""}`} aria-pressed={s.path === watched?.path}
              onClick={() => { setPicked(s.path); }}
            >
              {s.path.split("/").slice(-2).join("/")}
            </button>
          ))}
        </div>
      ) : null}
      {watched ? <Watch key={watched.path} sub={watched} /> : null}
    </div>
  );
}

function Watch(props: { sub: Submission }): ReactNode {
  const { sub } = props;
  const meta = useQuery({
    queryKey: [network.key, "pkgmeta", sub.path],
    queryFn: () => pkgMeta(rpc, sub.path),
    // on its way: every 5 s; settled (live or dropped): every minute
    refetchInterval: (q) => (q.state.data?.status === "live" || q.state.data?.status === "absent" ? 60_000 : 5_000),
    retry: 1,
  });
  // a package absent at a read soon after sending may simply not be in a block yet
  const fresh = meta.dataUpdatedAt - sub.at < 30_000;
  const view = phaseOf(meta.data && !(meta.data.status === "absent" && fresh) ? meta.data : null, sub.creator);
  const live = view.phase === "live";
  const room = useQuery({
    queryKey: keys.room(sub.path),
    queryFn: () => reads.room(sub.path),
    enabled: live,
    // the sandbox's lister lists a room within seconds: look sooner there
    refetchInterval: (q) => (q.state.data?.listed === true ? false : network.key === "sandbox" ? 4_000 : 15_000),
  });
  const board = boardUrl(sub.path);
  return (
    <div className="watch" aria-live="polite">
      <p className="watch-h">
        <Badge tone={TONE[view.phase]}>{view.label}</Badge> <code>{sub.path}</code>
      </p>
      <p>{view.detail}</p>
      <p className="muted">
        Sent at block {sub.height} from <code>{sub.creator}</code>.{" "}
        {meta.isFetching ? "Checking…" : meta.isError ? "Could not read its status just now." : ""}
      </p>
      {board ? (
        <p>
          <a href={board} target="_blank" rel="noopener noreferrer">The review board&apos;s page for it ↗</a>
          <span className="muted"> {network.label}&apos;s package reviews, read in your browser there.</span>
        </p>
      ) : null}
      {live && room.data ? <Registered room={room.data} /> : null}
      {live && room.isSuccess && room.data === null ? (
        <p className="field-msg field-bad">It is live, but the world has no room at this path: its init did not register one.</p>
      ) : null}
    </div>
  );
}

/** Why a registered room is not listed yet, and what lists it, on this page's network. */
export function unlistedNote(code: boolean, net: Network = network): string {
  if (net.key === "sandbox") {
    return "The sandbox's lister lists a room within seconds if the Workshop's code check finds no errors in its deployed code; nobody reads the code. If the check finds an error, it stays unlisted. A way in can be dug once it is listed: this page offers it then.";
  }
  return code
    ? "Its code runs in visitors' transactions, so it waits unlisted until the stewards have read it and list it. A way in can be dug once it is listed: this page offers it then."
    : "A room with no code is listed at once; this one is not yet. Check back soon.";
}

function Registered(props: { room: Room }): ReactNode {
  const { room } = props;
  const code = room.handler || room.describe;
  return (
    <div className="registered">
      <p>
        The world knows it: <Link href={roomRoute(room.slug)}><bdi>{cleanTitle(room.title)}</bdi></Link>,{" "}
        {room.listed ? "listed." : "unlisted for now."}
      </p>
      {room.listed ? <Dig room={room} /> : <p className="note">{unlistedNote(code)}</p>}
    </div>
  );
}

/** The world's exit name for what was typed: n → north, as Dig spells it. */
const exitOf = (s: string): string => direction(s.trim()) ?? s.trim().toLowerCase();

function Dig(props: { room: Room }): ReactNode {
  const { room } = props;
  const found = [
    useRoom(DIG_FROM[0].ref, false).data ?? null,
    useRoom(DIG_FROM[1].ref, false).data ?? null,
    useRoom(DIG_FROM[2].ref, false).data ?? null,
  ];
  const control = usePlay((s) => s.control);
  const qc = useQueryClient();
  const [pick, setPick] = useState<string | null>(null);
  const [dir, setDir] = useState(() => (isExitName(room.slug) ? room.slug : "down"));
  const [back, setBack] = useState("out");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ReturnType<typeof failure> | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const ids = { from: useId(), dir: useId(), back: useId(), msg: useId() };
  // the hall always shows (its state explains a refusal); a wing only when open
  const offered = DIG_FROM.map((f, i) => ({ f, r: found[i] ?? null })).filter(
    (o): o is { f: DigFrom; r: Room } => o.r !== null && (o.f.ref === PORTAL_HALL || o.r.open),
  );
  const into = offered.map((o) => ({ ...o, e: o.r.exits.find((e) => e.to === room.path) })).find((o) => o.e !== undefined);
  if (into?.e) {
    return (
      <p className="field-ok">
        {cap(into.f.the)}&apos;s <b>{into.e.dir}</b> exit leads here{done !== null ? ": dug just now" : ""}.{" "}
        <Link href={roomRoute(into.r.slug)}>Go to {into.f.the}</Link>
      </p>
    );
  }
  if (offered.length === 0) return <p className="muted">Looking for the Portal Hall…</p>;
  // by default the first open room with an exit to spare
  const chosen = offered.find((o) => o.f.ref === pick) ?? offered.find((o) => o.r.open && o.r.exits.length < MAX_EXITS) ?? offered[0];
  const { f: from, r: hall } = chosen;
  const d = exitOf(dir);
  const b = back.trim() === "" ? "" : exitOf(back);
  const problem =
    !hall.open ? `${cap(from.the)} is not open to builders now.`
      : hall.exits.length >= MAX_EXITS ? `${cap(from.the)} has 12 exits already, the most a room may have.`
        : !isExitName(d) ? "An exit is one word: a-z, 0-9, _ or -, at most 16."
          : hall.exits.some((e) => e.dir === d) ? `${cap(from.the)} already has an exit called ${d}.`
            : b !== "" && !isExitName(b) ? "The way back is one word too, or empty for none."
              : b !== "" && room.exits.some((e) => e.dir === b) ? `Your room already has an exit called ${b}.`
                : room.exits.length >= MAX_EXITS && b !== "" ? "Your room has 12 exits already: leave the way back empty."
                  : control === null ? "Connect the key that owns this room to dig."
                    : control.master !== room.owner ? "Only the room's owner can dig a way to it: connect that key."
                      : "";
  const dig = async (): Promise<void> => {
    if (control === null || problem !== "") return;
    setError(null);
    if (control.wallet === "burner") {
      const ok = await ask({
        title: "Dig a way in?",
        lines: [`From ${from.the}, ${d} leads to your room${b !== "" ? `, and ${b} leads back` : ""}. An open room gives each builder one way out of it.`],
        facts: [["Deposit cap", "1 GNOT"]],
        yes: "Dig",
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      await control.masterCall("Dig", [from.ref, d, room.path, b], "", "warren: dig a way in", DIG_DEPOSIT);
      setDone(d);
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.room(from.ref) }),
        qc.invalidateQueries({ queryKey: keys.room(room.path) }),
        qc.invalidateQueries({ queryKey: keys.map() }),
        qc.invalidateQueries({ queryKey: keys.rooms() }),
      ]);
    } catch (e) {
      setError(failure(e, control.wallet));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="dig" onSubmit={(e) => { e.preventDefault(); void dig(); }}>
      <p>
        Dig a way in from {from.the}, an open room: each builder may dig one exit from it to a room they own
        ({hall.exits.length} of {MAX_EXITS} taken).
      </p>
      <div className="dig-fields">
        {offered.length > 1 ? (
          <div className="field">
            <label className="field-label" htmlFor={ids.from}>Dig from</label>
            <select id={ids.from} className="field-input field-small" value={from.ref} onChange={(e) => { setPick(e.target.value); }} aria-describedby={ids.msg}>
              {offered.map((o) => (
                <option key={o.f.ref} value={o.f.ref}>
                  {o.f.name} ({o.r.exits.length} of {MAX_EXITS} taken)
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <div className="field">
          <label className="field-label" htmlFor={ids.dir}>Exit from {from.short}</label>
          <input id={ids.dir} className="field-input field-small" value={dir} onChange={(e) => { setDir(e.target.value); }} spellCheck={false} autoComplete="off" aria-describedby={ids.msg} />
        </div>
        <div className="field">
          <label className="field-label" htmlFor={ids.back}>Way back (optional)</label>
          <input id={ids.back} className="field-input field-small" value={back} onChange={(e) => { setBack(e.target.value); }} spellCheck={false} autoComplete="off" aria-describedby={ids.msg} />
        </div>
      </div>
      <p id={ids.msg} className={`field-msg ${problem === "" ? "field-ok" : "field-bad"}`} role="status">
        {problem === "" ? `${from.name} —${d}→ your room${b !== "" ? ` —${b}→ back` : ""}.` : problem}
      </p>
      <Button type="submit" variant="gold" disabled={busy || problem !== ""}>{busy ? "Digging…" : "Dig"}</Button>
      {error ? <FailureView f={error} /> : null}
    </form>
  );
}
