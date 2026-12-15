# Warren — web client design (Phase 4 contract)

This is the contract for `web/` and `packages/session-signer/`. Where this
document and the code disagree, fix one of them, never leave both. It builds
on `docs/design-core.md` (§9.2 user functions, §9.3 `Do`, §9.5/§9.7 reads,
§10 Render, §11 launch rooms) and never changes the chain contract: the
world's exported API and JSON are frozen. **MUST / SHOULD / MAY** are
normative.

The generated files `web/src/scene/scene.ts` and `web/src/scene/sprites_gen.ts`
(from `tools/tiles/gen.mjs`) are imported, never edited.

## 0. Facts this design rests on (verified 2026-12-03)

| Fact | How it was checked |
|---|---|
| Onyx RPC allows browsers: preflight `204`, `access-control-allow-origin: *`, methods `POST`, headers `content-type`; the indexer `/graphql/query` and gnodev's RPC answer the same | `curl -X OPTIONS` / `POST` with an `Origin` header |
| Onyx makes a block every ~3.7 s (h 1,587,353 → 1,587,553 in 733 s); `auth/gasprice` = `{"gas":"1000","price":"1ugnot"}` | RPC `block`, `abci_query` |
| The world is **not yet deployed** on Onyx (`package not found`) | `vm/qeval` |
| `vm/qeval_json` returns `{"results":[{"T":{…},"V":{"@type":"/gno.StringValue","value":"<the JSON text>"}}]}`; `RoomJSON` of an unknown room is `"null"`, `SceneSVG` is `""` | local gnodev |
| A `MsgCall` result (`deliver_tx.ResponseBase.Data`, base64) is the Gno repr: `("You say: hi" string)` plus a trailing `\n\n`; Go-quoted, printable UTF-8 kept raw (`→`) | gnokey and JS on gnodev |
| `deliver_tx.ResponseBase.Events` (amino JSON) holds the world's events (`{"@type":"/tm.Event","type":"Say","attrs":[{key,value}],"pkg_path":…}`) and `{"@type":"/tm.StorageDepositEvent","bytes_delta":"88","fee_delta":"8800ugnot","pkg_path":…}` | session-signed `Do` on gnodev |
| JSON-RPC `tx` with the **base64** hash returns `tx_result.ResponseBase.Data` on Onyx and gnodev | RPC |
| A session key made in JS, granted by a master with the exact message Adena encodes, signs `Do` (with `session_addr`); `getSession` shows `{account_number, sequence, expires_at, spend_limit, spend_period, spend_used?, spend_reset, allow_paths}` | `scratchpad/web/design-web/proto/proto.mjs` against gnodev v1.8.1 |
| Simulating an **unsigned** tx (pubkey, empty signature) works: Join simulated at 13.1M gas, its events include a `/tm.StorageDepositEvent` (proto bytes, decoded below) | `proto/sim.mjs` |
| `svg(room.scene, room.state, room.exits.map(e=>e.dir), room.here.map(h=>h.name))` equals `SceneSVG(slug)` byte for byte (Threshold; a room with state `lever=down;chest=open` and a player) | `proto/parity.mjs` |
| `MapSVG` viewBox is `0 0 (maxX−minX+3)·56 (maxY−minY+3)·56` over the rooms it draws (224×168 for cells (0,0),(1,0)) | gnodev + `mapsvg/v1/layout.gno` |
| gno-js-client + tm2-js-client 4.0.0 bundle to 352 KB min / **108 KB gzip** and need two shims: `crypto` (tm2 imports Node `crypto.randomFillSync`) and `global` | esbuild |
| `scene.ts` type-checks under `strict` + `exactOptionalPropertyTypes` (with the DOM lib) but not `noUncheckedIndexedAccess` (25 errors) | tsc 5.9.3 and 6.0.3 |
| typescript-eslint 8 (latest 8.74) supports TypeScript `>=4.8.4 <6.1.0`; npm latest is Vite 8, vitest 5, ESLint 10, TypeScript 7 | `npm view` |
| The fixture rooms (`fixtures/{study,rogue,bare}`) **cannot load on gnodev**: they hard-code the Onyx dev key as owner, and `RegisterRoom` panics `a room's owner must be the account that signs its registration` under gnodev's deployer (test1). Launch rooms (owner = deployer) register, unlisted until `SetListed` | gnodev log |
| Two JSON fields the code emits that §9.5/§9.7 omit: `RoomJSON.log[].agent` (bool) and `RoomsJSON[].placed` (bool) | `reads.gno` |

## 1. Product

### 1.1 Who arrives

- **A judge**, from the DoraHacks page, on desktop Chrome, probably without
  Adena, with two to five minutes. They must see something beautiful at once,
  see that it is live and shared, play in under a minute, and find the
  technical story (strangers' code, confined; sessions; deposits) without
  reading a manual.
- **A curious player**, often on a phone, who wants to walk around and talk.
- **A builder**, who wants to know how a room is made and read real rooms'
  code.

### 1.2 The first 30 seconds (normative)

| t | What happens |
|---|---|
| 0–1 s | Static shell paints (ink background, top bar, framed empty scene). `WorldJSON` → spawn → `RoomJSON(spawn)` in parallel with the JS. |
| ≤ 1.5 s | The spawn room's pixel-art scene fills the hero frame at a crisp integer scale; torches already flicker (SMIL in the SVG). Avatars of the players active there stand with name tags. |
| 1.5–4 s | The terminal types the room's look (title, blurb, `Exits:`, `Here:`), then up to four recent log lines (`bob [AI] says: …`). A gold block cursor blinks after `ghost@commons ›` (the spawn, `WorldJSON.spawn`, is the commons since wave 4, so the first look is the commons'). One hint line: *You're a ghost: walk with n/s/e/w or click a doorway. Type `play` to join (testnet, free).* On mainnet it reads *(with Adena and GNOT on gno.land mainnet), or play free on the testnet*, the last words a link to the testnet twin when the build names one (§3.3). |
| 4–30 s | The visitor clicks a doorway (or types `e`): a 4-step pixel dissolve, the URL becomes `/room/<slug>`, the next room types in. While they look, someone's line arrives live in the log. The top bar's **Play** button glows softly (once). |

### 1.3 Flows

**Ghost (no wallet, free).** Reads only, over JSON-RPC. Walk by clicking exits
or typing. Ghost commands run in the client from `RoomJSON`:
`look|l`, `go <exit>` and bare directions, `who`, `help`, `@exits`,
`@source`, `map`, `play`. Anything else answers *Ghosts can look and walk.
Type `play` to join.* An exit whose `slug` is `""` or whose room is unlisted
reads *That way is closed.*

**Ghost trial (a build with a trial account).** When the build sets
`VITE_WARREN_TRIAL_ADDRESS` (`config/networks.ts`), a ghost's command that
would get the nudge is tried instead (`play/trial.ts`, `terminal/trialRun.ts`,
both loaded with the first such command). The trial account is a plain,
funded account that never signs and never joins. Each command is one
unsigned transaction sent to `.app/simulate`: `Join(guest-xxxxxx)`, then a
`Do` for every earlier trial command, then this one, all with the trial
account as caller, an empty signature, 600M gas wanted and a 1 ugnot fee. State
carries from message to message, nothing is committed, and the last reply is
what the room said. The node charges the replay's storage deposits against
the account's balance in the simulation, so the client offers the trial only
when the account holds at least 1.5 GNOT (Onyx, measured: 1.107 GNOT for
Join and 20 commands, the whole Star Chart included; 1.147 GNOT for 64
messages, the most a replay holds, with the Star Chart and a first visit to
each of the six listed rooms). An account that has
never signed has no public key on chain; the build then needs it too
(`VITE_WARREN_TRIAL_PUBKEY`, base64 or gnokey's `gpub1…`).
- Every trial line carries a label: the echo *trial · simulated · not saved ·
  N of 20*, every other line *trial · not saved* (on a phone, once at the
  head of each run of trial lines, with a dashed rule down the run), and the
  first answer opens with *A trial: this room's own code answers a simulated
  guest. Nothing is signed, broadcast or saved, and no other player sees it.
  The scene and the side panel still show the saved world.* An item or a
  solve adds *In a trial nothing is kept…: type `play` to earn it for real.*
- The ghost walks as a ghost. Before a command the guest walks to the ghost's
  room inside the simulation (breadth first over `RoomJSON` exits). The
  first step that does not enter the room the route expects stopped the
  guest: its reply, the room's own words, is quoted, with where the guest
  stands (*It stands in The Lamplit Library, so this room's code did not
  run.*), and no step after it is kept.
- What a trial shows comes from the simulation: the reply, and while the
  guest stands in the ghost's room, `look` and `examine` go to the trial too,
  so the things on the floor, the exits and what the room's code says of
  itself are the simulated ones. The scene picture and the side panel stay
  the saved world's: they draw `RoomJSON`, which a simulated `MsgCall`
  cannot call (it is not a crossing function), and a simulated `MsgRun`
  needs a signature.
- `give`, `drop`, `tip` and `leave` (main key only) and speech are refused in
  one sentence each, with nothing sent.
- 20 commands; the guest's walking does not count, and a replay holds at
  most 64 messages. Then *That was the trial: 20 commands, none of them
  saved.* and the nudge, and after that only the nudge.
- It fails closed: the chunk not loading, the account missing or short of
  funds, the node down or refusing (rate limits included), a request past
  10 s or a command past 20 s, Join refused, a deposit or gas failure, a
  reply that cannot be read: the visitor gets today's answer (the nudge, or a
  ghost's look). After such a failure, `look` and `examine` stay the
  ghost's own for a minute. An earlier command that no longer replays (the
  live world moved) starts the trial over, and says so. One trial command
  runs at a time on a page, even across the terminal unmounting and
  mounting again.
- With no address set the client is as before: nothing of the trial loads
  and nothing is simulated.

**Play with Adena (recommended).** `play` or the Play button opens the
chooser. (1) `AddEstablish("Warren", [chainId])`, a pop-up unless already
connected. (2) Not joined (`PlayerJSON(master) == null`): the Join dialog
validates the name, shows the simulated cost, explains the session, then
**one** `DoContract` with two messages, `[m_call Join, m_create_session]`
(pop-up 2). If Adena refuses the pair (`INVALID_FORMAT`, `UNSUPPORTED_TYPE`,
or a failure not caused by a world panic), it falls back to two approvals.
Already joined: one `DoContract([m_create_session])`. (3) Every command after
that is signed in the page by the session key: **no pop-ups**.

**Play on testnet without a wallet (instant play, testnets only).** §2.

**Returning.** The session key is in the vault (§4.2) and still valid on chain
(§3.7): no pop-up at all. Expired, revoked or out of allowance: one approval
to renew.

**Master-only actions** (`give`, `drop`, `Tip`, `ClaimTips`, `Leave`): routed
to the wallet (Adena pop-up; burner silent) with a one-line reason (*give and
drop need your main key: a session key could give away what you hold*).

**Builder.** The top bar's **Build** opens `/build`: what a room is (a realm
that calls `RegisterRoom` from `init`), why rooms with code are reviewed
before listing, links to gnoweb's "Build a room" section
(`<gnoweb>/r/nym-warren001/world/v1`), the launch rooms' `$source`, and the
repo docs. The **Workshop** (`shell/Workshop.tsx`, `build/*`; §8.2) turns a
player into a builder in seven steps on that page: pick one of seven
templates (Door, Container, Dialogue, Riddle, Item gate, Per-player lock,
Scenery), name it (namespace, name, version: `gno.land/r/<ns>/<name>/v1`, the
namespace defaulting to the connected key's address), edit its one `.gno`
file in a line-numbered textarea (`gnomod.toml` is written for it), sketch
its scene (the sketcher edits the source's `Scene` literal in place and draws
it with the world's own renderer), read the **room lint** (errors, warnings
and notes, each naming the rule it comes from and the line, a click away),
**deploy** it (the connected key signs `/vm.m_addpkg`, after a simulation
whose gas, fee, storage and deposit cap are on screen; or with gnokey, every
file and both commands a copy button away), then **watch** it (submitted, in
review, live, dropped, from `vm/qpkgmeta_json`; the network's review board
linked) and, once it is listed, **dig a way in** from the Portal Hall. A
room page runs the same lint on the room's deployed code (§5.7). There is
no AI drafting. Every room panel also carries **Read its code** (`$source`).

**Leave the Warren** (frees the record, burns the items, refunds the deposit):
Settings only, typed confirmation (`leave <name>`), master-signed.

### 1.4 Promises

- No pop-up per command once a session exists.
- Every `MsgCall` the client builds carries `max_deposit: "500000ugnot"`
  (design-core §9.7, Known costs). Nothing is ever signed uncapped.
- An unlisted room's words (title, blurb, log, scene) are never shown; it is
  `<slug> (unlisted)`, as Render does.
- Chain text never renders as client chrome: room and player text cannot fake
  a system message, an error, a receipt or a link (§3.12, §5.6).

## 2. Instant play on testnet

### 2.1 Findings

- **Agent faucet** (`https://faucet-agent.onyx.testnets.gno.land/fund`). Its
  README (`gnoverse/gno-mcp/cmd/agentfaucet`) says it funds **agent keys** for
  gnomcp's `gno_faucet_fund`. Defaults: 1,000 GNOT a grant, one grant per
  address per 24 h, 60 per IP per hour, **100,000 GNOT a day in total (~100
  grants a day, shared by every agent on Onyx)**, limits kept in memory. `GET /`
  is 404; `OPTIONS /fund` is 405 with no `Access-Control-Allow-Origin`, so a
  page cannot call it. A proxy would put every visitor behind one IP and drain
  a pool meant for agents. **Not for Warren's visitors; Warren does not call
  it.**
- **Official faucet** (`https://faucet.gno.land`, the Gno Faucet Hub; Onyx
  entry `https://faucet.onyx.testnets.gno.land`, 100/200/300 GNOT). It is
  gated by **hCaptcha** (site key in the hub's bundle): for humans, one at a
  time. It cannot be automated, and Warren must not try.

### 2.2 Decision

No public faucet allows fully automatic funding. Warren ships **"Play on
testnet without a wallet"**: a throwaway master key made in this browser, plus
a guided faucet step (the visitor solves the captcha in a new tab while the
page watches the balance). Measured path: ~45–70 s, most of it the captcha.
Ghost mode covers the first 30 seconds. A sponsored drip that would make it
one click is an open question (§7, Q1).

### 2.3 Burner spec

- Offered only when `network.instantPlay` (Onyx and local builds; never
  mainnet). The chooser labels it **Play on testnet without a wallet**, and
  the first screen says, verbatim:
  > We'll make a throwaway key in this browser. It works only on the Onyx
  > testnet, whose GNOT are free and worthless. It is as safe as this browser
  > tab: anything that can run code on this page could use it. Clearing this
  > site's data deletes it, and your player with it (you can save its 24 words
  > first). Never send real funds to it.

  with a checkbox *I understand* that enables **Make my key**.
- Key: a 24-word BIP-39 mnemonic (`@scure/bip39`), derived at
  `m/44'/118'/0'/0/0` (gnokey's and Adena's default), so the words import into
  Adena or gnokey later (*Graduate to a real wallet*). Stored in the vault
  (§4.2) as `burner:<chainId>`. **Save my 24 words** is hold-to-reveal, never
  logged, never sent.
- Funding screen: the address (copy button, QR), **Get free testnet GNOT**
  opens `network.faucetUrl` in a new tab with the steps (*choose Onyx Faucet,
  paste, solve the captcha, 100 GNOT*). The page polls
  `auth/accounts/<address>` every 3 s while the screen is open and moves on by
  itself at ≥ 1 GNOT. On `dev` the e2e harness funds it from test1.
- Then the Join dialog (no session step: the burner **is** the master and
  signs every message silently through the same pipeline; §3.6).
- Settings → **Forget this key** (typed confirmation; offers Leave first).
- Pre-freeze, a returning burner player is recognised before the play
  chunk loads: `session/burnerHint.ts` keeps `warren.burner.<chainId>` in
  localStorage (no key: `""` for a burner with no player yet, else its
  player's name, checked against `NAME`), set when a burner is made, when
  one settles (its player, if any), on Join and on Leave (back to `""`),
  and cleared when the vault turns out to hold none or on **Forget**. While
  it is set, the top bar's **Play** reads **Continue as <name>**
  (`aria-label` *Continue playing as <name>*; the name is hidden under
  1024 px) and opens the burner dialog directly, which resumes the key; the
  Play chooser's burner row reads *Your key in this browser* with
  **Continue**, first. The vault stays the truth: a stale hint costs one
  dialog that finds no key and clears it.

## 3. Architecture

### 3.1 Layout (npm workspaces)

```
package.json                    # private; "workspaces": ["web", "packages/*"]
packages/session-signer/        # @warren/session-signer: keys, vault, messages, sign, gas, errors (§4)
  src/{index,rpc,keys,vault,messages,sign,gas,result,events,errors}.ts  src/shims/crypto.ts
  test/*.test.ts  test/fixtures/*.json
web/                            # @warren/web: Vite + React app
  index.html  vite.config.ts  tsconfig.json  eslint.config.js  playwright.config.ts
  public/fonts/DepartureMono-Regular.woff2 + OFL.txt  public/404.html (SPA fallback)
  src/main.tsx  src/app/{App,routes}.tsx
  src/config/networks.ts
  src/chain/{rpc,qeval}.ts                       # tiny, dependency-free; used by ghosts
  src/world/{types,decode,validate,reads,queries,mapGeometry}.ts
  src/scene/{scene.ts,sprites_gen.ts}            # GENERATED, never edited
  src/scene/{Scene.tsx,scale.ts,still.ts,alt.ts}
  src/wallet/{types,adena,burner,detect}.ts
  src/session/{manager,store}.ts
  src/command/{pipeline,queue,ghost,classify,complete,heard}.ts
  src/terminal/{Terminal,Line,Prompt,typewriter,store}.tsx|ts
  src/panels/{HerePanel,BagPanel,RoomPanel}.tsx  src/map/MapView.tsx
  src/shell/{TopBar,SessionChip,PlayDialog,JoinDialog,GrantDialog,BurnerDialog,BuildPage,PlayerPage}.tsx
  src/ui/{Frame,Button,Badge,Dialog}.tsx  src/styles/{tokens,base}.css
  src/text/{sanitize,format}.ts
  e2e/{global-setup,global-teardown}.ts  e2e/support/{adena-mock,chain}.ts  e2e/realms/<name>/v1/  e2e/*.spec.ts
```

### 3.2 Tooling

- Vite 8 (`@vitejs/plugin-react` 6), React 19, TypeScript `~6.0.3` (not 7:
  typescript-eslint 8 needs `<6.1`), `@tanstack/react-query` 5, `zustand` 5,
  `wouter` 3, `@gnolang/gno-js-client` and `@gnolang/tm2-js-client` pinned at
  exactly `4.0.0` (signer package only), `@noble/curves` 2, `@scure/bip39` 2.
  Tests: vitest 5 (+ jsdom, `fake-indexeddb`), `@playwright/test` 1.65,
  `@axe-core/playwright`. Lint: ESLint 10 flat config, `typescript-eslint`
  `strictTypeChecked`, `react-hooks`, `jsx-a11y`; generated scene files are
  ignored. Lockfile committed; exact versions for the chain libraries.
- `web/tsconfig.json`: `strict`, `exactOptionalPropertyTypes`,
  `noImplicitReturns`, `noFallthroughCasesInSwitch`, `noUnusedLocals`,
  `noUnusedParameters`, `verbatimModuleSyntax`, `allowImportingTsExtensions`
  (scene.ts imports `./sprites_gen.ts`), `noEmit`, lib `es2022, dom,
  dom.iterable`. **Not** `noUncheckedIndexedAccess` (the generated scene fails
  it); the signer package turns it on.
- `vite.config.ts`: `resolve.alias.crypto` →
  `packages/session-signer/src/shims/crypto.ts` (`randomFillSync(a) =
  crypto.getRandomValues(a)`); `define.global = "globalThis"`. The signer
  package is loaded with `import()` when the visitor starts to play or, on a
  build with a trial account, tries a command as a trial (§1.3); a ghost
  that does neither never downloads it.
- Root scripts: `build` (signer, then web), `test` (vitest in both), `lint`
  (`eslint . && tsc -b`), `e2e` (Playwright in web). All must be green.
- Budgets (checked by `web/scripts/size.mjs` in CI): initial JS ≤ 160 KB
  gzip (React, Query, wouter, app, scene renderer ≈ 22 KB); signer chunk
  ≤ 130 KB gzip; fonts ≤ 40 KB.

### 3.3 Networks

```ts
// web/src/config/networks.ts
export interface Network {
  readonly key: "onyx" | "mainnet" | "local" | "sandbox";
  readonly chainId: string;          // "onyx-1" | "gnoland-1" | "dev" | the sandbox's, from /health
  readonly label: string;            // "Onyx testnet" | "gno.land mainnet" | "Local dev" | "Warren sandbox"
  readonly rpcUrl: string;           // JSON-RPC over HTTP POST
  readonly gnowebUrl: string | null; // links only: $source, ghost pages, journeys; null: none shown
  readonly indexerUrl: string | null;
  readonly faucetUrl: string | null; // "https://faucet.gno.land" on Onyx
  readonly worldPath: "gno.land/r/nym-warren001/world/v1";
  readonly instantPlay: boolean;     // burner allowed
}
export const MAX_DEPOSIT = "500000ugnot";
```

Onyx: `https://rpc.onyx.testnets.gno.land:443`, `https://onyx.testnets.gno.land`,
`https://indexer.onyx.testnets.gno.land/graphql/query`. Local: `dev`,
`http://127.0.0.1:26657`, `http://127.0.0.1:8888` (overridable by `VITE_RPC_URL`,
`VITE_GNOWEB_URL`). The build picks one with `VITE_WARREN_NETWORK`; dev builds
also accept `?net=local|onyx|mainnet`. Mainnet (pre-freeze): `gnoland-1`,
"gno.land mainnet", `https://rpc.gno.land:443`, `https://gno.land`,
`https://indexer.gno.land/graphql/query`, no faucet, **no instant play**
(real GNOT: the burner row, its hint and its *Continue* never show).
`vite.config.ts` keeps the same three entries as origins: the CSP's
`connect-src` is the build's RPC origin plus its indexer's (none for
local), and the no-script link is the build's gnoweb world page; an
unknown `VITE_WARREN_NETWORK` fails the build, and so does a production
build without one. A mainnet build may name a testnet twin
(`VITE_WARREN_TWIN_URL`, the same client built for Onyx), linked where a
visitor has no wallet, no GNOT or too little (web/README.md). `tools/launch.sh -n
mainnet` launches the world there (design-core §15).

**The Warren sandbox** (`tools/sandbox`, added 2026-12-14) is a fourth
network, picked by the build only (`VITE_WARREN_NETWORK=sandbox`, never
`?net=`), with its address from `VITE_RPC_URL`, which such a build requires.
It is a throwaway gnodev run by Warren's team, labelled "Warren sandbox"
and never a testnet or a Gno.land network: instant play, no indexer, no
trial, no review board, and **no gnoweb** (`gnowebUrl: null`: every link
builder in `world/links.ts` returns null, and every page leaves the link
out). Its chain id changes at every start and nightly wipe, so the build
holds none: `sandbox/booted.ts`, which `networks.ts` imports, awaits
`<rpcUrl>/health` at the top level until it answers `up` (other builds drop
the await at build time), so no module reads `network` before the chain id
is fixed for the page's life; meanwhile a plain DOM notice ("The sandbox
cannot be reached" / "is being reset", Try again) stands in for the app. A
chain id of `gnoland-1` or `onyx-1` is refused. The burner vault entry and
its hint are keyed by chain id (§2.3), so the page after a wipe offers a new
key by itself. A banner under the top bar polls `/health` (every minute,
10 s during a reset; at once on an RPC 503): wiped nightly and when next;
being reset; or, once another chain is up (a new chain id or a later
`lastReset`), "The sandbox was reset. Reload to play on the new chain."
Play offers the burner only (Adena would need a custom network whose chain
id changes nightly), funded by one button that POSTs its address to
`<rpcUrl>/faucet` and shows the answer (the countdown uses `Retry-After`,
which the sandbox exposes to the page). The Workshop puts a room under
the signer's own address only (the sandbox's proxy refuses any other
namespace), says that the sandbox's lister lists a room within seconds when
the code check finds no errors and that nobody reads it, deploys at once
(no parking), and states the 500M gas cap. `vite.config.ts` puts the
sandbox's origin in `connect-src` and replaces the no-script gnoweb link
with a sentence.

### 3.4 Reads

`chain/rpc.ts` is ~60 lines of `fetch`: `abciQuery(path, dataB64)` → `{ data:
Uint8Array; height: number }`, 10 s timeout (`AbortController`), retry on
network errors after 1, 2, 4 s, no retry on an ABCI error (`ResponseBase.Error`
non-null → `ReadError` carrying `@type` and `Log`). `chain/qeval.ts` sends
`vm/qeval_json` with `<worldPath>.<expr>` and returns `results[0].V?.value ??
""`.

Expressions are built only from validated values (`world/validate.ts`):

```ts
export const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,22}[a-z0-9])?$/;
export const NAME = /^[a-z][a-z0-9_-]{2,15}$/;
export const PATH = /^gno\.land\/r\/[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)*$/; // ≤ 256 bytes
export const ADDR = /^g1[02-9ac-hj-np-z]{38}$/;
export const RESERVED = ["admin","all","commons","everyone","ghost","library","me","mod","moderator",
  "observatory","official","policy","portalhall","steward","stewards","system","threshold","tinker",
  "warden","warren","world","you"] as const;
// RoomJSON(${JSON.stringify(ref)}) only after SLUG.test(ref) || PATH.test(ref)
```

Types mirror the **as-built** JSON exactly (`reads.gno` for the JSON;
the journal rings it reads are in `world.gno`).
`world/decode.ts` turns `unknown` into these with hand-written guards (no
`any`, no schema library); integers must be safe integers; a field that fails
makes the whole read a `DecodeError` shown as *This room's data didn't make
sense to us*.

```ts
export interface Exit { dir: string; to: string; slug: string }            // slug "" = destination gone
export interface Presence { name: string; agent: boolean }
export interface Item { serial: number; kind: string; name: string; note: string; issuer: string }
export type LogKind = "say" | "emote" | "solved" | "echo";
export interface LogEntry { h: number; name: string; kind: LogKind; text: string; agent: boolean; by: string }
export interface Room {
  path: string; slug: string; title: string; blurb: string; owner: string; offer: string;
  scene: string; state: string; verbs: string[]; exits: Exit[]; x: number; y: number;
  placed: boolean; listed: boolean; open: boolean; here: Presence[]; hereCount: number;
  hereMore: boolean; floor: Item[]; log: LogEntry[]; visits: number; uniques: number;
  solves: number; tips: number; firstSolvers: string[]; flags: number; registered: number;
  jar: string; handler: boolean; describe: boolean;
}
export interface RoomSummary { slug: string; path: string; title: string; owner: string; x: number; y: number;
  placed: boolean; count: number; listed: boolean; visits: number; solves: number }
export interface Resident { kind: string; model: string; operator: string; session: string; declared: number }
export interface Player { name: string; address: string; room: string; slug: string; inventory: Item[];
  solves: number; trail: string[]; lifts: number[]; resident: Resident | null; joined: number; last: number;
  commands: number }
export interface World { version: string; path: string; admin: string; spawn: string; policy: string;
  successor: string; offeredPolicy: string; offeredSuccessor: string; rooms: number; players: number;
  items: number; height: number }
export interface JournalEntry { h: number; type: string; attrs: Record<string, string> }
export interface FlagReport { h: number; name: string; reason: string }

export interface Reads {
  world(): Promise<World>;
  room(ref: string): Promise<Room | null>;            // RoomJSON
  rooms(page: number): Promise<RoomSummary[]>;        // RoomsJSON, 100 a page
  player(who: string): Promise<Player | null>;        // PlayerJSON (name or address)
  mapSvg(): Promise<string>;                          // MapSVG
  journal(): Promise<JournalEntry[]>;                 // JournalJSON
  flags(ref: string): Promise<FlagReport[] | null>;   // FlagsJSON
}
```

Wave 4 (additive). `by` is the player whose command made the room speak:
RoomJSON sends it only on echo entries, and the decoder sets it to `""` on
the others. An echo must have `name: ""` and `agent: false` and must carry
`by`; otherwise the read fails. `Player.lifts` holds the indices in `trail`
of the rooms the player was carried to rather than walked to (`home`, or
moved out of a room that closed). Data without `lifts` reads as `[]`; each
entry must be a safe integer, at least 1, below `trail.length`, and larger
than the one before; otherwise the read fails.

The scene is drawn locally with `svg(room.scene, room.state,
room.exits.map(e => e.dir), room.here.map(h => h.name))` (byte-identical to
`SceneSVG`); `SceneSVG` is used only by the parity test.

### 3.5 Transactions and results

Every call is one shape (empty coin fields are `""`, never `[]`):

```ts
{ type: "/vm.m_call", value: { caller: master, send: "", max_deposit: MAX_DEPOSIT,
  pkg_path: worldPath, func: "Do", args: [command] } }   // Tip: send "<n>ugnot"
```

- **Result text.** `parseGnoResults(data)` reads each line `("…" string)` and
  unquotes Go escapes (`\a \b \f \n \r \t \v \\ \" \' \xHH \ooo \uHHHH
  \UHHHHHHHH`) into bytes, then decodes UTF-8 (`TextDecoder`, non-fatal). A
  non-string result is an error. `Do` output is that string split on `\n`.
- **Events.** `parseEvents(json)` →
  `{kind:"world", type, attrs, pkgPath} | {kind:"deposit", bytes, ugnot,
  pkgPath} | {kind:"refund", bytes, ugnot, pkgPath, withheld}` from
  `/tm.Event`, `/tm.StorageDepositEvent`, `/tm.StorageUnlockEvent`. A world
  event (`Enter`, `Solved`, `Grant`, …) is believed **only** when `pkgPath ===
  worldPath`: rooms can emit events too. Deposit events of any other realm
  are a room storing state at the player's expense; the client says so (§5.6).
- **Simulated deposits** arrive as proto `Any`s; `decodeDepositEvent(bytes)`
  reads field 1 (zigzag varint `bytes_delta`), 2 (string `fee_delta`), 3
  (string `pkg_path`). Golden from Join on gnodev:
  `08ce26120b32343731303075676e6f741a21676e6f2e6c616e642f722f6e796d2d77617272656e3030312f776f726c642f7631`
  → `{bytes: 2471, fee: "247100ugnot", pkgPath: worldPath}`.

### 3.6 Wallet adapters

Every adapter speaks Adena's message format, so the session signer, the
burner, the e2e mock and Adena itself share one shape.

```ts
// web/src/wallet/types.ts  (AdenaMessage and TxOutcome come from @warren/session-signer)
export interface MasterAccount { address: string; pubKeyB64: string | null; balance: bigint; chainId: string }
export interface WalletAdapter {
  readonly kind: "adena" | "burner";
  readonly grantsSessions: boolean;                     // adena: true; burner: false (it is the master)
  connect(net: Network): Promise<MasterAccount>;        // adena: AddEstablish (+ GetAccount, GetNetwork)
  account(): Promise<MasterAccount>;
  send(msgs: AdenaMessage[], memo: string): Promise<TxOutcome>; // adena: pop-up; burner: silent
  onChange(cb: (e: { kind: "account" | "network"; value: string }) => void): () => void;
  disconnect(): Promise<void>;                          // forgets local state; never revokes by itself
}
```

- **Adena** (`wallet/adena.ts`): typed facade over `window.adena` (§4.3); waits
  up to 2 s for injection; every `DoContract` passes `networkInfo: {chainId,
  rpcUrl}` (Adena approves on that chain through that endpoint, §4.3) and `{withNotification:
  false, isVisibleResult: false}`. Responses resolve, even on failure, as
  `{code, status, type, message, data}`. Output: `data.deliverTx ??
  data.deliver_tx` → `ResponseBase.Data`/`Events`; if absent, `tx` by
  `data.hash`. `On("changedAccount")` / `On("changedNetwork")` drop the
  session state and re-validate.
- **Burner** (`wallet/burner.ts`): `keySigner` (§4.1) with the vault key.
- **Mock**: e2e only, as an injected `window.adena` (§6.3), so the real Adena
  adapter is what the tests exercise.

### 3.7 Session manager

```ts
type SessionState =
  | { s: "none" }                                         // no key for this master+chain
  | { s: "granting" }
  | { s: "active"; signer: SessionSigner; info: SessionInfo }
  | { s: "stale"; why: "expired" | "revoked" | "wrong-scope" | "key-lost"; info: SessionInfo | null }
  | { s: "revoking" };
```

On connect (and every 60 s while playing, and after any session error) the
manager loads `session:<chainId>:<master>` from the vault and checks it on
chain with `auth/accounts/<master>/session/<session>`: not found → `revoked`;
`expires_at ≤ chainNow + 60` → `expired` (chain time from `status`, not the
local clock); `allow_paths` not exactly `["vm/exec:<worldPath>"]` →
`wrong-scope` (deleted). Allowance left = `spend_limit` −
(`spend_period > 0 && now ≥ spend_reset + spend_period` ? 0 : `spend_used`);
refills at `spend_reset + spend_period`.

**Grant defaults:** `allow_paths: ["vm/exec:<worldPath>"]` (one entry, exact
path), `spend_limit: "5000000ugnot"` (5 GNOT, gas and deposits together),
`spend_period: 86400` (refills daily), `expires_at: chainNow + 7 days`.
**Advanced** offers 1/5/20 GNOT a day and 1/7/30 days. On Onyx (the tour in
README.md) a command cost 0.009–0.022 GNOT in gas plus 0–0.08 GNOT of deposit,
and a quest step that grants an item 0.20–0.24 GNOT of deposit. **Renew** makes a
new key and sends `[m_revoke_session old…, m_create_session new]` in one
approval, revoking every live session of this world's exact allow path the
chain lists for the master (`auth/accounts/<master>/sessions` carries each
session's public key), not only this browser's: a key another browser holds
or this one lost cannot pile up into `too many sessions`. The new key is put
in the vault under `session:<chainId>:<master>~pending` **before** the wallet
sees the grant; it moves to the session slot once the grant lands, is
dropped when nothing was sent (declined, refused), and is kept when the
answer was lost (`unconfirmed`): the next restore adopts it if the chain has
its session, else drops it. **Revoke** and **Leave** revoke all of this
world's sessions in one approval; the session panel counts the ones this
browser holds no key for and offers *Revoke all (n)*.

### 3.8 Command pipeline

1. **Read the line.** Strip lone surrogates and C0/C1 controls; cap 200 bytes
   (grammar `MaxRaw`); empty → the world's hint locally. Ghost → the ghost
   interpreter (§1.3). Client commands: `play`, `map`, `clear`, `history`.
2. **Route.** `give …`, `drop …` and `put down …` → master wallet. `@whoami`,
   everything else → session (or burner). No session and not burner → the
   Play flow.
3. **Queue.** One command in flight, at most 3 waiting; a fourth is refused
   locally (*Slow down: the world is still answering*). The line is echoed at
   once (client lane) with a ticking `…` until the answer.
4. **Simulate.** Probe with `gasWanted = min(80M, allowanceLeft × 1000)`. A
   failure here is free: a world refusal (`warren: …`), a room panic, a
   deposit over the cap or an allowance problem is shown and **nothing is
   broadcast**.
5. **Preview.** `gasWanted = clamp(ceil(gasUsed × 1.2) + 500k, 2M, 100M)`,
   `fee = ceil(gasWanted × price.amount / price.gas)` (`auth/gasprice`,
   refreshed every 10 min and on `InsufficientFee`). Simulated deposit >
   300,000 ugnot (3 KB, above a normal reward) → inline confirm *This command
   stores 3.4 KB (0.34 GNOT deposit). Continue? y/N*. Otherwise no prompt.
6. **Sign and broadcast** (§4.4, §4.6).
7. **Show.** Drop the leading "heard" lines already shown from the live log
   (§3.9), classify the rest (§5.6), append a compact receipt (*4.1 s · gas
   0.014 GNOT · stored 88 B (0.0088 GNOT)*). A trusted world `Enter` event →
   the route follows the player (`history.replace`). `Solved` → celebration.
8. **Refresh.** Invalidate `room(current)`, `player(master)` and, after a
   move, the new room, immediately.

```ts
export interface CommandResult {
  readonly command: string;
  readonly lines: readonly string[];        // world output, untrusted
  readonly outcome: TxOutcome | null;       // null when refused at simulation
  readonly refusal: WarrenTxError | null;
}
```

### 3.9 Live updates: poll, don't subscribe

**Decision:** poll `RoomJSON` through TanStack Query. It is the only source
that carries everything the view needs (presence, log, scene state, floor), it
works on gnodev without an indexer, and at block cadence it is as fresh as an
indexer that trails the chain. The indexer's `getTransactions` subscription
would only say "something happened" and adds a third-party dependency with
known bugs (invalid JSON on non-UTF-8 data, tx-indexer #237).

| What | Interval |
|---|---|
| Current room, tab visible, input within 2 min | 4 s (≈ one Onyx block) |
| Current room, visible, idle | 12 s |
| Tab hidden / offline | paused; refetch on `visibilitychange` / `online` |
| `PlayerJSON(master)` | after each command; 30 s otherwise |
| `WorldJSON` (top-bar counts, height) | 30 s |
| `MapSVG`, `RoomsJSON` | 60 s while `/map` is open |

The response `height` is kept; an unchanged JSON string skips rendering. New
log entries (by index past the last seen, same `h`/`name`/`text`/`by`)
become live lines: say → `<name>[ [AI]] says: <text>`, emote → `<name>[
[AI]] <text>` with a full stop added unless it ends `.!?`, solved →
`<name> solved this room.` (matched against the command output's `<name>
solved <room title>.` when dropping lines already shown), and (wave 4) echo
→ the room's narration, matched as `» <text>`. A line is skipped when its
speaker, or for an echo the player in `by`, is the viewer: the world never
repeats a player's own words or narration back to them. These are exactly
the world's "hearing" lines (design-core §9.7, Do), so step 7 drops a `Do`
output's leading lines that equal one already shown. Indexer push MAY come later behind
`VITE_INDEXER_WS` as a refetch nudge only.

### 3.10 Routing (wouter, path routes, SPA fallback)

| Route | View |
|---|---|
| `/` | the front page, one of the brand's pages (`/`, `/how-it-works`, `/builders`, `/agents`, `/brand`; `src/marketing/routes.ts`), drawn outside the game's shell in a chunk of its own; its **Walk in as a ghost** leads into the spawn room |
| `/play` | → `/room/<slug of WorldJSON.spawn>`; a joined player → their room (this was `/` before the front page) |
| `/room/:slug` | the main view; a joined player looking at another room sees *You're peeking as a ghost. You are in <room>. [Return]* |
| `/player/:name` | profile: resident badge (*declared, not verified*), location, inventory with issuers, solves, trail chips (joined by `→`, and by `, then` before a room reached by a lift, `Player.lifts`: the world's journey wording), gnoweb journey link |
| `/map` | world map (§5.8) and the room directory |
| `/build`, `/build/*` | builder page and the Workshop (a lazily loaded chunk; `/build/*` reserved for more) |
| other | a "nothing here" room |

Route params are validated (`SLUG`, `NAME`) before any read.

### 3.11 State

- **TanStack Query** for chain reads, keys `[net, "room", slug]`,
  `[net, "player", who]`, `[net, "world"]`, `[net, "rooms", page]`,
  `[net, "map"]`, `[net, "journal"]`.
- **zustand** stores: `wallet` (adapter, master, status), `session`
  (SessionState, §3.7), `terminal` (ring of 500 lines, history of 100 kept
  in `sessionStorage`, queue), `settings` (`localStorage`: typewriter, text
  size, pixel/plain terminal font, receipts, reduced motion override).
- No secrets in any store. Keys live only in the vault and in the signer's
  closure.

### 3.12 Hostile text and security rules

- Room and player text renders only as React text children. **No**
  `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`,
  `document.write`, `eval` or `new Function`: ESLint `react/no-danger` and
  `no-restricted-properties`/`no-restricted-syntax` errors, plus a CI grep.
- `text/sanitize.ts` mirrors the world's text rules (`escape` in render.gno,
  `clean` in world.gno): U+2028/U+2029 → space; drop
  C0/C1 controls, U+061C, U+200B–U+200F, U+202A–U+202E, U+2060–U+2069, U+FEFF;
  clip names 16, titles 48, lines 280, notes 140. Names render in `<bdi>`.
- Links are built from validated parts only (`SLUG`, `NAME`, `PATH`, `ADDR`):
  `$source` = `${gnowebUrl}/${path.slice("gno.land/".length)}$source`. Chain
  text is **never** linkified; the `@source` reply is recognised by its exact
  template and its link comes from the current room's validated path.
- SVGs (scene, map) are `<img src={"data:image/svg+xml;charset=utf-8," +
  encodeURIComponent(svg)}>`: no script runs in an image, and the generators
  already escape. Never inline SVG markup.
- Clickable tokens (exits, items, people) come from `RoomJSON`, not from
  parsing output text.
- CSP (host header, `<meta>` fallback): `default-src 'self'; script-src
  'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src
  'self' <rpcUrl> <indexerUrl>; base-uri 'none'; form-action 'none';
  object-src 'none'; frame-src 'none'; worker-src 'none'; manifest-src 'self';
  media-src 'none'; require-trusted-types-for 'script'; trusted-types 'none';
  frame-ancestors 'none'` (the last only as a header). Trusted Types with no
  policy closes every DOM XSS sink outright: the app writes no HTML from
  strings. The production build emits `dist/_headers` (Netlify / Cloudflare
  Pages format) with that CSP plus `X-Frame-Options: DENY`,
  `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
  `Cross-Origin-Opener-Policy: same-origin` and a `Permissions-Policy` that
  turns off camera, microphone, geolocation, payment and device APIs; `vite
  preview` sends the same headers. React style props are set through the
  CSSOM and are not blocked. Whether Adena's injection survives this CSP
  (now with Trusted Types) is part of the manual spike (§7, R1): an extension
  that writes HTML into the page's main world would be refused.
- **Frames.** Inside another page's frame (`window.top !== window.self`, or a
  cross-origin parent) the app is look-only: the Play chooser says *Warren
  does not play inside another page* and links to a new tab, and the engine
  refuses to start (a frame can steer clicks, and a click can sign). This
  covers hosts that do not send the headers.
- **Secrets at the prompt.** A line with a run of 12 or more BIP-39 English
  words, or 64 hex digits (a raw private key), is never echoed, kept in
  history or sent (`terminal/secrets.ts`): everything typed is public on
  chain forever, and rooms may ask for "your words".

## 4. `packages/session-signer`

### 4.1 API

Two entries. `@warren/session-signer/core` is dependency-free (types,
result/event parsing, gas arithmetic, `WarrenTxError` and the mappers) and may
sit in the first-paint bundle; the package root adds keys, signing, RPC,
Adena and the vault and is loaded with `import()` when a visitor starts to
play. `src/` type-checks with `types: []`: no Node API is reachable from it.

```ts
// packages/session-signer/src/types.ts (all fields readonly)
export type AdenaKey = { type_url: "/tm.PubKeySecp256k1"; value: string }; // base64 of PubKeySecp256k1{key: 33 bytes}
export type AdenaMessage =
  | { type: "/vm.m_call"; value: { caller: string; send: string; max_deposit: string;
      pkg_path: string; func: string; args: string[] } }
  | { type: "/auth.m_create_session"; value: { creator: string; session_key: AdenaKey;
      expires_at: string; allow_paths: string[]; spend_limit: string; spend_period: string } }
  | { type: "/auth.m_revoke_session"; value: { creator: string; session_key: AdenaKey } };
export interface GasPrice { gas: bigint; amount: bigint }               // 1000 gas -> 1 ugnot
export type ChainEvent =
  | { kind: "world"; type: string; attrs: Readonly<Record<string, string>>; pkgPath: string }
  | { kind: "deposit"; bytes: number; ugnot: bigint; pkgPath: string }
  | { kind: "refund"; bytes: number; ugnot: bigint; pkgPath: string; withheld: boolean };
export interface Simulation { gasUsed: bigint; events: ChainEvent[]; depositUgnot: bigint }
export interface TxOutcome { hash: string; height: number; returns: string[]; events: ChainEvent[];
  gasUsed: bigint | null; gasWanted: bigint | null; feeUgnot: bigint | null; depositUgnot: bigint }
export interface SessionInfo { address: string; master: string; accountNumber: string; sequence: string;
  expiresAt: number; spendLimit: bigint; spendPeriod: number; spendUsed: bigint; spendReset: number;
  allowPaths: string[] }

// rpc.ts: JSON-RPC over fetch. Reads retry on network errors (1, 2, 4 s); broadcasts never do.
export interface Rpc {
  abciQuery(path: string, data?: Uint8Array): Promise<{ data: Uint8Array; height: number }>;
  status(): Promise<{ chainId: string; height: number; time: number }>;   // time = latest block, unix s
  simulate(txBytes: Uint8Array): Promise<Simulation>;                   // refusals throw WarrenTxError
  broadcastCommit(txBytes: Uint8Array): Promise<TxOutcome>;             // failed in a block: error.hash/height set
  txByHash(hash: string): Promise<TxOutcome | null>;                    // base64 or hex
  gasPrice(): Promise<GasPrice>;                                        // never below 1 ugnot / 1000 gas
  account(address: string): Promise<{ address: string; accountNumber: string; sequence: string;
    ugnot: bigint; pubKeyB64: string | null } | null>;
  session(master: string, session: string): Promise<SessionInfo | null>;
  sessions(master: string): Promise<SessionInfo[]>;
}
export function createRpc(url: string, opts?: { timeoutMs?: number; commitTimeoutMs?: number;
  retryDelaysMs?: number[]; fetch?: typeof fetch }): Rpc;

// keys.ts
export interface KeyPair { priv: Uint8Array; pub: Uint8Array; address: string }
export function newSessionKey(): KeyPair;
export function newMnemonic(): string;                                   // 24 words
export function keyFromMnemonic(words: string, index?: number): Promise<KeyPair>; // m/44'/118'/0'/0/index
export function keyFromPrivate(priv: Uint8Array): KeyPair;
export function addressFromPubKey(pub: Uint8Array): string;
export function isAddress(s: string): boolean;
export function pubKeyFromBase64(b64: string): Uint8Array;               // raw 33 bytes or 0a21+33

// messages.ts and gas.ts
export interface GrantParams { master: string; sessionPub: Uint8Array; worldPath: string;
  spendLimitUgnot: bigint; spendPeriodSec: number; expiresAt: number }
export function grantMessage(p: GrantParams): AdenaMessage;              // validates; RangeError on bad input
export function revokeMessage(master: string, sessionPub: Uint8Array): AdenaMessage;
export function callMessage(master: string, worldPath: string, func: string, args: string[], send?: string): AdenaMessage;
export function encodeMessage(m: AdenaMessage): { type_url: string; value: Uint8Array }; // = adena-module encodeMessageValue
export function aminoMessage(m: AdenaMessage): Record<string, unknown>;  // = gno-js-client decodeTxMessages

// sign.ts
export interface MasterSigner { readonly address: string;
  send(msgs: AdenaMessage[], memo: string): Promise<TxOutcome>;          // one tx, one approval
  simulate(msgs: AdenaMessage[]): Promise<Simulation> }
export interface SessionSigner {
  readonly address: string; readonly master: string; readonly chainId: string;
  info(refresh?: boolean): Promise<SessionInfo>;
  simulate(func: string, args: string[]): Promise<Simulation>;
  send(func: string, args: string[], sim: Simulation): Promise<TxOutcome>;
}
export interface SignerOptions { memo?: string; priceTtlMs?: number; pollMs?: number; waitMs?: number }
export function sessionSigner(rpc: Rpc, chainId: string, master: string, worldPath: string,
  key: { priv: Uint8Array; pub: Uint8Array }, opts?: SignerOptions): SessionSigner;
export function keySigner(rpc: Rpc, chainId: string, key: { priv: Uint8Array; pub: Uint8Array },
  opts?: SignerOptions): MasterSigner;                                   // burner; the "local master" in tests
export function simulateUnsigned(rpc: Rpc, msgs: AdenaMessage[], pubKeyB64: string,
  opts?: { gasWanted?: bigint }): Promise<Simulation>;                   // Join preview for Adena
export function signTx(tx: { msgs: AdenaMessage[]; gasWanted: bigint; feeUgnot: bigint; memo: string },
  key: { priv: Uint8Array; pub: Uint8Array }, acct: { chainId: string; accountNumber: string; sequence: string },
  sessionAddr?: string): Uint8Array;
export function broadcast(rpc: Rpc, txBytes: Uint8Array, opts?: { pollMs?: number; waitMs?: number }): Promise<TxOutcome>;

// adena.ts: a MasterSigner over window.adena (structural type, so a mock fits)
export function adenaSigner(adena: { DoContract(params, options?): Promise<AdenaResponse> }, o: {
  rpc: Rpc; chainId: string; rpcUrl: string; address: string; pubKeyB64?: string | null;
  notify?: boolean; pollMs?: number; waitMs?: number }): MasterSigner;

export { openVault, type Vault } from "./vault";
export { WarrenTxError, mapChainError, mapAdenaFailure, cleanChainText, type TxErrorCode } from "./errors";
export { parseGnoResults, parseEvents, decodeDepositEvent, feeFor } from "./result";
```

Nothing in the package touches the DOM except `vault.ts` (IndexedDB and
WebCrypto, injectable for tests); `rpc.ts` needs only `fetch`. In a browser
build, alias `crypto` to `@warren/session-signer/shims/crypto` and define
`global` as `globalThis`: tm2-js-client imports Node's `crypto` at load time
for one function this package never calls (checked in headless Chromium under
the §3.12 CSP, no `Buffer` defined).

### 4.2 Keys and the vault

- Session key: `secp256k1.utils.randomSecretKey()` (`@noble/curves`),
  compressed 33-byte public key, address by tm2's rule (bech32 `g` of
  RIPEMD160(SHA256(pub))). A new key for every grant; never reused.
- IndexedDB database `warren-keys` v1, stores `wrap` and `keys`. `wrap` holds
  one AES-GCM-256 `CryptoKey` made with `extractable: false`
  (`crypto.subtle.generateKey`), stored by structured clone. Each `keys` record:

```ts
interface VaultRecord {
  id: `session:${string}:${string}` | `burner:${string}`;   // session:<chainId>:<master>
  address: string; pubB64: string;
  iv: Uint8Array;            // 12 random bytes per write
  ct: ArrayBuffer;           // AES-GCM(secret), additionalData = UTF-8(id)
  createdAt: number;
  grant?: { expiresAt: number; spendLimit: string; spendPeriod: number; allowPaths: string[] };
}
```

  The secret is the 32-byte private key (session) or the mnemonic (burner).
  Decrypted secrets live only inside the signer's closure.
- **What this protects, honestly: little at rest.** The raw key never sits in
  storage as clear data, and page code cannot read the wrapping key's bytes.
  But the browser keeps those bytes in the same profile directory as the
  ciphertext, so a copy of the profile (a backup, a stolen or synced disk,
  malware, another OS user) can decrypt every record. It does **not** protect
  against code running in this origin either (an XSS, a malicious script
  dependency, an extension injected into the page), which can ask the browser
  to unwrap and sign. What it buys: keys stay out of storage dumps and logs,
  and each record is bound to its id. A burner is never overwritten
  (`saveBurner` refuses when one exists). The real protection is on chain:
  the session can only call the Warren world, spend at most its allowance, and
  expires; the world refuses `give` and `drop` from it; the master can revoke it.
  A burner is as safe as this browser tab, and the UI says so.

### 4.3 The Adena grant (verified)

Payload sent to `window.adena.DoContract`:

```ts
{ messages: [
    // only when joining in the same approval:
    { type: "/vm.m_call", value: { caller, send: "", max_deposit: "500000ugnot",
      pkg_path: worldPath, func: "Join", args: [name] } },
    { type: "/auth.m_create_session", value: {
        creator: master,
        session_key: { type_url: "/tm.PubKeySecp256k1",
                       value: base64(PubKeySecp256k1.encode({ key: pub33 }).finish()) },
        expires_at: String(chainNow + 7 * 86400),   // unix seconds; 0 would mean never (we never send 0)
        allow_paths: [`vm/exec:${worldPath}`],
        spend_limit: "5000000ugnot",
        spend_period: "86400" } } ],
  memo: "warren: join and grant a play session",
  networkInfo: { chainId, rpcUrl } }
// options: { withNotification: false, isVisibleResult: false }
```

- Adena's encoder (`adena-module/src/utils/messages.ts`, `encodeMessageValue`)
  builds `MsgCreateSession.create({creator, session_key:
  normalizeAnyField(session_key), expires_at, allow_paths, spend_limit,
  spend_period})`; `normalizeAnyField` accepts a `Uint8Array`, a number array,
  an index object or a **base64 string**, so base64 survives every hop of
  Adena's message passing. Its validator requires `creator`, `session_key.
  type_url` and `.value`, and an array of non-empty `allow_paths`. The bytes
  equal gno-js-client's `secp256k1PubKeyToAny(pub)`, and that exact message
  was accepted by gnodev (§0). Adena's approval screen shows `ExpiresAt`,
  `AllowPaths`, `SpendLimit`, `SpendPeriod` raw, so our Grant dialog prints
  the same raw numbers next to their meaning (*SpendPeriod 86400 = refills
  every day*).
- For `/vm.m_call` Adena passes `max_deposit` through and shows it, editable,
  in the approval screen.
- Adena refuses session messages while a session account is selected in it
  (*Session account management must be signed by the master account*). Our
  dialog says beforehand: *In Adena, select your main account, not a session
  account.*
- Remaining spike (manual, Chrome + Adena on Onyx, before the UI is built):
  the pop-up appears for the two-message `DoContract`, approves, and the
  session it makes signs a `Do` from the page.
- What `DoContract` answers (adena-wallet v1.23.0 source, not yet the live
  extension): it resolves, never throws. A dApp's request is broadcast with
  `broadcast_tx_sync` (commit only for the agent host), so
  `TRANSACTION_SUCCESS` means *passed CheckTx*, not *executed*: `adenaSigner`
  takes `data.hash` (base64 per Adena's docs; uppercase hex is accepted too)
  and looks the tx up with `tx` every 1 s for up to 60 s, reporting what the
  block says (a `world-refusal` in the block is still an error). A refusal
  before the block is `TRANSACTION_FAILED` 4001 with `data: {hash, error, log}`
  where `error` is a **string** (`String(TM2Error)`, e.g. `Error: session
  expired error`); `mapAdenaFailure` turns tm2-js-client's error names back
  into `@type`s.
- As built, after reading adena-wallet v1.24.0 (2026-12-11; the source, not
  the running extension): its `data.hash` is lower-case hex with no height,
  and a CheckTx refusal reads `Error: broadcast_tx_sync failed: /std.<Type>`,
  which `mapAdenaFailure` reads as well. Adena does not simulate a
  transaction of session messages only (a standalone revoke, a renew, the
  second approval of a two-approval Join, Disconnect with the revoke): it
  signs the request's `gasWanted` and `gasFee` as given, or 2,000,000,000
  gas for 100,000 ugnot without them, which the chain refuses. So
  `adenaSigner` adds `gasWanted` and `gasFee` (numbers, ugnot) to exactly
  those requests: gas from an unsigned simulation (× 1.2 + 500k, at least
  2M), or 2,000,000 a message without a public key or when the simulation
  fails; the fee at the chain's price. A simulation that is the chain
  refusing the transaction itself (a session that is not there, too many
  sessions, no funds) is shown instead, and Adena is not asked. A request
  with a call or a deploy goes without them, and Adena
  sizes it. A request's `networkInfo` makes Adena approve on that chain
  through that endpoint, so the page no longer prints a notice when Adena's
  own endpoint for the chain differs from Warren's (it does for every Adena
  user on Onyx and mainnet). Adena signs package files in the order given;
  `addPackageMessage` sorts them by name, as the chain requires. The manual
  test with the extension is [adena-test.md](adena-test.md).

### 4.4 Signing with `session_addr`

The package signs with its own few lines instead of tm2-js-client's
`Wallet.signTransaction`, because that path (and gno-js-client's
`decodeTxMessages` and the provider) calls Node's `Buffer` without a guard and
asks the node for its status on every signature. The bytes are the same: sign
bytes = tm2-js-client's `encodeCharacterSet(sortedJsonStringify({chain_id,
account_number, sequence, fee: {amount: [{denom, amount}], gas}, msgs, memo}))`
with `msgs` from `aminoMessage` (equal to `decodeTxMessages`), signed with
`@noble/curves` secp256k1 over SHA-256, low-S, 64-byte compact; a unit test
checks byte equality with `Wallet.signTransaction`.

- `accountNumber`/`sequence` are the **session account's** (from
  `auth/accounts/<master>/session/<session>`), `caller` is the master.
- `signatures[0].session_addr = sessionAddress` (it is not part of the sign
  bytes).
- The sequence is tracked locally (+1 after each tx that reached a block,
  failed or not) and refetched after a stale-sequence refusal, then the
  command is re-signed and sent once more. A stale sequence changes the sign
  bytes, so tm2 reports it as `/std.UnauthorizedError` *signature verification
  failed; verify correct account, sequence, and chain-id*, not as
  `InvalidSequenceError` (gnodev v1.8.1).
- Calls are serialised per signer, so two quick commands never race for a
  sequence.
- A lone UTF-16 surrogate anywhere in the sign document is refused
  (`RangeError`) as tm2-js-client does: Go would decode it to U+FFFD and
  verify different bytes. Step 1 of §3.8 strips them first.

### 4.5 Gas and fees

`simulate` first (with the probe of §3.8), then `gasWanted = clamp(ceil(used ×
1.2) + 500k, 2M, 100M)`; fee in `ugnot` from `auth/gasprice`. **Simulations
are unsigned** (an empty signature, which `.app/simulate` accepts while still
applying the session's allow path and spend limit): bytes handed to a node
for a free dry run can never be broadcast by it. The one exception is new
code: since gnolang/gno#6088 `.app/simulate` runs a `/vm.m_addpkg` only when
it is signed, so the burner signs its Workshop deploy's simulation with the
same sequence and no coins; a node that broadcast it would deploy the very
package the builder is about to deploy, at the cap the builder set. **Price and fee ceilings:** a
gas price more than 10× the chain floor (1 ugnot per 1000 gas) is refused as
`price-spike` before anything is signed; a session command's fee may not
exceed 0.25 GNOT and a master-signed one's 1 GNOT (`maxFeeUgnot` overrides);
an over-ceiling probe or fee is refused locally, so a lying node cannot drain
an allowance through fees. On
`OutOfGasError` at delivery: re-simulate and retry **once** with ×1.5. On
`InsufficientFeeError`: refetch the price, retry once. Before signing, if the
session's allowance left < fee + simulated deposit, refuse locally
(`spend-limit`). Never size gas from filetest goldens.

The probe of a session simulation is what the allowance left can buy, at
most 80M gas; the probe's own fee counts against the allowance inside the
simulation, so a `spend-limit` there is retried once with a 20M probe when
the allowance buys more than that. If an allowance-capped probe runs out of
gas, the answer is `spend-limit` (*What's left of today's allowance can't pay
for this command*), not `out-of-gas`. The same rule for a master's probe,
capped by its balance, gives `insufficient-funds`.

### 4.6 Broadcast

`broadcast_tx_commit` (waits for the block: ~1 s on gnodev, ≤ ~4 s on Onyx;
client timeout 30 s). On an RPC timeout, a network error, or a node answer of
*timed out* / *already in cache*, the tx may still land: poll `tx` with the
locally computed hash (`base64(sha256(txBytes))`) every 2 s for 30 s, and
only then report `unconfirmed` (*Sent, but not confirmed yet. It may still
land: check before trying again.*, with `sentHash`): it is never reported as
"not run". A command is never re-sent blindly (it would run twice). Adena's
path polls the hash it returns (§4.3); Adena's own `NETWORK_TIMEOUT` maps to
`unconfirmed` too. The terminal marks the echo *sent · unconfirmed* and keeps
looking the hash up (`PlayPort.lookup`) every 4 s for two minutes: *That
command landed after all* with its output, *did land, and failed there*, or
*not seen in two minutes… check your account before trying again*.

### 4.7 Errors in plain English

`mapChainError(type, log)` matches the `@type` of `ResponseBase.Error` first,
then the log. Logs below were captured on gnodev.

| Code | Detect | Message (and action) |
|---|---|---|
| `world-refusal` | `panicOf(log)`: the VM's `VM panic: M` / `Stacktrace:` / `panic: M`, exactly once, whose first `gno.land/r/…` frame (skipping `gno.land/p/…`) is the world's own package, and `M` starts `warren: ` | the world's text in its own voice, shown in the **world's lane** (it is still text, and the trace is what makes it the world's). `join first` → **Join** only when `PlayerJSON(master)` is null; `a session key cannot do this; sign with your main key` → **Sign with Adena**; `room <slug>: <p>` → *The room <slug> broke the world's rules (<p>), so nothing happened.* |
| `room-panic` | any other panic, including a room's that borrows the world's or the chain's words, or forges a stack trace inside its message | Warren's line *This room's code failed, so nothing happened. It cost you nothing. It said:* in the client lane, then the room's words (`worldText`, cleaned, ≤ 280 bytes) in the **world's lane**; no action. (True because the pipeline simulates first; if the panic only happens in the block, `error.hash` is set and the fee was charged.) Captured logs: `test/fixtures/panic-logs.json`, from `web/e2e/realms/liar`. |
| `deposit-cap` | no panic, and log `storage deposit processing encountered … not enough deposit to cover the storage usage: requires (\d+)ugnot for (\d+) bytes` | *That command wanted to store <n> bytes (<x> GNOT deposit), over the 0.5 GNOT cap Warren sets to protect you. Nothing happened.* |
| `out-of-gas` | `/std.OutOfGasError` | retried once (§4.5); then *The world ran out of gas answering that. Try again.* |
| `session-expired` | `/std.SessionExpiredError`; also `/std.UnauthorizedError` with `session already expired` (a grant whose `expires_at` is not after the block time); also refused locally when chain time ≥ `expiresAt` | *Your play session expired.* **Renew** (one approval) |
| `session-missing` | `/std.SessionNotFoundError`, or `/std.UnauthorizedError` with `unknown session` (what gnodev v1.8.1 says after a revoke) | *This session was revoked or doesn't exist on this network.* **Renew** |
| `spend-limit` | `/std.SessionNotAllowedError` with `spend limit` (`exceeded` / `would be exceeded`; `limit=<n>ugnot` fills `error.ugnot`); `/abci.StringError` with no panic and `storage deposit processing encountered … unable to lock deposit … session not allowed` (a storage deposit over the allowance, in the block); refused locally before signing (§4.5) | *Today's allowance is used up (<limit> GNOT).* / *Today's allowance can't cover what this command would store.* **Raise it** (one approval), offered only when the session as last read really cannot pay for one more command. The refill time (*It refills at <time>*) is the UI's to add, from `info()`: `spendReset + spendPeriod`. |
| `not-allowed` | `/std.SessionNotAllowedError` with `not permitted by session AllowPaths` | *Your session only works for the Warren world.* **Sign with Adena** |
| `too-many-sessions` | `/std.SessionLimitError` | offer to revoke this world's old sessions (§3.7) |
| `sequence` | `/std.UnauthorizedError` with `signature verification failed` (how tm2 reports a stale sequence), `/std.InvalidSequenceError` | refetch and retry once silently; then *Out of step with the chain. Reload to resync.* |
| `insufficient-funds` | `/std.InsufficientFundsError`, `/std.InsufficientCoinsError`; `/std.UnknownAddressError` (`account … does not exist`: never funded) | *Your account is out of GNOT.* / *Your account has no GNOT yet.* faucet link on testnets |
| `insufficient-fee` | `/std.InsufficientFeeError` | reprice, retry once |
| `rejected` / `wallet-locked` / `wallet-busy` / `not-connected` / `unsupported` | Adena `TRANSACTION_REJECTED` (4000) / `WALLET_LOCKED` (2000) / `UNRESOLVED_TRANSACTION_EXISTS` (1001) / `NOT_CONNECTED` (1000), `ACCOUNT_MISMATCH`, `NO_ACCOUNT`, or `DoContract` throwing / `UNSUPPORTED_TYPE` (4005), `INVALID_FORMAT`. `TRANSACTION_FAILED` (4001) maps `data.error` + `data.log` like a chain error | *You declined in Adena.* / *Unlock Adena and try again.* / *Adena has another request open.* / reconnect / *Adena can't make sessions here; falling back to one approval per command.* |
| `network` / `timeout` | fetch failure before anything was sent | *Can't reach <network>. Retrying…* |
| `unconfirmed` | sent, and no answer or lookup failed (§4.6); Adena `NETWORK_TIMEOUT` | *Sent, but not confirmed yet. It may still land: check before trying again.* (`sentHash`; the terminal follows it) |
| `price-spike` | `auth/gasprice` more than 10× the floor (§4.5) | *The network's gas price is far above normal…* nothing signed |
| `unknown` | anything else | *Something went wrong.* plus a "details" disclosure with type and the first 300 log chars |

Every chain row is a unit test over raw JSON-RPC responses recorded on
gnodev v1.8.1 (`packages/session-signer/test/fixtures/gnodev-rpc.json`); the
session rows (master-only verb, allow path, spend limit, expiry, revoke, too
many sessions, stale sequence, out of gas, no account) also run against a
live gnodev (`npm run test:integration -w @warren/session-signer`). Texts as
the chain wrote them:
`VM panic: warren: a session key cannot do this; sign with your main key`;
`msg vm/exec (path gno.land/r/…) not permitted by session AllowPaths
[vm/exec:gno.land/r/nym-warren001/world/v1]`; `not enough deposit to cover
the storage usage: requires 9300ugnot for 93 bytes`; `gas used (…) exceeds
tx's gas wanted (1000000)` (`OutOfGasError`); `session spend limit would be
exceeded: attempted=…, used=…, limit=5000000ugnot`; `unable to lock deposit
…: session not allowed error` (`StringError`); `unknown session`
(`UnauthorizedError`, after a revoke); `session already expired:
expires_at=…, block_time=…`; `too many sessions: count=16, max=16`;
`signature verification failed; verify correct account, sequence, and
chain-id`; `account … does not exist`. Chain text shown to a person passes
`cleanChainText` (controls, bidi overrides and invisible characters dropped).

### 4.8 Revoke and logout

**Disconnect** (session panel) offers *Also revoke the play session (one
approval)*: one `DoContract` revoking every live session of this world
(§3.7), then delete the vault record. Without the revoke, or if it is
declined or fails, the record **stays** in the vault (a key is never dropped
while its session may be live: connecting again resumes or revokes it), and
the UI says the session lapses on <date> by itself. Switching to wallet mode
says the session is still live and keeps **Revoke** in the panel. Account or
network change in Adena: keep the record (it is keyed by chain and master), drop
the in-memory signer.

### 4.9 Fallback when Adena cannot grant

If `m_create_session` is refused as unsupported, Adena is too old, or the
visitor chooses **Approve every command**, the client runs in **wallet mode**:
each `Do` is `DoContract([m_call Do])` (one pop-up each, `max_deposit` set,
same result parsing). The session chip reads *Wallet mode: every command asks
Adena*, with **Try a session** to retry the grant.

## 5. Screens and visual direction

### 5.1 Principles

The scene is the hero; the page is a lantern-lit burrow around it, built from
the same 16 colours as the sprites. Chrome is carved dark wood and stone with
pixel-stepped corners, never rounded cards, gradients or drop shadows. Every
size is a multiple of 2 px. The text you type is gold; the world answers in
parchment.

### 5.2 Palette (`tools/tiles/palette.txt`) and roles

| Token | Hex | Role | Contrast on ink |
|---|---|---|---|
| `--ink` | `#14101a` | page background, terminal | — |
| `--shadow` | `#2b2233` | panels, top bar | 1.2 |
| `--dstone` / `--stone` | `#4a3b45` / `#6e5e5c` | borders, dividers, disabled (non-text) | 1.8 / 3.1 |
| `--lstone` | `#9a8a7c` | secondary text, labels, receipts | 5.6 |
| `--parch` | `#d9c9a8` | body text, world output | 11.5 |
| `--white` | `#fff4d6` | room titles, emphasis | 17.1 |
| `--dwood` / `--wood` / `--brass` | `#5a3a26` / `#8b5a33` / `#c08a4a` | frames and bevels; brass for emotes | 1.8 / 3.2 / 6.2 |
| `--gold` | `#f2b84b` | prompt, cursor, typed text, focus ring, primary button (ink on gold 10.5) | 10.5 |
| `--ember` | `#e0603a` | errors and refusals (on ink only; 4.3 on shadow fails AA) | 5.3 |
| `--moss` | `#5f9a4e` | speech names, session OK | 5.6 |
| `--crystal` | `#7fb8d8` | clickable tokens, links, `[AI]` badge | 8.7 |
| `--night` / `--dmoss` | `#2c4a7a` / `#2f5a3a` | decorative only | — |

All text pairs meet WCAG AA (≥ 4.5:1); `stone` is for borders only.

### 5.3 Type

Departure Mono (SIL OFL 1.1, `rektdeckard/departure-mono`, self-hosted woff2
with its licence) for titles, labels, buttons, the prompt and, by default, the
terminal, at multiples of its 11 px grid: 22 px terminal and titles on wide
screens, 16.5 px (×1.5) below 1024 px, 11 px uppercase micro-labels. Setting
**Plain text** switches the terminal to `ui-monospace, Menlo, Consolas,
monospace` at 16 px for readers who find pixel type hard.

### 5.4 Layout

```
Desktop ≥ 1024 px                                        Mobile 390 px
┌──────────────────────────────────────────────────────┐ ┌──────────────────────┐
│ WARREN  ·Onyx testnet· 7 rooms 12 here  Build  [Play]│ │WARREN ·Onyx· [Play]  │
├────────────────────────────────────┬─────────────────┤ ├──────────────────────┤
│ ╔══ scene, integer-scaled ═══════╗ │ HERE (3)        │ │ scene (k·dpr ∈ ℕ)    │
│ ║                                ║ │  ada (you)      │ │                      │
│ ║                                ║ │  bob [AI]       │ ├──────────────────────┤
│ ╚════════════════════════════════╝ │ BAG (2)         │ │ [n] [e] [down] exits │
│ == The Commons ==                  │  silver feather │ │ terminal output      │
│ A sunlit hall… Exits: south, east  │ ROOM            │ │ …                    │
│ bob [AI] says: welcome             │  owner g1h3…82s │ ├──────────────────────┤
│ › pull lever▌                      │  solved 12×     │ │ › ▌            [⏎]   │
└────────────────────────────────────┴─────────────────┘ │ Here · Bag · Room · Map│
                                                         └──────────────────────┘
```

Desktop: a two-column grid (`1fr 320px`); the terminal fills the height left
under the scene (min 240 px). 768–1023 px: the side panel moves under the
terminal. Mobile: the exits row gives thumb-sized buttons; the input is pinned
above the virtual keyboard (`visualViewport` resize); the side panel becomes a
bottom tab bar (Here, Bag, Room, Map) opening a sheet.

### 5.5 The scene

- `<img>` of the locally rendered SVG (§3.4), `alt` from `scene/alt.ts`:
  *Pixel-art scene of The Commons: 3 people here (ada, bob, cy); exits north,
  east, down.* (unlisted: no scene, *An unlisted room*).
- Crisp scaling: `k = floor(avail × dpr / 192) / dpr`, width `192k`, height
  `128k`, so every art pixel is a whole number of device pixels (390 px at
  dpr 3 → 320 px; a 900 px column at dpr 2 → 864 px). `image-rendering:
  pixelated` is set too (it matters if a browser rasterises).
- Frame: 4 px carved-wood border (dwood/wood/brass bevel), stepped corners
  via `clip-path`, a slow lantern vignette over the edges (opacity 0.85↔1,
  6 s).
- Exits are also an accessible list of buttons under or beside the scene (the
  image itself has no hit areas).
- Room change: a 4-frame `steps(4)` dither dissolve (240 ms) between scenes.
- Reduced motion: `scene/still.ts` removes `<animate…>`, `<animateTransform…>`
  and `<animateMotion…>` elements from the trusted SVG string before encoding;
  no vignette, no dissolve.

### 5.6 The terminal

- Output is `<ol role="log" aria-live="polite">`; input is a native `<input
  aria-label="Command">` after a gold `›` and a block cursor (blink 1 s
  `steps(2)`; static when reduced motion). Prompt text: `ghost@<slug> ›` or
  `<name>@<slug> ›`.
- **Two lanes.** World output (untrusted) sits in the main column; client
  lines (echo, receipts, system, errors, hints) carry a gutter glyph drawn by
  CSS (a pixel lantern, `!`, `✓`) with an `aria-label`. Chain text can never
  produce a gutter glyph, so a room cannot fake a client line: a failure's
  client line is always Warren's own words (`terminal/errors.ts`), and any
  text a room could control (a panic's message, even one dressed as the
  world's) follows it in the world's lane. What a failure offers to click
  (Join, Raise) comes from chain state, never from its words. `You say: …`
  is styled as the player's own speech only right after they said exactly
  that.

```ts
type Lane = "world" | "client";
type WorldKind = "title" | "prose" | "exits" | "items" | "people" | "say" | "emote" | "solved"
  | "move" | "room" | "refusal" | "narration";               // world lane
type ClientKind = "echo" | "receipt" | "system" | "error" | "hint" | "warn"; // client lane
type LineKind = WorldKind | ClientKind;
interface Line { id: number; lane: Lane; kind: LineKind; text: string; tokens?: Token[] }
type Token = { text: string; act?: { go: string } | { examine: string } | { take: string } | { player: string } };
```

- `command/classify.ts` (pure, unit-tested) gives world lines a *style*, never
  authority: `== T ==` is a title only when `T` is the current or next room's
  title (else `room`); `Exits: …`, `You see: …`, `Here: …` → tokens from
  `RoomJSON` (exits, floor items, presence); `X says: …` is speech only when
  the live log holds that entry, else `room`; refusals of the built-ins
  (`You can't go that way.`, `"x" is not a command here…`, and the world's
  did-you-mean answers `"x" is not a command here. Did you mean Y?` and
  `Unknown command @x. Did you mean @y?`) → `refusal`. As built (wave 4):
  any world line starting with `» ` is `narration`, because no player or
  world line starts with it; a line exactly equal to the current or next
  room's description is prose kept whole, up to 600 bytes
  (`kit.MaxBlurb`); every other world line is clipped at 280. A dialogue
  option as `templates.Dialogue` prints it, `[key] text` with a key that
  `kit.IsWord` allows, gets its `[key]` as a button that sends
  `choose <key>`, only in a room whose `RoomJSON` verbs include `choose`;
  nothing else is taken from the line.
- **Narration** (wave 4) is a room's echo. It is drawn as a `»` mark that
  the client draws itself (never taken from the text), then the text, with
  a brass left rule. It has no speaker, no tokens and no AI badge, and
  screen readers hear "The room: …". `warn` is the client's own warning
  line (a room's deposit, §5.6 receipts).
- Colours: echo gold; title white without the `==`, pixel underline; prose and
  room parch (room handler lines with a 2 px wood rule); tokens crystal,
  dotted underline, real `<button>`s; say: name moss, text parch; emote brass;
  solved gold with a `★` gutter; refusal and error ember; system and receipt
  lstone; hint crystal.
- History: ↑/↓, kept per tab. **Tab** completes: first word from the room's
  `verbs` first, then built-ins and synonyms in order of use (`look l go n s
  e w ne nw se sw u d in out say emote who inventory i examine x take get
  drop give home help @exits @source @whoami`); later words from exits, floor
  and inventory item names, and present players' names (for `give … to`). One
  match fills in; several show a row of candidates; Tab again cycles. With an
  empty line, Shift+Tab, or nothing to complete, Tab moves focus on as usual
  (no keyboard trap). **Esc** clears, **Ctrl+L** clears the screen, **/** or
  any printable key focuses the input from anywhere.
- Exit tokens and doorway buttons walk with `go <exit>` (the exit name is
  checked against the world's exit-name rule): a bare exit name could be any
  command (`clear`, `say`, `tip`).
- Scrolling: while the reader is at the bottom it stays there; a new room's
  look taller than the terminal is shown from its title; lines that arrive
  while the reader is scrolled up raise a *▼ n new* pill. While a pointer is
  pressed on the log, the log does not scroll; it catches up in the next
  frame after `pointerup`, `pointercancel`, a key or leaving the window. A
  press also finishes the typewriter; without the hold, text growing under
  a pressed exit word moved it and lost the click. Someone arriving or
  leaving (RoomJSON's `here`, diffed between polls) prints *bob arrives.* /
  *bob leaves.* with a small square in the gutter.
- Typewriter: the newest world lines reveal at 900 chars/s, at most 600 ms a
  block; any key finishes it. The visible span is `aria-hidden`, a
  visually-hidden copy holds the full line, so screen readers get it at once.
  Off with reduced motion or the setting.
- Receipts sit right-aligned on the echo line: *4.1 s · 0.014 GNOT · +88 B*;
  clicking copies the tx hash. When a deposit event names a realm other than
  the world: *⚠ The Tinker's Workshop's code stored 312 B in its own realm at
  your expense (0.031 GNOT). Its owner can reclaim that deposit.*

### 5.7 Side panel

- **Here**: `here` (≤ 32, newest first), `you` marked, `[AI]` badge, *and N
  (or more) others*; a name opens `/player/<name>`. Each person's swatch,
  and the profile's avatar, use `tintOf(name) = TINTS[(fnv1a32(name) >>>
  16) % 12]` (`web/src/scene/tints.ts`, 12 colours), the colour the scene
  draws them in, in any room; `tintsFor(names)` maps the first `MaxPeople`
  names to `tintOf` and no longer avoids colours already used, so two
  people can share a colour. Avatars appear in the SVG in hash order, not
  RoomJSON order (design-core §5.5).
- **Bag** (joined): name, `kind`, *from <room>* linking `/room/<slug>` when
  the issuer is a known room (else the path) and its `$source`; click =
  `examine`. The floor list under it: click = `take`. A ghost sees only
  *On the floor*; empty, it is one quiet line (*nothing here*), and in an
  unlisted room *Withheld until the room is listed.*
- **Room**: title, owner (short address, copy), *Read its code* (`$source`),
  gnoweb page, solves and first solvers (pre-freeze: only once a room has
  been solved; nothing is said before, since most rooms have nothing to
  solve, and the scene caption likewise shows *solved N×* only when N > 0,
  never *unsolved*), visits and
  uniques, tip jar (tips ever; **Tip** 0.1/1/5 GNOT, master-signed, one at
  a time; pre-freeze, a burner or mock tip is confirmed in the app's own
  dialog, `ui/ask.tsx`, *Send a tip* with the room, amount and the jar's
  whole address, not the browser's `confirm()` (Adena shows its own); the
  pipeline's storage-deposit question uses the same dialog; a ghost sees *Tip the builder: play first* with a token that opens
  the Play dialog instead of dead buttons), flags
  count and **Flag** (reason ≤ 140, session OK), badges *Has code (reviewed)*
  with the deposit note, *Open: builders may dig a portal here*. Under the
  note, the **code check**: the Workshop's room lint (§8.2) on the files the
  chain holds at the room's path (`vm/qfile`, read once a session, in its
  own lazily loaded chunk), with the owner as signer: a badge (*Code check:
  nothing found*, or the errors and warnings) and, when there are any, a
  disclosure listing them as text. A room whose path is the world's own (the
  Threshold, built into the world) has no package to check and reads none:
  it says so instead.

### 5.8 Map

`MapSVG` as an `<img>` scaled like the scene. Hit areas: `world/mapGeometry.ts`
recomputes the world's selection from `RoomsJSON` (placed, listed or spawn,
within 5 cells of the spawn's cell) and places one transparent `<button>` per
room at `((x − minX + 1)·56, (y − minY + 1)·56)`, 56×56, in viewBox units scaled
to the image. If its `w × h` differs from the SVG's viewBox, the overlay is
dropped and only the directory is offered. Under the map: the room directory
(listed rooms by title; unlisted as `<slug> (unlisted)`), sortable by visitors
and solves. As built (wave 4), the caption names the spawn ("Every room
around The Commons, where newcomers arrive."), and the history list
(`JournalJSON`, newest 12) describes `Register`, `Dig`, `Undig`, `Listed`,
`Transfer`, `Spawn`, `PolicyOffer` ("governance was offered to <slug>" /
"the offer of governance was withdrawn"), `Policy` ("<slug> took over
governance"), `SuccessorOffer` and `Successor` (named by path).
Pre-freeze, rooms in the history are named as the directory names them
(`map/journal.ts`: `roomNames(rooms, spawnPath)` maps each `RoomsJSON` path
to its title when listed or the spawn, else its slug), so the Threshold,
whose path is `…/world/v1`, reads "The Threshold", not "world"; a path the
directory does not know falls back to its last non-version segment.
`test/journal.test.ts` holds the Threshold case.

### 5.9 Top bar and session chip

`WARREN` wordmark (Departure Mono 22 px, gold on ink), network pill, live
counts (`WorldJSON`), **Build**, then the state: **Play** (ghost; **Continue
as <name>** when this browser keeps a burner, §2.3) → name +
short address → session chip: `● 4.21 GNOT left today · 6d 23h` (moss); gold
under 20 % or under 1 h; ember when expired or exhausted; *Wallet mode* or
*Burner* otherwise. The chip opens the session panel: raw grant values,
allowance, refill time, **Renew**, **Revoke**.

### 5.10 Dialogs

Play chooser (*Connect Adena* (recommended) · *Play on testnet without a
wallet* · *Keep looking around*; without Adena installed the burner comes
first, as the gold button, and the Adena row reads *Install Adena ↗*, links
`adena.app` and drops *recommended*). On a network without burners
(mainnet), a build that names a testnet twin (§3.3) adds *Play free on the
testnet*, first and gold when there is no Adena to connect (a phone's
browser); it says the twin's GNOT come from its faucet, once, past a
captcha, and links the same room or map there, but a player's page to
the twin's front door (players there are other people). Join: name with live checks (pattern, reserved,
taken via `PlayerJSON(name)`), cost from `simulateUnsigned` as one statement
(on a local chain: *Joining costs 0.0124 GNOT in gas and locks 0.2459 GNOT of deposit for the
2.5 KB it stores, most of it returned if you leave; on the Onyx testnet the
whole Star Chart quest, Join included, took 0.26 GNOT in fees and locked
1.15 GNOT of deposit*; §9.7 figures marked *about* when the chain cannot
simulate for the account; for an account that holds some GNOT but less
than a Join needs on it, what it holds and what it needs instead, with
**Join** off: the simulation holds back up to 80M gas (0.08 GNOT at the
floor price) before the Join's deposit, so the client asks for about
0.34 GNOT, where the Join itself burns about 0.01 and locks about 0.25;
then, on mainnet, a line to the twin for an account with no GNOT or too
little), then the grant text: *Approve once, then play without
pop-ups. Warren makes a key in this browser that can only send commands to
the Warren world, spends at most 5 GNOT a day on gas and storage, and stops
working on <date>. It can't tip, give or drop your things, or call any other
realm. You can revoke it any time.* Burner: §2.3.

### 5.11 Motion

Already in the art: torch, candle and lantern flicker, gears, portals,
fountains. Added: cursor blink, typewriter, room dissolve, scene vignette, a
gold pixel sparkle around the scene on `Solved` (800 ms), a 1 px shake on a
refusal (120 ms). Nothing else moves. `prefers-reduced-motion: reduce` or the
setting turns all of it off and strips SMIL (§5.5).

### 5.12 Accessibility

Keyboard-first: everything reachable by Tab in reading order; the skip link
is *Skip to command line* in a room and *Skip to content* elsewhere (`main`
takes focus); focus ring 2 px gold, 2 px offset. In the log, tokens that
stand for a command (exits, things, people) are skipped by Tab (their
commands are a few keys away at the prompt), dialog tokens and links are
not, and the log itself takes focus so it can be scrolled by keyboard. Live regions: the log
polite, errors assertive (one at a time). Dialogs trap focus and restore it.
Touch targets ≥ 44 px on mobile. Works at 200 % zoom. `lang="en"`. axe-core:
no serious or critical violations (§6.4).

## 6. Testing

### 6.1 Unit (vitest)

- signer: `parseGnoResults` (escapes, raw UTF-8, multiple results, non-string
  → error); `parseEvents` (captured JSON); `decodeDepositEvent` (golden §3.5);
  `encodeMessage` equals the bytes of gno-js-client `MsgCall`/`MsgCreateSession`
  encoders and of `secp256k1PubKeyToAny`; a fixed key signs a fixed tx to
  golden signature bytes; `mapChainError`/`mapAdenaFailure` over every row of
  §4.7; `feeFor`; allowance arithmetic; vault round trip with `fake-indexeddb`
  and Node's WebCrypto, AAD mismatch fails, `extractable: false` enforced.
- web: decoders (valid, missing field, unsafe integer, `null`); validators and
  URL builders reject hostile input; `sanitize`; `classify` (spoofed title,
  spoofed speech, refusals); `heard` dedupe; completion; ghost interpreter;
  `scale` (dpr 1/2/3, widths 320–1920); `still` strips every animation
  element; `mapGeometry` against a captured `MapSVG`/`RoomsJSON` pair; scene
  parity: `svg()` of captured `RoomJSON`s equals captured `SceneSVG`s.
- Workshop (`test/workshop.test.ts`): every template lints clean, is 15–40
  lines, starts its handler with `kit.Check` and ends it with `kit.Unknown`;
  the launch rooms lint clean; the attack rooms in `gno/…/attacks` are caught
  for what reading code can catch; 21 edits to a template each raise their
  rule (and the right line); path rules, `gnomod.toml`, the `Scene` literal
  edit; the one-line resubmission mark (`// resubmitted N`, only the room's
  file, only its trailing line); package status phases; the deploy numbers
  and the gnokey command; the read-only chain questions with a fake RPC
  (validated inputs only; an absent `r/sys/*` realm reads as "no check").
- signer: `addPackageMessage` validation, its proto encoding equals
  gno-js-client `MsgAddPackage` (no `type` field), its amino sign bytes with
  Go's escapes; the key signer signs its simulation of a code message.

### 6.2 E2E harness

Playwright (headless Chromium), `workers: 1`, against a fresh gnodev started by
`e2e/global-setup.ts` and stopped in teardown.

*Planned:* gnodev in workspace mode (`-C <repo>/gno`) loading the world, the
launch rooms and the e2e realms directly, then test1 listing and digging
them. *As built (wave 4), the e2e world is the real launch:*

- gnodev starts in a temp folder outside the repository (`e2e/support/chain.ts`,
  `startNode`), with `-paths` listing only the example packages Warren
  imports (avl, seqid, ufmt, mux, testutils, markdown/foreign, txlink), as
  `tools/launch.sh` says for a local node.
- `launchWorld` runs `tools/launch.sh -n local -k test1 -H <keys> -T` with
  `WARREN_RPC`, `WARREN_WEB`, `WARREN_PASSFILE` (an empty file) and `GNOKEY`
  set: 14 addpkg (the front page `r/nym-warren001/home` last), the Threshold
  closed, governance handed to the stewards, the launch rooms listed by the
  council, the layout dug, the portal hall opened, and the spawn set to the
  commons by the council (design-core §15).
- `seedWorld` then adds what a builder and the stewards would: test1
  deploys the e2e rooms `lab`, `hog`, `crash` and `liar` at
  `gno.land/r/nym-warren001/e2e/<name>/v1`, and the stewards list them with
  `Propose("list")`; test1 digs portalhall east→lab, portalhall west→hog,
  portalhall mirror→liar (back), lab east→crash and liar clear→lab; the
  stewards unlist crash (`Propose("unlist")`); players ada, bob, cyrus, dot,
  eli and fox join with 50 GNOT each. (If the spawn is not the commons after
  the launch, it warns and the stewards set it.)
- `e2e/support/story.ts` then plays: bob declares himself an AI resident;
  dot solves the riddle and drops the feather in the commons; cyrus wishes
  (narration); eli pulls the lever; ada plays the whole Star Chart quest
  and goes home (a lift); fox says the hostile line in the portal hall and
  has the liar mimic a player.

The rooms: `lab` (a `pull lever` that changes scene state), `hog` (a handler
that stores 10 KB in its own realm, for the deposit cap and the
room-deposit warning), `crash` (a handler that panics with a hostile
string), `liar` (an exit named like a client command, forged world text in
its panics, and narration dressed as a player's speech, a solve and a
Threshold title). The fixture rooms cannot be used (§0). Default ports:
29757/9788 for e2e (`WARREN_E2E_RPC_PORT`, `WARREN_E2E_WEB_PORT`) and
29557/9677 for `npm run node:dev` (`e2e/support/dev-node.ts`,
`WARREN_RPC_PORT`, `WARREN_WEB_PORT`).

### 6.3 Mock wallet

`e2e/support/adena-mock.ts` installs `window.adena` with `page.addInitScript`
(methods `AddEstablish`, `GetAccount`, `GetNetwork`, `DoContract`, `SignTx`
(unsupported), `SwitchNetwork`, `AddNetwork`, `On`) forwarding to Node through
`page.exposeBinding`. Node holds the key, encodes with `encodeMessage`, signs
with `keySigner`, broadcasts to gnodev and answers in Adena's shapes
(`TRANSACTION_SUCCESS` with `{hash, height, deliverTx}`; `TRANSACTION_REJECTED`
4000; `UNSUPPORTED_TYPE` 4005 for "old Adena"). It records every call so tests
count approvals and assert payloads. What it answers as built, after reading
Adena v1.24.0's source (a hex hash with no height, the static fee for a
transaction of session messages only), is in §8.1, *Adena mock as built*.

### 6.4 Specs

1. **ghost**: `/play` shows the spawn's scene (the commons, as built) and a
   blinking prompt; clicking an exit changes URL and scene; `look`, `e`,
   `who`, `@source` work as a ghost; an unlisted room shows no words.
2. **join**: Play → Adena → name → exactly **one** `DoContract` with `[Join,
   m_create_session]`; asserts `max_deposit: "500000ugnot"`, `allow_paths:
   ["vm/exec:gno.land/r/nym-warren001/world/v1"]`, `spend_period: "86400"`.
3. **commands**: ten commands (`look`, `'hi`, `e`, `pull lever`, `i`, `help`,
   `@whoami` reporting a session) with **zero** further `DoContract` calls;
   the lever is down in the next scene.
4. **live**: a second context says hi; the first shows `bob says: hi` within
   6 s, once (no duplicate from hearing).
5. **errors**: `drop` → *Sign with Adena* and one approval; `hog` → deposit
   cap message, nothing broadcast; `crash` → room failure text, escaped;
   session made with `expires_at = now + 5` → renew prompt; 20,000 ugnot
   allowance → spend-limit message; a tx sent out of band with the session key
   → silent resequence; revoked → renew; the old-Adena mock → wallet mode.
6. **burner**: instant play (the test funds the shown address from test1),
   join, play, reload, still playing.
7. **a11y**: axe on room, map, dialogs; a full join and five commands with the
   keyboard only.
8. **visual**: `toHaveScreenshot` at 1440×900 (dpr 2) and 390×844 (dpr 3):
   ghost room, playing room, map, error state, Join dialog;
   `reducedMotion: "reduce"` (which strips SMIL) and fonts awaited, so frames
   are deterministic. Baselines are per platform.

9. **workshop** (`e2e/workshop.spec.ts`): on `/build`, pick the Riddle,
   the check passes; break it (no `kit.Check`) and the check names the line;
   the sketch rewrites the `Scene` literal; *Connect a wallet* opens
   *Connect to build*, a burner is made and funded from `test1` and no Join
   is asked; *Preview the cost* shows the simulated gas, fee and storage, and
   the gnokey commands carry them; *Deploy* (after the app's own question)
   puts the room live, unlisted, owned by the burner (`RoomJSON`); the
   stewards list it (`Propose("list")`) and the page offers the Dig; an exit
   the hall has already is refused in the page; the Dig lands both ways
   (`RoomJSON("portalhall")`); the room page's code check says *nothing
   found*. Axe at four points. A second test deploys all seven templates
   from the page with a burner, the default (Door, `cellar`) first: each
   registers, owned by its signer, and only Scenery is listed at once. A
   third takes the gnokey route: the files and the two commands the page
   shows, run as given from one folder with `test1` for `YOUR_KEY`, deploy
   the default template. A fourth deploys it through the Adena stand-in,
   its files signed in name order.

## 7. Risks and open questions

**Risks**

- **R1. Adena, untested in a real browser.** The protocol is verified (§4.3)
  but not the pop-up for a two-message `DoContract`, nor whether Adena's
  injection survives our CSP. Mitigation: the manual spike first; two-approval
  and wallet-mode fallbacks are built in either way.
- **R2. Latency.** A block every ~3.7 s on Onyx: every command takes 1–6 s.
  Mitigation: instant echo, a visible queue, free refusals at simulation, and
  live lines from polling so the room never feels frozen.
- **R3. Faucet captcha.** Instant play depends on a human hCaptcha faucet; if
  it is down, burner players cannot fund. Mitigation: the chooser says so and
  ghost mode still works; Q1.
- **R4. CORS** (checked, not a risk today): Onyx RPC, indexer and gnodev allow
  any origin for `POST` with `content-type`. If a host changes that, set
  `VITE_RPC_URL` to a same-origin reverse proxy; nothing else changes.
- **R5. js-client #288** (sign documents with `MemPackage.type`, so `addpkg`
  and `run`): Warren signs only `m_call`, `m_create_session`,
  `m_revoke_session`. Pinned at 4.0.0; the golden-signature test and every e2e
  transaction catch a regression.
- **R6. Bundle size.** The package root measures 128 KB gzip with every
  export kept (Vite lib build, 2026-12-03), almost all of it the proto
  encoders of gno-js-client/tm2-js-client; `core` is 5 KB. Lazy-loaded,
  budgets in CI (§3.2). Signing already uses `@noble/curves` with tm2's
  `sortedJsonStringify`/`encodeCharacterSet` (§4.4); if it grows, replace the
  three proto encoders too.
- **R7. World not on the network yet.** Every page (`/`, `/play`, `/room/…`,
  `/map`, `/player/…`) shows *The Warren isn't open on <network> yet* (with the
  gnoweb link, and on mainnet the testnet twin) when a read of the world
  reports `package not found`, not *Can't reach*.
- **R8. Hostile text.** Rooms can print any line; a classifier can be fooled
  into styling, never into authority (§3.12, §5.6).
- **R9. Spend accounting.** Deposits count against the allowance and refunds
  do not restore it (tm2 `lockStorageDeposit`); the chip shows the chain's
  numbers, not ours.

**Open questions (for the user)**

- **Q1. Sponsored drip.** One-click instant play needs a small Warren-run
  service: `POST /drip {address, chainId, captchaToken}` → 2 GNOT from a team
  key topped up from the official faucet, behind Turnstile, 3 a day per IP.
  It adds a backend and a funded secret. Recommended for demo week only if you
  agree to run it; off by default (`VITE_DRIP_URL` unset).
- **Q2. Hosting and domain** (static host with SPA fallback and headers for the
  CSP), and whether the Onyx build should also offer a `local` switch.
- **Q3. Defaults.** 5 GNOT a day for 7 days, typewriter on, pixel terminal
  font on, receipts on: confirm or change.
- **Q4. For the core workflow** (not edited here): §9.5/§9.7 omit
  `RoomJSON.log[].agent` and `RoomsJSON[].placed`, which the code returns; and
  the fixture rooms' hard-coded owner keeps them off any gnodev deployed by
  test1.

## 8. Web client as built (2026-12-03)

The shell and ghost mode are in `web/`. `PlayPort` (`mode`, `master`,
`session`, `wallet`, `allowanceLeft`) is all the command pipeline needs; Adena
and the burner reach it through the play engine (§8.1), the dev mock through
`src/wallet/registry.ts`. Where the build differs from the sections above:

- **Type (§5.3).** The terminal is 22 px only where ten lines of it and a
  room's greeting fit beside a k = 3 scene: windows from 1760 × 950 (a 1080p
  monitor's browser window) or from 1440 × 1000 (`BIG_TYPE` in
  `src/scene/useCrispFit.ts`, the same query in `tokens.css`); 16.5 px
  elsewhere. 22 px at 1280 wide leaves too few words per line beside a
  k = 3 scene.
- **Layout (§5.4).** The room view is exactly one screen tall; the terminal
  scrolls inside it with a 180 px minimum (not 240), and the scene takes
  the height *Scene height* below gives it (1280 × 800: 384 × 256, k = 2).
  The room's name sits on a wooden plaque over the
  frame's lower edge. On phones `--vvh` (the visual viewport's height) sizes
  the view so the prompt rides above the keyboard.
- **Terminal (§5.6).** `role="log"` is on a `<div>` around the `<ol>` (axe:
  an `<ol>` with another role orphans its `<li>`s). A ghost may `examine` an
  item on the floor (RoomJSON carries its note). `join <name>` from a
  connected account without a player calls the world's `Join`.
- **Connecting** takes the player to the room their player stands in.
- **Unlisted rooms** show one doorway, *home*, back to the spawn.
- **Mock wallet (§6.3).** `src/wallet/mock.ts` is a `WalletAdapter` whose
  transport Playwright injects as `window.__warrenMock`
  (`e2e/support/mock-wallet.ts`): Node signs with gnokey as a seeded player on
  the local chain and returns gnokey's simulation events and the `tx` RPC
  result, so the real result and event parsers run. Dev and e2e builds only.
- **E2E ports (§6.2).** `WARREN_E2E_RPC_PORT` / `WARREN_E2E_WEB_PORT` default
  to 29757 / 9788. If a node already answers there, the run reuses it and
  needs `WARREN_KEYS_DIR` (from `npm run node:dev`). The harness itself is
  §6.2 (the real launch since wave 4).
- **Visual review (§6.4 item 8).** `e2e/shots.spec.ts` writes screenshots of
  every screen at 1280 and 390 wide when `WARREN_SHOTS_DIR` is set; there are
  no committed `toHaveScreenshot` baselines yet.
- **CSP (§3.12)** is a `<meta>` in production builds only (Vite's dev server
  injects inline scripts), and `dist/_headers` carries it as a header with
  `frame-ancestors` and the other headers of §3.12; `vite preview` serves
  them. A production build under that policy (Trusted Types on) loads,
  renders and loads the play chunk with no violation.
- **A node that stops answering (§3.4).** Reads retry twice (400 ms, 1.2 s;
  6 s timeout each) and the query layer once more, so a dead node is said in
  seconds. A room already shown stays, under *Can't reach <network>: this is
  the room as last seen. Retrying…*; with nothing to show, the page offers
  **Try again** and the room's gnoweb page.
- **Scene height.** The scene takes what the chrome and a usable terminal
  leave, clamped to 45–50 % of the window's height (`sceneHeight`): a short
  laptop (1366 × 657) or a phone on its side gets k = 2 and scrolls rather
  than a k = 1 scene, and a tall DPR-2 screen no longer starves the terminal
  to five lines. The chrome is reserved with ten lines of terminal
  (`deskReserve`, `TERM_LINES`): 1280 × 800 now has a 384 × 256 scene (k = 2)
  and twelve lines, where its 576 × 384 scene left 6.6 lines for a greeting
  of eight to ten. The reserve counts one row of doorways in every room,
  so the scene keeps one size as you walk; where a room's doorways wrap to
  a second row (the Threshold below about 1500 px wide), the terminal gives
  up those 44 px, about two lines. The k = 2 floor is in whole device
  pixels: at a device scale of 1.25 (a 1080p laptop at 125 %) it takes 3 per
  art pixel, k = 2.4, not 2.5 rounded down to k = 1.6. On
  phones the doorways sit two to a row, all visible; the plaque overlaps
  only the frame's border, never the art's floor row.
- **Top bar.** No item is squeezed past its own text. Short of room, the
  world's counts give way first, a whole count at a time (one that does
  not fit wraps to a hidden second line), then the session chip's mode and
  name (an ellipsis), and on a phone the wordmark's name (the lantern
  stays, and links home). Below 1024 px the Onyx build's *code 3b45dfc*
  sits under the network's name, a **Continue** button drops its player's
  name and the chip shows its short form without the address, so the Play
  button, **Continue** and the chip keep their room from 320 px up
  (`e2e/visitor.spec.ts`).

### 8.1 Play integration as built

**Files.** First paint: `src/wallet/adenaApi.ts` (Adena's injected API,
typed and checked), `src/session/start.ts` (what the dialogs call; it
`import()`s the engine), `src/session/{types,store,describe}.ts`, the dialogs
in `src/shell/` (`PlayDialog`, `JoinDialog`, `GrantDialog` + `GrantTerms`,
`BurnerDialog`, `SessionPanel`, `SessionChip`, `SessionWatch`) and
`src/terminal/outlet.ts` (lets a dialog print world output into the
terminal). Lazy, with the signer package root: `src/play/engine.ts` (one RPC
client and one vault per page; `connectAdena`, `loadBurner`, `createBurner`,
`burnerControl` → a `PlayControl`), `src/play/session.ts` (the session
manager), `src/play/adena.ts` (`AdenaWallet`), `src/play/burner.ts`. The
build checks the play chunk (signer included) at ≤ 130 KB gzip: 105 KB today, and the first paint at ≤ 160 KB: 143 KB today (the BIP-39 word list of the prompt's secret check is ~7 KB of it).

**Signers.** `CommandSigner` is `{ route, label, asks, simulate(msg, probe),
send(msg, sim, memo) }`. The pipeline simulates once (refusals are free; the
deposit confirm reads it) and calls `send` once; gas sizing (× 1.2 + 500k) and
the single retries (out of gas, fee, sequence) live in each signer, so
nothing retries twice. Adena's signer sends `[msg]` with `networkInfo` and no
gas (Adena simulates and sizes; only a transaction of session messages alone
carries its own gas and fee, §4.3), then polls the hash; without a public key
from `GetAccount` or `auth/accounts` its simulation is skipped and
`max_deposit` still caps storage.

**Connect (§3.6).** `AddEstablish("Warren", [chainId])`; `UNADDED_NETWORK` →
`AddNetwork({ chainId, chainName: "Warren <label>", rpcUrl })` and again;
`ALREADY_CONNECTED` is success. Then `GetNetwork`, and `SwitchNetwork` when it
differs (`UNADDED_NETWORK` → `AddNetwork` → switch; `REDUNDANT_CHANGE_REQUEST`
is success). Adena's own endpoint for the chain is not compared with
Warren's: it differs for every Adena user on Onyx and mainnet, and every
`DoContract` names Warren's endpoint, through which Adena approves (the
terminal used to print a line about it; removed after reading Adena
v1.24.0). `UNSUPPORTED_TYPE` at connect means a session account is selected
in Adena: the message asks for the main account. `changedAccount` ends play
(back to ghost, with a line); `changedNetwork` prints a note that approvals
for Warren still go to Warren's network (every `DoContract` names it, and
Adena approves there without changing its own selection).

**Join and grant.** One `DoContract`: `[Join(name), (revoke of an older key,
if the chain still has it), m_create_session]`, memo `warren: join and grant
a play session`. On `unsupported` (old Adena): `Join` alone, then the grant
alone; if that is refused too, wallet mode. The Join dialog's preview is
`simulateUnsigned` with the master's public key (deposit, refund note, gas,
the 0.5 GNOT cap), or design-core §9.7's figures when there is no key. The
new key waits in the vault's pending slot while the grant is out (§3.7) and
becomes the session's only after the grant lands, so a declined approval
leaves everything as it was and a lost answer loses no key; the manager then
reads the session from the chain and takes its numbers from there.

**A session that lapses** (expired, revoked elsewhere, used up, wrong scope,
key lost) never falls back to per-command pop-ups: the pipeline refuses
locally (*Your play session isn't active, so nothing was sent*) with a
**Renew** link (one approval, revoking the old key if the chain still holds
it). Wallet mode is an explicit choice (Join dialog, grant dialog, session
panel). A session closer than 60 s to its expiry counts as expired.
`SessionWatch` re-reads the session every minute and on tab focus while
playing; the pipeline re-reads it after each session command and each session
error.

**Status.** The chip reads `● 4.63 GNOT left today · 6d 23h` (rounded down to
0.01; gold under 20 % or 1 h; ember when it cannot play; `Burner key`,
`Wallet mode: every command asks Adena`). On phones it shows the short form
and the name, and the wordmark's text gives way to it. The session panel
shows left/refill/expiry, the raw grant, Renew, Revoke, wallet mode,
Disconnect (keeps the key unless the revoke landed; *Also revoke* is on by
default) and
Leave (typed `leave <name>`, revoking this world's sessions in the same
approval).

**Master-only commands.** `give`/`drop` print *Needs your wallet: give and
drop need your main key: a session key could give away what you hold.
Approve it in Adena.*, the receipt reads `approve in Adena…` while Adena asks
and `main key` after. Tips print the same kind of note. The burner signs them
silently.

**Deviations.** Too many sessions on an account (`SessionLimitError`): the
chain's session list does carry each session's public key, so Warren revokes
this world's leftovers itself (renewal, Revoke all); sessions of other apps
are not Warren's to revoke, and the message points to Adena's Session
Accounts for those. A burner is never overwritten: `saveBurner` refuses when
one exists, and a burner the vault cannot read shows *Try again* rather than
an offer to make a new key (which would hide the old one). The burner's
funding screen has no QR code (address, copy button, faucet steps, a balance
poll every 3 s; at 1 GNOT it opens Join). `instantPlay` is also on for the
local network, funded by hand from `test1`. Dialogs name themselves with a
per-instance id (several stay mounted).

**Adena mock as built (§6.3).** `e2e/support/adena-mock.ts`, copied from
a reading of Adena v1.24.0's source (the extension itself has never run
against the suite): `page.exposeFunction("__adenaBridge")` plus an init
script defining `window.adena` (`AddEstablish`, `GetAccount`, `GetNetwork`,
`DoContract`, `SignTx` → unsupported, `SwitchNetwork`, `AddNetwork`, `On`).
It starts on `gnoland-1` knowing only mainnet and Onyx, each at Adena's own
built-in endpoint, so every run exercises add and switch. `DoContract`
validates like Adena's executor (`INVALID_FORMAT`, `UNSUPPORTED_TYPE`,
`ACCOUNT_MISMATCH`; calls, package deploys and session messages are taken)
and approves on the chain and endpoint `networkInfo` names. A transaction of
session messages only is not simulated: it is signed with the `gasWanted`
and `gasFee` the page passed, or with Adena's 2,000,000,000 gas for 100,000
ugnot, which the chain refuses. Any other transaction is simulated with the
wallet's own key, which sizes its gas and fee (a failed simulation answers
`TRANSACTION_REJECTED`, as the real window can only be closed). Package files
are signed in the order given. It broadcasts with `broadcast_tx_sync` and
answers `TRANSACTION_SUCCESS {hash}`, the hash lower-case hex with no height
(so the page's hash polling runs), or `TRANSACTION_FAILED {hash, error:
"Error: broadcast_tx_sync failed: <@type>", log}`. Knobs: `mode`
(`approve`, `reject`, `old`, and `no-pairs`, a test knob that refuses a call
and a session message in one transaction so the two-approval fallback runs),
`knows` (the networks Adena knows), `keyFromChain` (`GetAccount` reports the
public key the chain holds, none for an account that never signed),
`grantExpiresIn` (test only: sign grants that expire sooner than asked),
`revokeOutOfBand(pub)`, `emit(event)`. Not copied: the approval window
itself, injection at document idle, a newer request closing an older one
with `UNEXPECTED_ERROR` (here they queue), `AddNetwork` needing a connected
site, the 5 s health check, a session account selected in the wallet,
Ledger and air-gap accounts.

**Specs as built (§6.4).** `session.spec.ts`: ghost walk → connect → one
approval for `[Join, m_create_session]` (asserting `max_deposit`,
`allow_paths`, `spend_limit`, `spend_period`, `networkInfo`) → look, emote,
move, say, a riddle answer, `pull lever` with no further approval → `drop`
through Adena with the note → the hog's deposit cap (nothing sent) → a revoke
from outside → *Renew* → renewal → Revoke in the panel → the lapsed refusal;
an expired session renewed (revoke + create in one approval); old Adena (two
approvals, wallet mode); axe on the Join dialog, session panel and grant
dialog. `burner.spec.ts`: terms, funding from `test1`, Join, play, `take` and
`drop` with no wallet note, reload. `play-shots.spec.ts`: the play flow's
screenshots. Not yet covered from §6.4: the live two-context spec, `crash` in
session play, a spend-limit refusal from the chain (unit-tested as a mapping),
a sequence clash, and a full keyboard-only run (`hardening.spec.ts` covers
Tab leaving the prompt and the log's tab order).
`hardening.spec.ts`: an exit named like a client command (`clear`, in the
test room `e2e/realms/liar`) walked by its doorway and its token; that
room's panics (`warren: join first`, the chain's allowance words, a forged
world stack trace) quoted in the world's lane with nothing to click; a
recovery phrase and a raw key refused at the prompt and kept out of history;
Tab with nothing to complete; the app inside a frame (look-only).

**Specs as built, wave 4 additions.** `ghost.spec.ts`: landing on the spawn
(the commons); the commons' and the tinker's narration drawn as narration;
a journey with one lift on `/player/ada`. `play.spec.ts`: the world's
did-you-mean (`drnk` → drink) styled as a refusal; two players in the
commons, where dot hears cyrus's wish live as narration and never their
own. `hardening.spec.ts`: the liar's narration dressed as `bob [AI]`'s
speech, a solve and a Threshold title stays narration, with no speaker,
badge, solve or title styling. `shots.spec.ts`: 01-landing-commons-ghost,
02a–02g rooms, 07 commands, 08 map, 09 player, 10 build, 14 two players
with live narration, 15 the mobile Here sheet, 16 loading, 17 world not
open. The web client changes no JSON: it reads the world's additive fields
(RoomJSON log kind `echo` with `by`, PlayerJSON `lifts`).

### 8.2 The Workshop as built (2026-12-14)

**Files.** `src/shell/BuildPage.tsx` is loaded with `React.lazy` (App.tsx),
so the Workshop is a chunk of its own (~13 KB gzip, plus ~13 KB shared with
the room page's code check) and the first paint fell to 146 KB.
`src/shell/Workshop.tsx` holds the seven steps; `src/build/` holds the rest:
`templates.ts` (the rooms), `files.ts` (paths, `gnomod.toml`, the `Scene`
literal), `gosrc.ts` (a Go tokenizer with automatic semicolons and a small
declaration and literal reader), `lint.ts` (the room lint), `Editor.tsx`,
`SceneSketch.tsx`, `Deploy.tsx`, `Watch.tsx`, `deposit.ts`, `resubmit.ts`,
`status.ts`, `remote.ts` (read-only chain questions) and `check.ts` (the room
page's lint). The signer gained `addPackageMessage` (`/vm.m_addpkg`, `send`
always `""`, files checked for names and control characters) and
`carriesCode`; `PlayControl` gained `previewDeploy`, `deploy` and a
`maxDeposit` for `masterCall` (a Dig with its way back stores ~4 KB).

**Templates.** One per template of `p/nym-warren001/templates/v1` plus
Scenery, each 15–40 lines (unit-tested): registers from `init` with
`Owner: cur.Previous().Address()`, builds its template in a function (the
templates README: a package variable is stored at the builder's deposit and
read on every command), starts its handler with `kit.Check` and ends it with
`kit.Unknown`. Gates run before `templates.Walk`, and rooms with a gate
declare `go`. All seven pass `gno lint` (gno v1.8.1) in a copy of the
repository's `gno/`, and the e2e suite deploys all seven on gnodev, where
each registers (Scenery listed at once).

**The room lint** reads text and names the source of every rule. It checks
only what the chain, the world, the kit or the templates actually enforce or
document: the package path (the chain's `Re_name`, `rePkgName`, the package
name equal to the last element with versions skipped, no `_test`, no
sub-realm, ≤ 256), an address namespace that is not the signer's, a private
`gnomod.toml`, unused imports; `RegisterRoom` present, once, from `init`,
with `cross(cur)` and a handler and describe that exist with the world's
signatures (`func(realm, kit.Ctx) kit.Reply` / `func(realm, kit.Ctx)
string`), unexported (a warning: anyone could call an exported one), calling
`kit.Check` (first, else a warning); the spec (owner literal ≠ signer, a
title with a letter or digit, ≤ 48, a blurb ≤ 600 bytes, the scene through
`scene.ts`'s `validate`, verbs as words, at most 16); `kit.Validate`'s rules
on literal `Give`/`Set`/`Show`/`Go` arguments (item kind, name and note,
flag key and value, the world's ban on the kinds a/an/the, scene states,
exit names); the templates' rules on literal templates (exit words, a
Door's key and issuer, a Container's prop and 3 contents, a Riddle's
answers, a Lock's 3–8 digits, a Dialogue's node ids, options, keys, links and
flags; gates need `go` and must run before `Walk`); and the stewards'
checklist where reading can tell: a package variable written from the
handler or describe or anything they call (visitors pay its storage), one
an exported function writes and the handler reads (the owner can change the
room after review), `UpdateRoom`. Not checked, because Gno makes it moot: an
exported mutable package variable (another realm cannot assign it; the
danger is the two above). Not visible to it: what a room does at run time
with values it computes (the attack rooms `injector`, `spam`, `squatter`,
`thief`, `usurper`, `vault`, `ventriloquist` lint clean of errors). The
launch rooms lint clean; the attack rooms are caught for the rest.

**Deploy.** The burner simulates the addpkg **signed** (§4.5) and shows gas,
fee, bytes and deposit; the cap it sends is `tools/deploy.sh`'s: 1.5× the
simulated storage, and where the network parks packages (`params/vm:p:
code_submission_policy` = `inert`) at least 400 ugnot a source byte and
5 GNOT. Then the app's own question (`ask`), then the send. Adena v1.24.0
supports `/vm.m_addpkg` in `DoContract` (read in its source, tag
`adena-wallet/extension-v1.24.0`: `validateTransactionMessageOfAddPkg`,
`executor.ts`'s `case '/vm.m_addpkg'`, adena-module's `encodeMessageValue`
building `MsgAddPackage` with no `type`, and `code-message-static-gas.ts`,
which signs its own simulation of code since #6088), so with Adena the page
shows the cap and Adena shows the fee before approval; `unsupported` from
an older Adena points to gnokey. Not exercised against the live extension.
Before any of it the page asks, read-only: the policy, `r/sys/names`'
`IsAuthorizedAddressForNamespace` and `r/sys/cla`'s `HasValidSignature`
(both on Onyx and mainnet; an absent realm, as on gnodev, means the chain
skips the check), and what is at the path already. The gnokey fallback
shows both files with copy buttons and a `-simulate only` command then the
real one, with the simulated gas (×1.3) and cap when there was a simulation,
generous estimates (100M gas) when not.

**Status.** `vm/qpkgmeta_json` every 5 s while on its way, every minute once
live or absent: *Submitted*, *In review* (with the chain's reason and the
cap), *Live*, *Dropped*, or *Someone else's*. The GPAS boards
(`gpas.onyx.testnets.gno.land`, `gpas.gno.land`) have a JSON API
(`/api/packages`, `?path=`) but send no `Access-Control-Allow-Origin` and
refuse `OPTIONS` (403), so the page links to `<board>/?path=<path>`
(`Network.gpasUrl`) and fetches nothing from them; `connect-src` is
unchanged. This browser remembers each submission (path, signer, tx, block,
SHA-256 of the files) in `localStorage`; a network that parks packages drops
a byte-identical resubmission silently, so when the exact bytes went to that
path before, the room's file gains a trailing `// resubmitted N` and the
page says so.

**Dig.** Once the room is live and listed, a form digs from the Portal Hall
(`Dig("portalhall", dir, path, back)`, master-signed, cap 1 GNOT): the page
refuses what the world would (not open, 12 exits, an exit name in use on
either side, not a word, not the owner's key); the world's one-exit-per-
builder rule it cannot see answers from the simulation. A room with code
waits for the stewards; the page says so and offers the Dig when it is
listed.

**Session.** *Connect a wallet* opens the same chooser as **Play**, titled
*Connect to build* (`usePlay.startBuilding`, purpose `build`): no dev mock,
and after connecting no Join or grant dialog and no move; the burner's
funding step stays.
