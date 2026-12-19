# Warren web client

The browser client for Warren: walk the world as a ghost, then join with a
name and play from a terminal under a pixel-art scene. Every command you type
is a transaction on the Warren world realm (`gno.land/r/nym-warren001/world/v1`).
The design is in [`docs/design-web.md`](../docs/design-web.md); the signing
library is [`packages/session-signer`](../packages/session-signer).

## Run it locally

Needs Node 22.18 or later (it runs TypeScript files directly), Go, gno
v1.8.1's `gnodev` / `gnokey` in `$(go env GOPATH)/bin`, bash and `jq` (for
`tools/launch.sh`).

```sh
npm install                      # at the repo root (npm workspaces)

# 1. a local chain with the Warren launched on it as on a real network
#    (tools/launch.sh), the e2e test rooms, a few players and a little
#    history (Ctrl+C stops it)
WARREN_RPC_PORT=26657 WARREN_WEB_PORT=8888 npm run node:dev -w @warren/web

# 2. the app against it (another terminal)
VITE_WARREN_NETWORK=local npm run dev -w @warren/web
# → http://127.0.0.1:5181 (the front page; the game is at /play)
```

`node:dev` signs with gnodev's public `test1` key, so it is for local chains
only. It starts gnodev outside the repository with only the example packages
Warren imports, then runs `tools/launch.sh -n local -k test1 -T` against it
(test1 is the launch key: the world's admin, the first steward and the owner
of every launch room), so the local world has the launch's rooms, ways,
spawn (the commons) and governance (the stewards). Then, as a builder and the
stewards would, it deploys the e2e test rooms (`e2e/realms`), lists them by
the stewards' vote, digs their portals in the portal hall (east: the lab,
west: the hog's larder, mirror: the liar's nook) and unlists the crash room
behind the lab; and it joins six players who play a little, the launch quest
included. It prints where it left the seeded players' keys (`players.json`)
and the launch's log (`launch.log`).

To play locally with Adena, add the local network in Adena (chain ID `dev`,
RPC `http://127.0.0.1:26657`), or just press **Connect Adena**: Warren asks
Adena to add and switch to it. Fund your Adena account from `test1`:

```sh
gnokey maketx send -to <your g1 address> -send 50000000ugnot -gas-fee 10000ugnot \
  -gas-wanted 5000000 -broadcast -chainid dev -remote 127.0.0.1:26657 test1
```

**Play on testnet without a wallet** works locally too: it shows a fresh
address; send it a few GNOT from `test1` the same way and it joins.

**The ghost trial** works locally too: `node:dev` funds the e2e suite's
trial account (one that nothing signs for), so start the app
with its address and public key from `e2e/support/trial.ts`:

```sh
VITE_WARREN_NETWORK=local VITE_WARREN_TRIAL_ADDRESS=g1xuzmdjjaa6g8rvxursdh766vkpd0rfz8ut885q \
  VITE_WARREN_TRIAL_PUBKEY=A49EQqePsIKqT+PRqVcJzAnhkSbaEOl4XYD/+bB91J5a npm run dev -w @warren/web
```

## Pages

The client is one single-page app with two shells (`src/app/App.tsx`):

- **The brand's pages**, outside the game's shell and in a chunk of their own
  (`src/marketing/routes.ts`): `/`, the front page, where the rooms lie one
  under another as you scroll, a lantern goes down a tunnel dug beside them
  (on wide screens), and **Walk in as a ghost** leads into the spawn room;
  `/how-it-works`; `/builders`; `/agents`; and `/brand`.
- **The game**, with the top bar, its **Play** button and the dialogs:
  `/play` (to the spawn room, or to a joined player's room), `/room/:slug`,
  `/player/:name`, `/map` and `/build` (the Workshop, a chunk of its own).

A page's chunk that fails to load is asked for again after 1, 3 and 8 s,
then the page reloads once, then it says it could not be shown
(`src/ui/chunks.ts`).

## Configure the network

The build talks to one network, chosen at build time:

| variable | default | meaning |
| --- | --- | --- |
| `VITE_WARREN_NETWORK` | none: `vite build` fails without it (`local` in `vite dev`) | `mainnet` (chain `gnoland-1`), `onyx` (chain `onyx-1`), `local` (chain `dev`) or `sandbox` (the Warren sandbox, chain id read at boot: below) |
| `VITE_RPC_URL` | mainnet: `https://rpc.gno.land:443`; Onyx: `https://rpc.onyx.testnets.gno.land:443`; local: `http://127.0.0.1:26657`; sandbox: none, required | JSON-RPC endpoint (reads, simulation, broadcast) |
| `VITE_GNOWEB_URL` | mainnet: `https://gno.land`; Onyx: `https://onyx.testnets.gno.land`; local: `http://127.0.0.1:8888`; sandbox: ignored (it runs no gnoweb) | links to room source and gnoweb pages |
| `VITE_WARREN_TWIN_URL` | none | for a mainnet build: the address of the same client built for Onyx (the testnet twin). It is linked where a visitor would otherwise stop: the Play dialog (first when there is no Adena, as in a phone's browser), the Join dialog when the account has no GNOT or too little to join, the terminal when it has none, the ghost's "type play" hint, and the not-open page. Unset: no link. An address that is not absolute `http(s)` fails the build |
| `VITE_WARREN_SITE_URL` | none | the https origin the build is hosted at, as in `https://warren-bbn.pages.dev`. Set, the social card's `og:image` is an absolute address there and `og:url` names the site, as link previews need; unset, the card is a path on whatever host serves it. Anything but an https origin fails the build |
| `WARREN_APP_PORT` | `5181` | port of `vite dev` / `vite preview` |
| `VITE_WARREN_TRIAL_ADDRESS` | unset (no trial) | the ghost trial's account on this build's network: a plain account holding at least 1.5 GNOT that never signs and never joins. Set, a ghost's command that would get the nudge to join is simulated as a guest of that account instead ([design-web §1.3](../docs/design-web.md)) |
| `VITE_WARREN_TRIAL_PUBKEY` | unset | that account's public key (base64 of the 33 bytes, or `gpub1…` as `gnokey list` prints it), needed until the account has signed something and the chain holds its key |

A production build without `VITE_WARREN_NETWORK` fails, so that no
address serves another network's build by accident. The public site is two
builds of the same source:

```sh
VITE_WARREN_NETWORK=mainnet VITE_WARREN_TWIN_URL=https://<the Onyx build's address> npm run build -w @warren/web
VITE_WARREN_NETWORK=onyx npm run build -w @warren/web     # the testnet twin: play with a throwaway key, no wallet
```

Deployed, the Onyx build is at https://warren-bbn.pages.dev and the mainnet
build, with `VITE_WARREN_TWIN_URL=https://warren-bbn.pages.dev/`, at
https://mainnet.warren-bbn.pages.dev.

The Onyx build says in its top bar that the world there runs the code of
commit `3b45dfc` (a package cannot be replaced at its path, so the freeze
pass made after Onyx's launch goes to mainnet only). The world on Onyx
sends no `progress` in `PlayerJSON`; the client reads that field as
optional.

Dev builds also accept `?net=local`, `?net=onyx` or `?net=mainnet`. Production builds carry a
Content-Security-Policy `<meta>` whose `connect-src` is the RPC origin (plus
the network's indexer), with Trusted Types required; if you proxy the RPC, set
`VITE_RPC_URL` to the proxy. The build also writes `dist/_headers`
(Netlify / Cloudflare Pages format): the same CSP as a header with
`frame-ancestors 'none'`, `X-Frame-Options: DENY`, `nosniff`,
`Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy: same-origin`
and a `Permissions-Policy`. Other hosts should send those headers
themselves; `vite preview` sends them, for the network named by its own
`VITE_WARREN_NETWORK` (Onyx when unset), so preview a mainnet build with
`VITE_WARREN_NETWORK=mainnet`. Inside another page's frame the app
stays look-only.
`npm run build` (with `VITE_WARREN_NETWORK` set) fails when the first paint
grows past 160 KB of gzipped JS or the lazily loaded play chunk past 130 KB.

## Build for the sandbox

The Warren sandbox ([`tools/sandbox`](../tools/sandbox/README.md)) is a
throwaway gnodev with the Warren launched on it, run by Warren's team: not a
Gno.land network and not a testnet. It is wiped every night, runs no gnoweb
and no indexer, has its own faucet, and lists a room as soon as the
Workshop's code check finds no errors in it. It is hosted wherever its
operator puts it, so the build takes its address:

```sh
VITE_WARREN_NETWORK=sandbox VITE_RPC_URL=https://<the sandbox> npm run build -w @warren/web
```

A sandbox build without `VITE_RPC_URL` (an absolute `http(s)` address)
fails. The sandbox must list the client's origin in its
`SANDBOX_FAUCET_ORIGINS`, or its faucet answers the page nothing (the
browser blocks the answer). Its chain id changes at every start and every
nightly wipe, so the build holds none: before the app starts, the page reads
`<VITE_RPC_URL>/health` and keeps the chain id it names for the page's life.
Until the sandbox answers that it is up, the page shows a plain notice
("The sandbox cannot be reached", or "is being reset") with a Try again
button, and tries again by itself.

On a sandbox build:

- a strip under the top bar says the chain is wiped nightly and when next
  (from `/health`); "being reset" while `/health` says so or the RPC answers
  503; and, once it runs another chain than the page booted on, "The
  sandbox was reset. Reload to play on the new chain." with a Reload
  button. It reads `/health` every minute, every 10 s during a reset;
- Play offers the throwaway key only (Adena would need the sandbox added as
  a network of its own, with a new chain id every night), and its funding
  step has one button that asks the sandbox's faucet (`POST /faucet`) for a
  drip and shows its answer. The key is kept per chain id, so after a wipe
  the page offers a new key by itself;
- no gnoweb link is shown anywhere (room code, ghost pages, journeys,
  accounts);
- the Workshop puts a room under the signer's own address,
  `gno.land/r/<address>/…`, the only namespace the sandbox takes, and
  states its gas cap (500,000,000 a transaction).

To try one against a local sandbox:

```sh
SANDBOX_STATE_DIR=/tmp/sbx SANDBOX_LISTEN=127.0.0.1:18431 SANDBOX_RPC_PORT=28431 \
  SANDBOX_FAUCET_ORIGINS=http://127.0.0.1:5431 node tools/sandbox/sandbox.ts
# another terminal, once it says "seeded 7 rooms"
cd web
VITE_WARREN_NETWORK=sandbox VITE_RPC_URL=http://127.0.0.1:18431 npx vite build --outDir /tmp/sbx-web
VITE_WARREN_NETWORK=sandbox VITE_RPC_URL=http://127.0.0.1:18431 WARREN_APP_PORT=5431 npx vite preview --outDir /tmp/sbx-web
# → http://127.0.0.1:5431 (vite preview sends the CSP for the network in its own environment)
```

## The session model

Ghosts need nothing: rooms, the map and profiles are read-only queries.

To play, **Play** offers three ways in:

- **Connect Adena** (recommended). Warren connects (`AddEstablish`), puts Adena
  on its network (`SwitchNetwork`, `AddNetwork` if Adena lacks it), and opens
  **Join**. The Join dialog shows what joining costs before anything is
  signed (the storage deposit, refunded when you leave, plus gas), then asks
  Adena for **one approval** of a single transaction holding `Join(name)` and
  `/auth.m_create_session`. The session key is made in this browser and kept
  encrypted in IndexedDB (aside while the grant is out, as this browser's
  session once it lands; this is no protection against anyone who can copy
  the browser profile or run code in the page, see
  `docs/design-web.md` §4.2), and can
  only call the world realm (`allow_paths: ["vm/exec:gno.land/r/nym-warren001/world/v1"]`),
  spend at most a daily allowance (default 5 GNOT, refilled every 86400 s)
  and stops at its expiry (default 7 days). From then on commands are signed
  by the session key: no pop-ups.
- **Play on testnet without a wallet** (a burner). A throwaway key made in
  this browser, funded from the faucet (or from `test1` locally). It signs
  everything itself. Its 24 words can be revealed in the session panel.
- **Keep looking around**.

Every command is simulated first (free, so refusals cost nothing; the
simulation is unsigned, so a node can never broadcast it; a Workshop deploy
is the one signed simulation, below), then signed with
gas at the simulated amount × 1.2 + 500k and `max_deposit: "500000ugnot"`,
and never at a fee over 0.25 GNOT (a session command) or when the chain's gas
price is over 10× its floor; the terminal prints what the world said and a
receipt (time, fee, bytes stored, and `main key` when Adena signed it). A
command whose answer is lost reads `sent · unconfirmed` and the terminal
keeps looking for it for two minutes; it is never reported as not sent.

A line that looks like a recovery phrase (12 or more BIP-39 words in a row)
or a raw private key (64 hex digits) is refused at the prompt: never sent,
echoed or kept in history.

Some things a session key must not do, and the world refuses them from one:
`give` and `drop`, tipping and leaving go to Adena for an approval each, and
the terminal says so first: *Needs your wallet: give and drop need your main key: a session key
could give away what you hold.*

The top bar's chip shows the session: `● 4.63 GNOT left today · 6d 23h`
(gold when low, ember when it cannot play). It opens the session panel:
what is left, when it refills and expires, the raw grant as the chain holds
it, **Renew** (a new key and limits; the old one is revoked in the same
approval, together with any other live session of this world, such as one
whose key another browser holds or this one lost), **Revoke** (one approval;
*Revoke all (n)* when the chain holds sessions of this world this browser has
no key for), wallet mode (Adena approves every command), **Disconnect** (keeps
the key here unless *Also revoke* landed) and **Leave the Warren**.

When the session expires, is revoked elsewhere, or runs out, commands stop
with a plain message and a **Renew** link: Warren never quietly falls back to
asking Adena for every command. If Adena cannot make sessions, Join takes two
approvals and Warren switches to wallet mode.

## Build a room: the Workshop

`/build` holds the Workshop: pick a template (Door, Container, Dialogue,
Riddle, Item gate, Per-player lock, Scenery), name the room, edit its one
`.gno` file (`gnomod.toml` is written for you), sketch its scene, and read
what the room lint finds: what the chain, the world, the kit and the
templates would refuse or quietly get wrong, each with the rule it comes from
and the line. Then deploy it with the connected key: the burner simulates the
deploy (signed: the chain prices new code only for a signed transaction) and
shows its gas, fee, storage and deposit cap before it signs; Adena (v1.24+)
shows the fee in its own window. The package's files go out sorted by name,
as the chain requires (Adena signs them in the order it gets them). Or
deploy with gnokey: both files and both commands (`-simulate only` first)
have copy buttons, filled with the real path and the simulated numbers.
The page then watches the package
(`vm/qpkgmeta_json`: submitted, in review, live, dropped), links to the
network's review board, and once the room is listed offers a way in from the
Portal Hall. A resubmission of the exact same bytes gets a trailing
`// resubmitted N` (a network that parks packages drops identical ones), and
the page says so. Room pages run the same lint on a room's deployed code.

Locally the Workshop deploys at once (gnodev's policy is permissionless);
rooms with code stay unlisted until the stewards list them:

```sh
gnokey maketx call -pkgpath gno.land/r/nym-warren001/stewards/v1 -func Propose \
  -args list -args <slug> -args "read and listed" -max-deposit 3000000ugnot \
  -gas-fee 1000000ugnot -gas-wanted 60000000 -broadcast -chainid dev -remote 127.0.0.1:26657 test1
```

## Tests

```sh
VITE_WARREN_NETWORK=mainnet npm run build -w @warren/web   # type check, build, size budgets
npm test -w @warren/web          # vitest: parsing, routing, the session manager, Adena adapter, errors, the Workshop
npm run lint -w @warren/web      # eslint (strict, type-checked), tsc, and a check for HTML sinks
npm run e2e -w @warren/web       # Playwright against a fresh gnodev (started and stopped by the run)
```

The e2e run starts gnodev on `WARREN_E2E_RPC_PORT` / `WARREN_E2E_WEB_PORT`
(default 29757 / 9788) and the app on `WARREN_APP_PORT` (5181), plus the
same app with a ghost-trial account on `WARREN_TRIAL_APP_PORT` (5191, which
must be free: that server is never reused), launches and
seeds the world as `node:dev` does (about a minute), and runs headless
Chromium:

- `landing.spec.ts`: the front page and its dig, walking in from it as a
  ghost, `/play` going to the spawn, the lever's preview, the lantern in the
  tunnel, reduced motion, a phone's width, the brand sheet, keyboard order.
- `howitworks.spec.ts`, `builders.spec.ts`, `agents.spec.ts`: the brand's
  other pages, each with a phone's width and accessibility; `/builders`
  reads the rooms already built from the chain.
- `chunks.spec.ts`: a page whose chunk fails once opens by asking again; one
  whose chunk never comes reloads once, then says so.
- `visitor.spec.ts`: a first visitor's minute on each kind of build: a
  network without the world, mainnet with its testnet twin, the Onyx
  build's note of the code it runs, the Threshold's panel, the session chip
  at every width, the Warden's options as buttons.
- `ghost.spec.ts`: landing in the spawn (the commons) from `/play`, walking, ghost
  commands, unlisted rooms, hostile text, the rooms' narration, scene parity,
  the map, a journey with a lift, accessibility.
- `session.spec.ts`: the Adena path with `window.adena` played by a local key
  (`e2e/support/adena-mock.ts`, which behaves as Adena v1.24.0's source
  reads: its response shapes, broadcast with `broadcast_tx_sync`, hex hashes
  with no height, its error text, and a transaction of session messages
  only signed unsimulated at the gas and fee the page passes, or at
  2,000,000,000 gas for 0.1 GNOT when it passes none, which the chain
  refuses): connect (add and switch network), Join and grant in one
  approval, session play with no further approvals, a room verb, `drop`
  through Adena, the deposit cap, a session revoked elsewhere and renewed,
  an expired session, revoke, an Adena too old for sessions, an Adena that
  takes Join and the grant only apart (two approvals), an account that has
  never signed (no public key: an estimate, then a revoke at the page's
  fallback gas), an Adena that knows the chain at its own endpoint (no
  notice) and is moved to another network, Disconnect with the revoke, and
  axe on the play dialogs.
- `burner.spec.ts`: instant play, funded from `test1`.
- `play.spec.ts`: the pipeline with the dev mock wallet (gnokey as a seeded
  player), the world's did-you-mean refusal, and two players in the commons:
  one hears the other's wish live as the room's narration, and nobody hears
  their own.
- `hardening.spec.ts`: a hostile test room (`e2e/realms/liar`): an exit
  named `clear` walked by its doorway and its token, the room's panics dressed
  as the world's and the chain's words shown as the room's with nothing to
  click, its narration dressed as a player's speech, a solve and a title
  shown as the room's; a recovery phrase and a raw key refused at the
  prompt; Tab leaving the prompt; the app inside a frame (look-only).
- `workshop.spec.ts`: the Workshop end to end: a template, the check (and
  a broken line it names), the scene sketch, a burner connected for building
  and funded from `test1`, the simulated cost, the deploy, the room live and
  owned on chain, the stewards' listing, the Dig from the Portal Hall, and
  the room page's code check; then all seven templates deployed from the
  page with a burner, the default (Door, "cellar") first, each registering;
  the default template deployed with gnokey from the files and commands the
  page shows; then the default template deployed through Adena (the
  stand-in), its files signed in name order.
- `shots.spec.ts`, `play-shots.spec.ts`: screenshots at 1280 and 390 wide,
  only when `WARREN_SHOTS_DIR` is set.
- `trial.spec.ts`: the ghost trial, on a second dev server on
  `WARREN_TRIAL_APP_PORT` (default 5191) built with a trial account that the
  seeded chain funds (`e2e/support/trial.ts`): the Warden's reply under the
  label, a conversation and the floor carried from command to command, the
  guest walking to the ghost, the library's ladder stopping it in the room's
  words, the label on a 390-wide phone, the cap of 20, the nudge with the RPC
  blocked, simulations refused,
  or the account short of funds or missing, and nothing simulated by the app
  every other spec runs, which has no trial account.

If a node already answers on the e2e port, the run reuses it and needs
`WARREN_KEYS_DIR` pointing at its keys (from `npm run node:dev`). No test or
script ever broadcasts to Onyx or mainnet.
