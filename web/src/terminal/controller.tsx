// The command line's brain: what a typed line or a click does, for a ghost
// (answered here from RoomJSON) or a player (through the pipeline and the
// chain), and what the room says while you watch (live log lines).

import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import { type TxOutcome, WarrenTxError, callMessage, gnot } from "@warren/session-signer/core";
import { network } from "../config/networks.ts";
import { type GhostResult, ghost, nudge, playHint } from "../command/ghost.ts";
import { type Cmd, parse } from "../command/grammar.ts";
import { classifyOutput } from "../command/classify.ts";
import { dropHeard, newEntries } from "../command/heard.ts";
import { actorOf, heardText, logLine, lookLines, movesOf } from "../command/look.ts";
import { type CommandQueue, QueueFullError, createQueue } from "../command/queue.ts";
import { joinName, linesOf, route, runCommand } from "../command/pipeline.ts";
import { touch } from "../live/activity.ts";
import { useFx } from "../live/fx.ts";
import type { TrialAnswer } from "../play/trial.ts";
import { engine } from "../session/start.ts";
import { usePlay } from "../session/store.ts";
import { setWorldPrinter } from "./outlet.ts";
import { useSettings } from "../session/settings.ts";
import { bytes, seconds } from "../text/format.ts";
import { cleanTitle, sanitizeCommand } from "../text/sanitize.ts";
import { reads } from "../world/client.ts";
import { keys, useDirectory, usePlayer, useRoom, useWorld } from "../world/queries.ts";
import type { LogEntry, Room } from "../world/types.ts";
import { playerRoute, roomRoute } from "../world/links.ts";
import { isExitName, nameProblem } from "../world/validate.ts";
import { type ErrorContext, errorLines } from "./errors.ts";
import { secretProblem } from "./secrets.ts";
import { useTerminal } from "./store.ts";
import {
  TRIAL_DEADLINE_MS, blockedLines, isNudge, keptLine, limitLines, refusedLines, resetLine, trialBanner, trialReceipt, trialRefusal,
  walkedLine,
} from "./trial.ts";
import { ask } from "../ui/ask.tsx";
import type { Act, LineInit } from "./types.ts";

export interface CommandApi {
  /** Run a line as if typed (echoed). */
  readonly run: (line: string) => void;
  /** What a clicked token does. */
  readonly act: (a: Act) => void;
  /** Tip this room (master-signed). */
  readonly tip: (ugnot: bigint) => void;
  /** A tip is on its way: tip buttons wait (one at a time, never a double send). */
  readonly tipping: boolean;
  readonly self: string | null;
  readonly room: Room | null;
}

const Ctx = createContext<CommandApi | null>(null);

export function useCommands(): CommandApi {
  const c = useContext(Ctx);
  if (!c) throw new Error("useCommands outside CommandProvider");
  return c;
}

const CLIENT_VERBS = ["play", "join", "map", "build", "clear", "cls", "history"];
function isClientVerb(line: string): boolean {
  const c = parse(line);
  return CLIENT_VERBS.includes(c.verb) && c.args.length === 0;
}

const WORLD_HINT = "Type a command: look, n/s/e/w to walk, 'hello to talk, or help.";
const MAX_RECENT = 4;

const hint = (text: string, tokens?: LineInit["tokens"]): LineInit => (tokens ? { lane: "client", kind: "hint", text, tokens } : { lane: "client", kind: "hint", text });

/** Errors that say something about the play session: re-read it. */
const SESSION_CODES = new Set(["session-expired", "session-missing", "spend-limit", "not-allowed"]);

/** The echo's receipt for a command that did not go through. */
export function failReceipt(e: WarrenTxError): string {
  if (e.hash !== null) return "failed in block";
  if (e.code === "rejected") return "declined";
  if (e.code === "unconfirmed") return "sent · unconfirmed";
  return "refused · free";
}

/** How long to keep looking for a command that left unconfirmed (§4.6). */
const FOLLOW_MS = 120_000;
const FOLLOW_EVERY_MS = 4_000;

function receiptOf(o: TxOutcome, ms: number, via: string | null): string {
  const parts = [seconds(ms)];
  if (o.feeUgnot !== null) parts.push(`${gnot(o.feeUgnot)} GNOT`);
  let stored = 0;
  for (const e of o.events) if (e.kind === "deposit" && e.bytes > 0) stored += e.bytes;
  if (stored > 0) parts.push(`+${bytes(stored)}`);
  if (via) parts.push(via);
  return parts.join(" · ");
}

export function CommandProvider(props: { slug: string; children: ReactNode }): ReactNode {
  const { slug } = props;
  const [, navigate] = useLocation();
  const qc = useQueryClient();
  const room = useRoom(slug).data ?? null;
  const world = useWorld().data ?? null;
  const directory = useDirectory().data ?? null;
  const play = usePlay();
  const playerQ = usePlayer(play.status === "playing" ? play.master : null);
  const self = play.status === "playing" ? (playerQ.data?.name ?? null) : null;
  const append = useTerminal((s) => s.append);
  const update = useTerminal((s) => s.update);
  const settings = useSettings();
  const fx = useFx();

  const queue = useRef<CommandQueue>(createQueue());
  const looked = useRef<string | null>(null);
  const suppressLook = useRef<string | null>(null);
  const lastLog = useRef<{ slug: string; log: readonly LogEntry[] } | null>(null);
  const heardShown = useRef<Set<string>>(new Set());
  const hinted = useRef(false);
  const roomRef = useRef<Room | null>(room);
  useEffect(() => { roomRef.current = room; }, [room]);
  const tipBusy = useRef(false);
  const [tipping, setTipping] = useState(false);

  /** What a failure's suggestions depend on: chain state, never the failure's words (WS-1). */
  const joined = play.status !== "playing" || playerQ.data === undefined ? null : playerQ.data !== null;
  const errorCtx = useCallback((following = false): ErrorContext => ({ session: usePlay.getState().session, joined, following }), [joined]);

  // The spawn is WorldJSON.spawn (a path; the commons since wave 4): its slug
  // from the directory, or from the spawn's own RoomJSON while that loads.
  const spawnPath = world?.spawn ?? null;
  const spawnRoom = useRoom(spawnPath, false).data ?? null;
  const spawnSlug = useMemo(() => directory?.find((r) => r.path === spawnPath)?.slug ?? (spawnRoom !== null && spawnRoom.path === spawnPath ? spawnRoom.slug : null), [directory, spawnPath, spawnRoom]);

  const fresh = useCallback((ls: readonly LineInit[]): LineInit[] => (settings.typewriter ? ls.map((l) => ({ ...l, fresh: true })) : [...ls]), [settings.typewriter]);

  // Entering a room: its look, its last few lines, and (once) the hint.
  useEffect(() => {
    if (!room || room.slug !== slug || looked.current === slug) return;
    looked.current = slug;
    lastLog.current = { slug, log: room.log };
    if (suppressLook.current === slug) {
      suppressLook.current = null;
      return;
    }
    const lines: LineInit[] = lookLines(room, self, spawnPath);
    const visible = room.listed || room.path === spawnPath;
    if (visible) {
      // the player's own lines (and the room's echoes of their commands) are not repeated, as the world does
      const recent = room.log.filter((e) => actorOf(e) !== self).slice(-MAX_RECENT);
      for (const e of recent) {
        lines.push(logLine(e, false));
        heardShown.current.add(heardText(e, room.title));
      }
    }
    if (play.status !== "playing" && !hinted.current) {
      hinted.current = true;
      lines.push(playHint());
    }
    append(fresh(lines));
  }, [room, slug, self, spawnPath, play.status, append, fresh]);

  // Live: who comes and goes while you watch (the first read of a room only sets the baseline).
  const lastHere = useRef<{ slug: string; here: Room["here"]; more: boolean } | null>(null);
  useEffect(() => {
    if (!room || room.slug !== slug) return;
    const last = lastHere.current?.slug === slug ? lastHere.current : null;
    lastHere.current = { slug, here: room.here, more: room.hereMore };
    // a crowd past the list's cap would read as comings and goings: say nothing then
    if (last === null || last.here === room.here || last.more || room.hereMore || !(room.listed || room.path === spawnPath)) return;
    const prev = last.here;
    const moves = movesOf(prev, room.here, self);
    if (moves.length > 0) append(moves);
  }, [room, slug, self, spawnPath, append]);

  // Live: what others say and do here while you watch.
  useEffect(() => {
    if (!room || room.slug !== slug) return;
    const prev = lastLog.current?.slug === slug ? lastLog.current.log : null;
    lastLog.current = { slug, log: room.log };
    if (prev === null || prev === room.log) return;
    if (!(room.listed || room.path === spawnPath)) return;
    const added = newEntries(prev, room.log).filter((e) => actorOf(e) !== self);
    if (added.length === 0) return;
    for (const e of added) heardShown.current.add(heardText(e, room.title));
    append(added.map((e) => logLine(e, true)));
    if (added.some((e) => e.kind === "solved")) fx.celebrate();
  }, [room, slug, self, spawnPath, append, fx]);

  // Let dialogs print what the world answered (Join's welcome, Leave) through this terminal.
  useEffect(() => {
    setWorldPrinter((lines, p) => {
      const here = roomRef.current;
      // the output already holds the destination's look: do not print it again on arrival
      if (p.arrive !== null && here?.slug !== p.arrive) suppressLook.current = p.arrive;
      const out = dropHeard(lines, heardShown.current);
      append(fresh(classifyOutput(out, { room: here, next: null, self: p.self })));
    });
    return () => { setWorldPrinter(null); };
  }, [append, fresh]);

  const goTo = useCallback(async (destSlug: string): Promise<void> => {
    const dest = await qc.query({ queryKey: keys.room(destSlug), queryFn: () => reads.room(destSlug), staleTime: 2_000 });
    if (!dest || (!dest.listed && dest.path !== spawnPath)) {
      append([{ lane: "world", kind: "refusal", text: "That way is closed." }]);
      fx.refuse();
      return;
    }
    navigate(roomRoute(dest.slug));
  }, [qc, spawnPath, append, navigate, fx]);

  const clientCommand = useCallback((c: Extract<GhostResult, { kind: "client" }>["command"]): void => {
    switch (c) {
      case "play": { const p = usePlay.getState(); p.openDialog(p.status === "connected" && p.pending ? p.pending : "play"); break; }
      case "map": navigate("/map"); break;
      case "build": navigate("/build"); break;
      case "clear": useTerminal.getState().clear(); break;
      case "history": {
        const h = useTerminal.getState().history.slice(-20);
        append(h.length === 0
          ? [{ lane: "client", kind: "system", text: "No commands yet." }]
          : h.map((x, i) => ({ lane: "client", kind: "system", text: `${String(i + 1).padStart(3, " ")}  ${x}` })));
        break;
      }
    }
  }, [navigate, append]);

  /** A command that left unconfirmed: look it up by hash until it lands, fails in a block, or the wait runs out. */
  const follow = useCallback((hash: string, echoId: number, self: string | null): void => {
    const port = usePlay.getState().port;
    const lookup = port?.lookup?.bind(port);
    if (!lookup) return;
    const until = Date.now() + FOLLOW_MS;
    const tick = async (): Promise<void> => {
      try {
        const o = await lookup(hash);
        if (o) {
          update(echoId, { receipt: "landed late" });
          const here = roomRef.current;
          append([{ lane: "client", kind: "system", text: "That command landed after all." }]);
          append(fresh(classifyOutput(dropHeard(linesOf(o), heardShown.current), { room: here, next: null, self })));
          void qc.invalidateQueries({ queryKey: keys.room(here?.slug ?? slug) });
          return;
        }
      } catch (e) {
        if (e instanceof WarrenTxError && e.hash !== null) {
          update(echoId, { receipt: "failed in block" });
          append([{ lane: "client", kind: "system", text: "That command did land, and failed there." }, ...errorLines(e, errorCtx())]);
          return;
        }
      }
      if (Date.now() + FOLLOW_EVERY_MS > until) {
        update(echoId, { receipt: "not seen" });
        append([{ lane: "client", kind: "system", text: "Warren has not seen that command land in two minutes. It was probably dropped: check your account before trying again." }]);
        return;
      }
      setTimeout(() => { void tick(); }, FOLLOW_EVERY_MS);
    };
    setTimeout(() => { void tick(); }, FOLLOW_EVERY_MS);
  }, [append, update, fresh, qc, slug, errorCtx]);

  const playCommand = useCallback(async (line: string, echoId: number): Promise<void> => {
    const port = usePlay.getState().port;
    const here = roomRef.current;
    if (!port) return;
    const r = route(parse(line), port);
    // A command that goes to the wallet says so before the wallet asks.
    if (r.why !== null) append([{ lane: "client", kind: "hint", text: `Needs your wallet: ${r.why}${r.signer?.asks ? " Approve it in Adena." : ""}` }]);
    if (r.signer?.asks) update(echoId, { receipt: "approve in Adena…" });
    try {
      const res = await queue.current.push(() => runCommand(line, {
        port, worldPath: network.worldPath,
        confirmDeposit: (ugnot, n) => ask({
          title: "A storage deposit",
          lines: [`This command stores ${bytes(n)} on the chain, which locks a deposit of ${gnot(ugnot)} GNOT from your own balance.`],
          yes: `Store it (${gnot(ugnot)} GNOT)`,
        }),
      }));
      const control = usePlay.getState().control;
      if (res.declined) {
        update(echoId, { pending: false, receipt: "not sent" });
        return;
      }
      if (res.refusal || !res.outcome) {
        const e = res.refusal;
        update(echoId, { pending: false, receipt: e ? failReceipt(e) : "refused · free" });
        if (joinName(parse(line)) !== null && e?.code === "world-refusal") {
          append([{ lane: "client", kind: "hint", text: "Try another name: join <name>." }]);
        }
        if (e) {
          if (SESSION_CODES.has(e.code) && control) await control.refresh().catch(() => null);
          const hash = e.code === "unconfirmed" && port.lookup !== undefined ? e.sentHash : null;
          append(errorLines(e, errorCtx(hash !== null)));
          if (hash !== null) follow(hash, echoId, playerQ.data?.name ?? null);
        }
        if (e?.code !== "unconfirmed") fx.refuse();
        return;
      }
      if (res.route === "session" && control) void control.refresh().catch(() => null);
      const o = res.outcome;
      update(echoId, { pending: false, receipt: settings.receipts ? receiptOf(o, res.ms, res.route === "master" && (port.mode === "session" || port.mode === "wallet") ? "main key" : null) : "" });
      const me = playerQ.data?.name ?? joinName(parse(line));
      const enter = o.events.find((e) => e.kind === "world" && e.pkgPath === network.worldPath && e.type === "Enter" && e.attrs["name"] === me);
      let next: Room | null = null;
      if (enter?.kind === "world") {
        const path = enter.attrs["room"] ?? "";
        next = await reads.room(path).catch(() => null);
        if (next) qc.setQueryData(keys.room(next.slug), next);
      }
      const shown = heardShown.current;
      const out = dropHeard(res.lines, shown);
      const cmd = parse(line);
      append(fresh(classifyOutput(out, { room: here, next, self: me, said: cmd.verb === "say" ? cmd.text : null })));
      for (const e of o.events) {
        if (e.kind === "deposit" && e.pkgPath !== network.worldPath && e.bytes > 0) {
          const owner = directory?.find((r) => r.path === e.pkgPath);
          const who = owner ? `${cleanTitle(owner.title)}'s code` : `The realm ${e.pkgPath}`;
          append([{ lane: "client", kind: "warn", text: `${who} stored ${bytes(e.bytes)} in its own realm at your expense (${gnot(e.ugnot)} GNOT). Its owner can reclaim that deposit.` }]);
        }
        if (e.kind === "world" && e.pkgPath === network.worldPath && e.type === "Solved" && e.attrs["name"] === me) fx.celebrate();
      }
      void qc.invalidateQueries({ queryKey: keys.room(slug) });
      if (port.master) void qc.invalidateQueries({ queryKey: keys.player(port.master) });
      if (next && next.slug !== slug) {
        suppressLook.current = next.slug;
        navigate(roomRoute(next.slug));
      }
    } catch (e) {
      update(echoId, { pending: false, receipt: "" });
      if (e instanceof QueueFullError) append([{ lane: "client", kind: "error", text: e.message }]);
      else append([{ lane: "client", kind: "error", text: "Something went wrong talking to the chain. Try again." }]);
    }
  }, [append, update, fx, qc, slug, navigate, directory, fresh, settings.receipts, playerQ.data, errorCtx, follow]);

  /** RoomJSON by slug or path, from the cache when fresh: the trial guest's walking and the rooms it ends up in. */
  const roomOf = useCallback((ref: string): Promise<Room | null> => qc.query({ queryKey: keys.room(ref), queryFn: () => reads.room(ref), staleTime: 30_000 }), [qc]);

  /**
   * A ghost's command that would get the nudge, tried as the network's trial
   * account in a simulation (src/play/trial.ts). Any failure that is not the
   * room's own answer gives the nudge, as before.
   */
  const trialCommand = useCallback(async (line: string, cmd: Cmd, echoId: number, nudged: readonly LineInit[]): Promise<void> => {
    const refused = trialRefusal(cmd);
    if (refused) {
      append([refused]);
      return;
    }
    const here = roomRef.current;
    if (!here || spawnPath === null) {
      append(fresh(nudged));
      return;
    }
    update(echoId, { pending: true });
    const giveUp = (lines: readonly LineInit[] = nudged): void => {
      update(echoId, { pending: false, receipt: "" });
      append(fresh(lines));
    };
    let answer: TrialAnswer;
    try {
      answer = await queue.current.push(async () => {
        // the deadline starts when this command's turn comes; past it, the trial drops whatever arrives late
        let waiting = true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<null>((resolve) => { timer = setTimeout(() => { waiting = false; resolve(null); }, TRIAL_DEADLINE_MS); });
        const job = (async () => {
          const e = await engine();
          const trial = await e.pageTrial(network, { spawnPath, room: roomOf });
          return trial.run(line, here.path, () => waiting);
        })();
        job.catch(() => undefined);
        try {
          const got = await Promise.race([job, late]);
          if (got === null) throw new Error("the trial took too long");
          return got;
        } finally {
          clearTimeout(timer);
        }
      });
    } catch {
      // the chunk, the account, the node or the deadline: the trial stays out of the way
      giveUp();
      return;
    }
    if (!answer.ok) {
      if (answer.why === "limit") giveUp([...limitLines(answer.max), nudge()]);
      else if (answer.why === "reset") giveUp([resetLine(), ...nudged]);
      else if (answer.why === "down") giveUp();
      else {
        update(echoId, { pending: false, trial: true, receipt: trialReceipt(answer.used, answer.max) });
        const lines: LineInit[] = answer.first ? [trialBanner()] : [];
        if (answer.why === "blocked") {
          const stands = answer.roomPath === null ? null : await roomOf(answer.roomPath).catch(() => null);
          lines.push(...blockedLines(answer.worldText, stands ? cleanTitle(stands.title) : null));
        } else if (answer.error) {
          lines.push(...refusedLines(answer.error));
        }
        append(fresh(lines));
        fx.refuse();
      }
      return;
    }
    update(echoId, { pending: false, trial: true, receipt: trialReceipt(answer.used, answer.max) });
    const next = answer.nowPath !== answer.roomPath ? await roomOf(answer.nowPath).catch(() => null) : null;
    const lines: LineInit[] = answer.first ? [trialBanner()] : [];
    if (answer.walked.length > 0) lines.push(walkedLine(answer.walked));
    const out = dropHeard(answer.lines, heardShown.current);
    lines.push(...classifyOutput(out, { room: here, next, self: answer.name }).map((l): LineInit => ({ ...l, trial: true })));
    const kept = keptLine(answer.gained, answer.solved);
    if (kept) lines.push(kept);
    append(fresh(lines));
    if (answer.solved) fx.celebrate();
    // the guest moved on (a room's own verb took it): the ghost follows, without a second look
    if (next && next.slug !== here.slug && (next.listed || next.path === spawnPath)) {
      suppressLook.current = next.slug;
      navigate(roomRoute(next.slug));
    }
  }, [append, update, fresh, fx, spawnPath, roomOf, navigate]);

  const run = useCallback((typed: string): void => {
    touch();
    useTerminal.getState().settle();
    const line = sanitizeCommand(typed);
    const secret = secretProblem(line);
    if (secret !== null) {
      // never echoed, remembered or sent: chain text is public forever (WS-8)
      append([{ lane: "client", kind: "error", text: secret }]);
      fx.refuse();
      return;
    }
    const playing = usePlay.getState().status === "playing";
    const echoId = append([{ lane: "client", kind: "echo", text: line, ...(playing && line !== "" && !isClientVerb(line) ? { pending: true } : {}) }]).at(0);
    if (line === "") {
      append([playing ? { lane: "client", kind: "hint", text: WORLD_HINT } : playHint()]);
      return;
    }
    useTerminal.getState().remember(line);
    const cmd = parse(line);
    const st = usePlay.getState();
    if (!playing && st.status === "connected" && !isClientVerb(line) && room) {
      // connected, not playing yet: ghost commands still work; anything else points at the missing step
      const g = ghost(cmd, { room, net: network, players: world?.players ?? null, directory, spawnPath, spawnSlug });
      const nudged = g.kind === "lines" && g.lines.some((l) => l.kind === "hint" && l.text.includes("Type play"));
      if (nudged) {
        const step = st.pending ?? "play";
        const what = step === "join" ? "choose a name" : step === "grant" ? "approve a play session" : step === "burner" ? "fund your key" : "finish connecting";
        append([hint(`Almost there: ${what} to play.`, [{ text: "Almost there: " }, { text: what, act: { dialog: step } }, { text: " to play." }])]);
        return;
      }
    }
    if (isClientVerb(line)) {
      if (playing && (cmd.verb === "play" || cmd.verb === "join")) {
        if (self === null && st.control) {
          st.openDialog("join");
          return;
        }
        append([self === null
          ? { lane: "client", kind: "hint", text: "Choose a name: join <name> (3 to 16 of a–z, 0–9, _ and -)." }
          : { lane: "client", kind: "system", text: `You are already playing, as ${self}.` }]);
        return;
      }
      const r = ghost(cmd, { room: room ?? emptyRoom, net: network, players: null, directory, spawnPath, spawnSlug });
      if (r.kind === "client") clientCommand(r.command);
      return;
    }
    if (playing) {
      const name = joinName(cmd);
      const problem = name === null ? "" : nameProblem(name);
      if (problem !== "") {
        if (echoId !== undefined) update(echoId, { pending: false, receipt: "not sent" });
        append([{ lane: "client", kind: "error", text: `A name needs ${problem}.` }]);
        return;
      }
      if (echoId !== undefined) void playCommand(line, echoId);
      return;
    }
    if (!room) {
      append([{ lane: "client", kind: "system", text: "Still finding this room…" }]);
      return;
    }
    const r = ghost(cmd, { room, net: network, players: world?.players ?? null, directory, spawnPath, spawnSlug });
    if (r.kind === "lines") {
      // with a trial account on this network, what a ghost cannot do is tried in a simulation instead
      if (network.trialAddress !== null && st.status === "ghost" && echoId !== undefined && isNudge(r.lines) && (room.listed || room.path === spawnPath)) {
        void trialCommand(line, cmd, echoId, r.lines);
        return;
      }
      append(fresh(r.lines));
      if (r.lines.some((l) => l.kind === "refusal")) fx.refuse();
    } else if (r.kind === "go") {
      void goTo(r.slug);
    } else {
      clientCommand(r.command);
    }
  }, [append, update, self, room, world, directory, spawnPath, spawnSlug, clientCommand, playCommand, trialCommand, goTo, fresh, fx]);

  const act = useCallback((a: Act): void => {
    // an exit is walked as "go <exit>": a bare exit name could be any command ("clear", "say", "tip")
    if ("go" in a) { if (isExitName(a.go)) run(`go ${a.go}`); }
    else if ("examine" in a) run(`examine ${a.examine}`);
    else if ("take" in a) run(`take ${a.take}`);
    else if ("run" in a) run(a.run);
    else if ("player" in a) { const to = playerRoute(a.player); if (to !== null) navigate(to); }
    else if ("route" in a) navigate(a.route);
    else if ("dialog" in a) usePlay.getState().openDialog(a.dialog);
    else window.open(a.href, "_blank", "noopener,noreferrer");
  }, [run, navigate]);

  const tip = useCallback((ugnot: bigint): void => {
    const port = usePlay.getState().port;
    if (!port || !room || tipBusy.current) return;
    tipBusy.current = true;
    const send = (): void => {
      setTipping(true);
      const done = (): void => { tipBusy.current = false; setTipping(false); };
      const echoId = append([{ lane: "client", kind: "echo", text: `tip ${gnot(ugnot)} GNOT to ${cleanTitle(room.title)}`, pending: true }]).at(0);
      const msg = callMessage(port.master, network.worldPath, "Tip", [room.slug], `${ugnot.toString()}ugnot`);
      const t0 = performance.now();
      if (port.mode === "session") append([{ lane: "client", kind: "hint", text: `Needs your wallet: tips move your own GNOT, so your main key signs them.${port.wallet.asks ? " Approve it in Adena." : ""}` }]);
      if (port.wallet.asks && echoId !== undefined) update(echoId, { receipt: "approve in Adena…" });
      void queue.current.push(async () => {
        const sim = await port.wallet.simulate(msg, 20_000_000n);
        return port.wallet.send(msg, sim, "warren: tip");
      }).then((o) => {
        done();
        if (echoId !== undefined) update(echoId, { pending: false, receipt: receiptOf(o, performance.now() - t0, port.wallet.label) });
        append([{ lane: "client", kind: "system", text: `Thank you: ${gnot(ugnot)} GNOT went into ${cleanTitle(room.title)}'s tip jar.` }]);
        void qc.invalidateQueries({ queryKey: keys.room(slug) });
      }, (e: unknown) => {
        done();
        if (e instanceof WarrenTxError) {
          if (echoId !== undefined) update(echoId, { pending: false, receipt: failReceipt(e) });
          append(errorLines(e, errorCtx()));
        } else {
          if (echoId !== undefined) update(echoId, { pending: false, receipt: "" });
          append([{ lane: "client", kind: "error", text: "Something went wrong with the tip. Check your balance before trying again." }]);
        }
      });
    };
    // Adena shows the amount itself; a burner or mock wallet signs silently, so
    // ask here in the app's own dialog, since the GNOT is the player's own
    if (port.wallet.asks) { send(); return; }
    void ask({
      title: "Send a tip",
      lines: [`Tip ${gnot(ugnot)} GNOT from your own balance to ${cleanTitle(room.title)}? Its owner can claim it from the room's tip jar.`],
      facts: [["Room", cleanTitle(room.title)], ["Amount", `${gnot(ugnot)} GNOT`], ["Tip jar", room.jar]],
      yes: `Tip ${gnot(ugnot)} GNOT`,
    }).then((yes) => {
      if (yes) send();
      else tipBusy.current = false;
    });
  }, [append, update, room, qc, slug, errorCtx]);

  const api = useMemo<CommandApi>(() => ({ run, act, tip, tipping, self, room }), [run, act, tip, tipping, self, room]);
  return <Ctx.Provider value={api}>{props.children}</Ctx.Provider>;
}

const emptyRoom: Room = {
  path: "", slug: "", title: "", blurb: "", owner: "", offer: "", scene: "", state: "", verbs: [], exits: [],
  x: 0, y: 0, placed: false, listed: false, open: false, here: [], hereCount: 0, hereMore: false, floor: [], log: [],
  visits: 0, uniques: 0, solves: 0, tips: 0, firstSolvers: [], flags: 0, registered: 0, jar: "", handler: false, describe: false,
};
