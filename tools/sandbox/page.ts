// The sandbox's one page (GET /): what it is, that it is wiped nightly,
// the faucet, and the rooms with what the lister decided. Plain HTML, no
// script. Every value from the chain (room titles, slugs, owners, lint
// messages) is a visitor's text and is escaped.

import type { Decision, RoomRow } from "./lister.ts";

export interface PageState {
  /** the run's chain id, new at every reset (chainid.ts); while not up, the last run's, or the one being started */
  readonly chainId: string;
  /** the URL this sandbox answers at, as the visitor reached it */
  readonly publicUrl: string;
  readonly phase: "starting" | "up" | "resetting" | "failed";
  readonly detail: string;
  readonly height: number | null;
  readonly resetAt: string;
  readonly nextReset: Date;
  readonly lastReset: Date | null;
  readonly dripUgnot: bigint;
  readonly dripsPerClient: number;
  readonly dripGapSec: number;
  readonly dripsPerHour: number;
  readonly floatLeft: bigint | null;
  readonly rooms: readonly RoomRow[];
  readonly decisions: ReadonlyMap<string, Decision>;
  readonly methods: readonly string[];
  readonly maxTxGas: bigint;
  readonly admin: string;
  /** set on a page answering a faucet form */
  readonly notice?: { readonly ok: boolean; readonly text: string };
}

export function esc(s: string): string {
  return s.replace(/[&<>"']/gu, (c) => `&#${String(c.charCodeAt(0))};`);
}

export function gnot(ugnot: bigint): string {
  const whole = ugnot / 1_000_000n;
  const frac = (ugnot % 1_000_000n).toString().padStart(6, "0").replace(/0+$/u, "");
  return frac === "" ? whole.toString() : `${whole.toString()}.${frac}`;
}

function inWords(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  const h = Math.floor(min / 60);
  return h > 0 ? `${String(h)} h ${String(min % 60)} min` : `${String(min)} min`;
}

/** rooms not listed shown on the page: anyone can deploy many */
const MAX_WAITING = 50;

const short = (a: string): string => (a.length > 14 ? `${a.slice(0, 8)}…${a.slice(-4)}` : a);

export function renderPage(s: PageState, now = new Date()): string {
  const phase =
    s.phase === "up" ? `Up, at block ${String(s.height ?? "?")}.`
    : s.phase === "resetting" ? "Being reset: the chain is wiped and the Warren launched again. Back in a few minutes."
    : s.phase === "starting" ? "Starting: launching the Warren. Back in a few minutes."
    : `Down: ${s.detail}`;
  const listed = s.rooms.filter((r) => r.listed);
  const waiting = s.rooms.filter((r) => !r.listed);
  const decisionOf = (r: RoomRow): string => {
    const d = s.decisions.get(r.path);
    if (d === undefined) return "waiting for the lister";
    return `${d.state}${d.reason !== "" ? `: ${d.reason}` : ""}`;
  };
  const notice = s.notice ? `<p class="${s.notice.ok ? "ok" : "bad"}" role="status">${esc(s.notice.text)}</p>` : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Warren sandbox</title>
<style>
body{font:16px/1.5 system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#222;background:#fbfaf7}
h1{font-size:1.6rem;margin-bottom:.2rem}h2{font-size:1.15rem;margin-top:2rem}
code{background:#eee;padding:0 .25rem;border-radius:3px;word-break:break-all}
.wipe{border:2px solid #b45309;background:#fff7ed;padding:.6rem .9rem;border-radius:6px}
.ok{color:#166534}.bad{color:#991b1b}table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:.2rem .4rem;border-bottom:1px solid #ddd;vertical-align:top}
input[type=text]{width:100%;max-width:30rem;font:inherit;padding:.3rem}button{font:inherit;padding:.3rem .8rem}
.muted{color:#666;font-size:.9rem}
</style>
</head>
<body>
<h1>Warren sandbox</h1>
<p>A throwaway chain where anyone can play <a href="https://github.com/OoJae/warren">Warren</a> and build rooms for it without a wallet. It is run by Warren's team, not by Gno.land, and it is not a Gno.land network: its GNOT are worthless and nothing here carries over anywhere.</p>
<p class="wipe"><b>The sandbox is wiped every night at ${esc(s.resetAt)} UTC</b> (next wipe in ${esc(inWords(s.nextReset.getTime() - now.getTime()))}). The Warren is then launched again with its launch rooms and the seeded template rooms; every player, item, room and balance made here since is gone.</p>
<p>${esc(phase)}${s.lastReset ? ` <span class="muted">Last reset ${esc(s.lastReset.toISOString().slice(0, 16).replace("T", " "))} UTC.</span>` : ""}</p>

<h2>Connect</h2>
<p>Chain id <code>${esc(s.chainId)}</code>${s.phase === "up" ? "" : " (the sandbox is not up; once it is, read the id here again)"}, JSON-RPC at <code>${esc(s.publicUrl)}</code> (POST only). With gnokey, add <code>-chainid ${esc(s.chainId)} -remote ${esc(s.publicUrl)}</code>.</p>
<p><b>The chain id is new at every wipe</b>, so that nothing signed before a wipe can be sent again after it. Read it here, or as <code>chainId</code> from <code>${esc(s.publicUrl)}/health</code>, before you sign. A wallet's network for the sandbox (a custom network in Adena, say) has to be added again after each wipe, with the new id.</p>
<p>A room you deploy goes under your own address: <code>gno.land/r/&lt;your address&gt;/&lt;name&gt;/v1</code>. Within seconds the sandbox's lister runs the Workshop's room lint on it and, if the lint finds no error, lists it in the world.</p>

<h2>Faucet</h2>
${notice}
<form method="post" action="/faucet">
<label for="address">Your address</label><br>
<input type="text" id="address" name="address" placeholder="g1…" required pattern="g1[02-9ac-hj-np-z]{38}" autocomplete="off" spellcheck="false">
<button type="submit">Send ${esc(gnot(s.dripUgnot))} sandbox GNOT</button>
</form>
<p class="muted">One drip per address and ${String(s.dripsPerClient)} per visitor between two wipes, at least ${String(s.dripGapSec)} s apart, to an address holding less than one drip; ${String(s.dripsPerHour)} an hour for everyone together.${s.floatLeft !== null ? ` ${esc(gnot(s.floatLeft))} GNOT left until the wipe refills it.` : ""} There is no captcha.</p>

<h2>Rooms listed (${String(listed.length)})</h2>
${listed.length === 0 ? "<p>None yet.</p>" : `<table><tr><th>Room</th><th>Title</th><th>Owner</th></tr>${listed.map((r) => `<tr><td><code>${esc(r.slug)}</code></td><td>${esc(r.title)}</td><td><code title="${esc(r.owner)}">${esc(r.owner === s.admin ? "sandbox" : short(r.owner))}</code></td></tr>`).join("")}</table>`}
${waiting.length === 0 ? "" : `<h2>Rooms not listed (${String(waiting.length)})</h2><table><tr><th>Room</th><th>Owner</th><th>Lister</th></tr>${waiting.slice(-MAX_WAITING).map((r) => `<tr><td><code>${esc(r.slug)}</code></td><td><code title="${esc(r.owner)}">${esc(short(r.owner))}</code></td><td>${esc(decisionOf(r))}</td></tr>`).join("")}</table>${waiting.length > MAX_WAITING ? `<p class="muted">The last ${String(MAX_WAITING)} shown.</p>` : ""}`}

<h2>What this sandbox is not</h2>
<p>On Onyx and mainnet a room with code stays unlisted until the Warren's stewards have read it. Here the lister lists any room the lint passes, and nobody reads the code. A room listed here says nothing about how it would fare there.</p>
<p class="muted">Served: ${s.methods.map((m) => `<code>${esc(m)}</code>`).join(" ")}; at most ${esc(s.maxTxGas.toString())} gas a transaction. Everything else, including every <code>unsafe_*</code> route and websockets, is refused.</p>
</body>
</html>
`;
}
