# @warren/guestpass

A guest pass lets someone with no wallet and no GNOT play the Warren
(`gno.land/r/nym-warren001/world/v1`) on the team's money.

The team owns a pool of accounts, all derived from one mnemonic (the
*sponsor*). To lend a pass, a pool account joins the world as a guest player
and grants the visitor's key a session. That session can call only the world.
It can spend a fixed amount at most, fees and storage deposits together, and
the amount never refills. It stops at a fixed chain time. When the pass ends,
the account revokes every session it holds and leaves the world. The next
guest gets the same account as a new player.

**Team-funded play is not usage.** The team pays for every transaction a pool
account signs. The pool publishes its addresses (`GET /v1/pool`, or the file
`GUESTPASS_LIST` names), so that anyone counting players or transactions can
leave them out. Every transaction the pool signs carries the memo
`warren guest pass (team-funded)`.

There are two ways to hand out passes:

- **The minting tool** (`node tools/guestpass/mint.mts`) lends *n* passes and
  prints each one, once, as a code or a link. The code holds the session key.
  Give each code to one person, in private (for example, a judge).
- **The dispenser** (`warren-guestpass serve`) is an HTTP service. A browser
  makes its own key, sends only the public key, and gets a pass back. No
  secret crosses the wire. Each client gets one pass per 6 hours and holds
  one at a time. The dispenser stops lending when the pool's money falls
  below a floor.

The web client cannot use a pass yet. [Web client (phase two)](#web-client-phase-two-not-built)
says what it has to do.

```
sponsor mnemonic (file, mode 600)
  account 0  treasury: the operator funds it; it tops accounts up by bank send
  account 1..n  pool accounts: each lends one pass at a time

lend (one transaction, signed by the pool account)
  [revoke every session] [Leave] Join(guest-xxxxxx) create_session(guest key, cap, never refills, expires)
release (one transaction)
  revoke every session, Leave   (Leave refunds the player's deposits)
```

## What a guest key can and cannot do

The integration suite measured these refusals on gnodev v1.8.1 with the Warren
launched ([Tests](#tests)).

| The guest key tries | What happens | Cost to the pool |
| --- | --- | --- |
| Any world command (`Do`) | Runs. Fees and storage deposits come out of the pass's allowance. | up to the cap |
| `drop`, `give`, `Leave`, `Join`, `Dig`, `DeclareResident`, `ClaimTips`, `TransferRoom`, `SetOpen`, `Tip` with coins | The world refuses: `warren: a session key cannot do this; sign with your main key` | 0 (refused at simulation) |
| A bank send (to anyone, the guest key included), a call to any other realm | The chain refuses before execution: `not permitted by session AllowPaths [vm/exec:gno.land/r/nym-warren001/world/v1]` | 0 |
| Create a session, revoke sessions | The chain refuses: `cannot be signed by a session (privilege escalation)` | 0 |
| Spend past the cap | `session spend limit would be exceeded` | 0 |
| Play after expiry | `session expired: expires_at=..., block_time=...` | 0 |
| Play with an earlier guest's key after the account was recycled | `unknown session` | 0 |
| `Flag` a room | **Allowed** (see [Limits](#limits-stated-plainly)) | the command's fee |
| Hand-sign a command with a large `max_deposit` into a room that charges for storage | **Allowed** up to the cap (see [Limits](#limits-stated-plainly)) | up to the cap |

## Two kinds of pass

| | `full` | `staged` (dispenser default) |
| --- | --- | --- |
| Starts in | the Commons, as a new player | the Library, holding the feather and the lens |
| Cap (`GUESTPASS_CAP_UGNOT`) | 1.2 GNOT | 0.4 GNOT |
| Reserve beyond the cap (`GUESTPASS_RESERVE_UGNOT`) | 0.4 GNOT | 1.0 GNOT |
| Star Chart from the start, measured | 17 commands, 0.839 to 0.910 GNOT of allowance | 5 commands, 0.230 to 0.257 GNOT |

**Why 1.2 GNOT for `full`.** Most of the cost of a Star Chart run is storage
deposit, not fees. On this tree, the 17-command route used between 0.839 and
0.910 GNOT of allowance (three suite runs and one probe). The research
verifier's runs used 0.797 (11 commands, the shortest route), 0.928 (16) and
0.978 (20). On Onyx, with the older world code, the tour's 17 session-key
commands paid 0.250 GNOT in fees and 0.895 in deposits, 1.145 GNOT in all
(the root README's tour table). A cap of 1.2 GNOT covers all of these. It does not cover
much wandering on top, and that is intended.

**Why `staged` is the dispenser's default.** Before a staged account is
lent, the sponsor key plays the first nine commands itself (`s`, `e`,
`read riddle`, `answer star`, `w`, `w`, `assemble lens`, `e`, `e`). The guest
then starts in the Library with the lens. The rest of the quest costs about
a quarter as much, so the cap can be 0.4 GNOT. A pass that is abused loses
at most 0.4 GNOT, not 1.2. The burn per pass is about the same or lower,
because Leave refunds most of the staging cost (the deposits). The
dispenser keeps `GUESTPASS_PREPARED` accounts (default 2) staged and waiting.

**Why the reserve.** An account is topped up to cap + reserve before each
lend. The reserve pays for what the pool spends: the Join deposit (0.25
GNOT, refunded on Leave), the staging (0.786 to 0.842 GNOT in fees and
deposits, mostly deposit), and the lend and release fees.

## Safety model

- **The sponsor key never leaves its file.** `GUESTPASS_SPONSOR_FILE` names a
  file holding a BIP-39 mnemonic. The service refuses to read it unless it is
  a regular file with mode 600 or stricter (`run chmod 600`). No error
  message, log line, state file or output ever contains the words. `init`
  writes a new file with mode 600 and refuses to overwrite one.
- **The dispenser never sees a guest's secret.** The browser makes the
  session key and sends the 33-byte public key. The pool grants that key and
  returns a public `Pass` and a return token. The state keeps a SHA-256 of
  the token, never the token itself.
- **Minted codes are printed once.** A code is the session key. It is shown
  on the terminal (or written to a new file with mode 600, `--out`) and is
  stored nowhere else.
- **A key is never granted twice.** Every session address the pool has ever
  granted stays in the state file. A reused key is refused with `key-used`.
- **Clients are not stored as addresses.** A client is its IP address (an
  IPv6 address by its /64). The pool keeps only an HMAC of it, under a salt
  in the state file. Logs show the route, the status and 8 characters of
  that HMAC: no address, no body, no token.
- **One process per pool.** The state file is written atomically (mode 600)
  under a lock file. A second process on the same pool refuses to start. An
  interrupted step leaves its account marked `dirty`, and the next sweep
  releases it.
- **The money is bounded at every level.** The floor (`GUESTPASS_FLOOR_UGNOT`,
  default 5 GNOT) stops lending when the treasury plus the accounts hold less.
  The daily budget (`GUESTPASS_DAILY_BURN_UGNOT`, default 25 GNOT) counts
  today's burn plus the cap of every live pass. There is also a daily pass
  count (`GUESTPASS_DAILY_PASSES`, default 40). A single pool transaction
  refuses to pay more than 0.2 GNOT in fees. `serve` exits with code 3 when
  the pool starts below its floor.

## Limits, stated plainly

- **A guest can Flag a room.** The world lets a session key flag
  (`build.gno`, `Flag`), and keeps one flag per account for good. The pool
  cannot take a flag back. This is handled in two ways. The rule: the
  dispenser's watcher sees any pool account's `Flag`, ends that pass at once
  and bans its client for 7 days (`GUESTPASS_BAN`). The stated limit: each
  pool account can leave at most one flag per room, ever, and the published
  list ties every flag to the pool. A web client should also hide Flag from
  guests ([phase two](#web-client-phase-two-not-built)).
- **A guest sets max_deposit.** The client always sends `500000ugnot`, so a
  command that would store more is refused at simulation. Someone who signs
  by hand can set any `max_deposit`. A room that charges visitors for
  storage can then keep up to the whole remaining cap in one command. The
  bound is the cap: the session's spend limit covers deposits. Measured with
  the e2e hog room, a hand-signed `hoard` stored about 10 KB (a 1.007 to
  1.038 GNOT deposit, in three runs) and left the session at 1.205 to 1.241 of
  its 1.5 GNOT cap. The watcher ends a pass
  as soon as it pays any storage deposit to a realm other than the world
  (`GUESTPASS_FOREIGN_DEPOSIT_UGNOT`, default 0), and bans the client. The
  watcher acts after the transaction lands, so the loss is one command, at
  most the cap. With `staged` passes that is 0.4 GNOT.
- **Guest names are not reserved.** A pool account joins as `guest-` plus
  six random characters, and anyone can join under a name like that. Tell a
  guest by its account: the published list holds every pool account and
  every name each one used, with the heights where it joined and left.
- **Codes are bearer keys.** Whoever holds a minted code plays the pass until
  it expires, runs out or is released. Release it early with
  `warren-guestpass release <n>`.
- **A client is an IP address.** Several people behind one address share one
  pass every 6 hours, and one person with many addresses can get many passes.
  The daily caps and the floor bound the total. No human check is built.
- **Sessions outlive Leave, and expired sessions still fill an account's 16
  slots.** That is why every lend and every release revokes all of the
  account's sessions in the same transaction, and why the sweeper releases
  idle accounts that hold any session. On a chain whose build lacks
  `/auth.m_revoke_all_sessions`, set `GUESTPASS_REVOKE=each` to revoke them
  one by one (tested on gnodev with 16 at once).
- **Only gnodev is measured.** Nothing here has been run against Onyx or
  mainnet. The world functions the pool calls (`Join`, `Do`, `Flag`, `Leave`,
  `PlayerJSON`), the session gate and the Library, Tinker and Observatory
  rooms were read on Onyx (read-only `vm/qfile`) and match this tree. Whether
  Onyx's chain build has `/auth.m_revoke_all_sessions` was not checked.

## Setup

Node 22.18 or later. From the repository root run `npm ci`, then use
`node services/guestpass/src/cli.ts <command>` (or `npm run guestpass -w
@warren/guestpass -- <command>`).

| Command | What it does |
| --- | --- |
| `init` | Writes a new sponsor file (mode 600) and prints the treasury address to fund and the pool addresses to publish. |
| `addresses` | Prints the public pool list and writes it to `GUESTPASS_LIST`. |
| `status` | Shows the float, the burn, and every account with its lease. |
| `mint <n> [--app <url>] [--out <file>]` | Lends *n* passes now and prints each code (or link) once. Same as `node tools/guestpass/mint.mts`. |
| `serve` | Runs the dispenser: HTTP API, sweeper every 30 s, watcher. |
| `sweep` | Runs the sweeper once: releases expired, spent or broken passes, revokes stray sessions, stages accounts. |
| `release <n\|all>` | Ends account *n*'s pass now (or every pass). |
| `close [--drain]` | Releases every account. `--drain` also sends what each account holds back to the treasury. |

### Local gnodev

```sh
node web/e2e/support/dev-node.ts          # a gnodev with the Warren launched and seeded (RPC port 29557)
export GUESTPASS_NETWORK=local GUESTPASS_RPC=http://127.0.0.1:29557
export GUESTPASS_SPONSOR_FILE=$HOME/guestpass/local.mnemonic GUESTPASS_STATE=$HOME/guestpass/local.state.json
node services/guestpass/src/cli.ts init    # then send the printed treasury GNOT from gnodev's test1
node services/guestpass/src/cli.ts mint 1 --kind full --app http://127.0.0.1:5173/
```

### Onyx and mainnet (not run)

1. `init` on the machine that will run the service. Back up the sponsor file
   offline. It controls every pool account.
2. From your own wallet, send the treasury what the pool needs: about
   (cap + reserve) × `GUESTPASS_ACCOUNTS`, plus the floor. With the defaults
   that is 14 GNOT for 10 staged accounts, or 16 GNOT for 10 full ones, plus
   5 GNOT.
3. Publish the pool list (`addresses`) wherever usage is counted, and give
   it to the web client ([phase two](#web-client-phase-two-not-built)).
4. Set `GUESTPASS_NETWORK=onyx` or `mainnet` (the chain id and the indexer
   follow), `GUESTPASS_STATE` and `GUESTPASS_LIST`. Run `serve` behind a
   proxy you control, with `GUESTPASS_TRUST_HEADER` set to the header that
   proxy writes the client's address into (for example `cf-connecting-ip`),
   and `GUESTPASS_ALLOW_ORIGIN` set to the web client's origin.
5. To stop: stop `serve`, then `close --drain`, then send the treasury's
   balance back with your own tools.

Mainnet gas prices and storage costs were not measured. Check `status` after
the first few passes and adjust the caps.

## Dispenser API

| Route | Body | Answer |
| --- | --- | --- |
| `POST /v1/pass` | `{"pub": "<base64 of a 33-byte compressed secp256k1 public key>"}` | `201 {"pass": Pass, "returnToken": "..."}` |
| `POST /v1/return` | `{"id": "<pass id>", "token": "<return token>"}` | `200 {"returned": true, "burnUgnot": "..."}` |
| `GET /v1/status` | | float, floor, burn (total, today, per pass), passes out. The same answer is reused for 10 s. |
| `GET /v1/pool` | | the public pool list: treasury, accounts, every guest name with its join and leave heights |

`Pass` is `{version, id, chainId, world, master, name, session, spendLimit,
expiresAt, kind, start, memo}`. `master` is the pool account: it is the
caller of every command, and the session signer's `master`. `expiresAt` is in
chain time (unix seconds). Refusals are `{"error": code, "message": text}`:
`bad-key` 400, `banned` and `bad-token` 403, `not-found` 404, `key-used` and
`busy` 409, `rate-limited` and `has-pass` 429, `daily-limit`, `below-floor`,
`pool-empty` and `chain` 503. A 429 or 503 carries `Retry-After`. A body must
be JSON (else 415) of at most 2048 bytes (else 413).

## Configuration

Every amount is in ugnot (1 GNOT = 1,000,000 ugnot). Durations take `90s`,
`30m`, `2h` or `3d`. `mint` also takes `--kind`, `--cap-ugnot`, `--ttl`,
`--accounts`, `--rpc`, `--chain-id`, `--state` and `--sponsor-file`.

| Variable | Default | Meaning |
| --- | --- | --- |
| `GUESTPASS_NETWORK` | `local` | `local`, `onyx` or `mainnet`: the RPC, chain id and indexer |
| `GUESTPASS_RPC`, `GUESTPASS_CHAIN_ID`, `GUESTPASS_INDEXER`, `GUESTPASS_WORLD` | from the network | override them |
| `GUESTPASS_SPONSOR_FILE` | (required) | the mnemonic file, mode 600 |
| `GUESTPASS_STATE` | (required) | the pool's state file |
| `GUESTPASS_LIST` | none | where the public pool list is written |
| `GUESTPASS_KIND` | `staged` | `full` or `staged` |
| `GUESTPASS_ACCOUNTS` | 10 | pool accounts 1..n (at most 64) |
| `GUESTPASS_CAP_UGNOT` | 1200000 full, 400000 staged | a pass's lifetime spend limit |
| `GUESTPASS_RESERVE_UGNOT` | 400000 full, 1000000 staged | topped up beyond the cap |
| `GUESTPASS_TTL` | `2h` | how long a pass lives |
| `GUESTPASS_FLOOR_UGNOT` | 5000000 | no lending below this float |
| `GUESTPASS_DAILY_PASSES` | 40 | passes per UTC day |
| `GUESTPASS_DAILY_BURN_UGNOT` | 25000000 | today's burn plus live caps may not pass this |
| `GUESTPASS_PREPARED` | 2 | staged accounts kept waiting |
| `GUESTPASS_PER_CLIENT` | `6h` | one pass per client per this long |
| `GUESTPASS_BAN` | `7d` | how long a client is refused after a flag or a foreign deposit |
| `GUESTPASS_FOREIGN_DEPOSIT_UGNOT` | 0 | storage paid outside the world above this ends the pass |
| `GUESTPASS_MIN_LEFT_UGNOT` | 15000 | a pass with less allowance left is released |
| `GUESTPASS_REVOKE` | `all` | `each` revokes sessions one by one |
| `GUESTPASS_HOST`, `GUESTPASS_PORT` | `127.0.0.1`, 5207 | where `serve` listens |
| `GUESTPASS_ALLOW_ORIGIN` | none | the web client's origin, for CORS |
| `GUESTPASS_TRUST_HEADER` | none | a proxy header holding the client's address |
| `GUESTPASS_SWEEP` | `30s` | how often `serve` sweeps |

## Costs measured on gnodev

These come from gnodev v1.8.1 on this tree, from three runs of the integration
suite (2026-12-14) and one probe. Numbers vary between runs because the
world's stored state grows.

| What | Measured |
| --- | --- |
| Full pass, Star Chart from the Commons (17 commands) | allowance used 0.839 to 0.910 GNOT (in the suite: fees 0.244, deposits 0.595 to 0.627) |
| Staged pass, rest of the Star Chart (5 commands) | allowance used 0.230 to 0.257 GNOT |
| Staging an account (Join and 9 commands by the sponsor key, probe) | 0.786 to 0.842 GNOT in fees and deposits, mostly deposit |
| Burn per full pass (lend to release, after Leave's refund) | 0.269 to 0.350 GNOT |
| Burn per staged pass, staging included | 0.230 to 0.310 GNOT |
| Ten full passes at once (170 commands) | all finished in 5.2 to 8.3 s; burn 2.74 to 2.98 GNOT; at most 8.55 GNOT drawn at once; the float fell by exactly the burn |
| Most gas in one guest command | 15,971,176 (under the 20M limit) |
| Most deposit in one guest command | 0.177 GNOT (under the client's 0.3 GNOT confirm) |
| Lend (Join and two grants, probe) | 10.2M gas, 0.013 GNOT fee, 0.25 GNOT deposit |
| Release (revoke all + Leave, probe) | 9.67M gas, 0.012 GNOT fee, 0.62 GNOT refunded |
| Treasury top-up (bank send) | 1.24M gas, 0.002 GNOT fee |

## Web client (phase two, not built)

The web client lives in `web/`, which this package does not change. To play
with a pass it needs the following.

**Two ways in.** A link `<app>/#guestpass=wgp1.<chainId>.<master>.<key>`
from the minting tool. Or a "Play as a guest" button that calls the
dispenser (`VITE_GUESTPASS_URL`). For the button, the browser makes a session
key, `POST`s `{"pub": base64(pub)}` to `/v1/pass`, and keeps the returned
`pass` and `returnToken`.

**On a link.** Read the fragment with `parsePassCode` (from `src/codes.ts`,
or the same format: 43 base64url characters of private key). Remove it from
the address bar with `history.replaceState` before anything else runs. Check
the pass on chain with `rpc.session(master, keyAddress)`: `allow_paths` must
be exactly `[vm/exec:<world>]`, `spend_period` 0, not expired, and the chain
id must match the client's network. Refuse the pass otherwise.

**What it stores.** The session key in the existing vault
(`saveSession(chainId, master, key, grant)`), with a `guest` marker and the
pass (`id`, `expiresAt`, `spendLimit`, and `returnToken` when there is one).
It stores no wallet and no master key.

**What it shows.** A "Guest pass (team-funded)" badge, the allowance left
and the expiry, the start room, and a "Return pass" button (`POST
/v1/return`). Give, drop, Tip, Leave, Flag and every building verb are hidden
or refused with "join with your own wallet to do this". Every guest command
carries the memo `warren guest pass (team-funded)`.

**Deposits.** For a guest, refuse any command whose simulation pays storage
to a realm other than the world, and send a smaller `max_deposit` than
`500000ugnot`. This needs a `maxDeposit` option in
`packages/session-signer`'s `sessionSigner`.

**Labels.** The client marks a player as a guest only if its address is in
the published pool list, never by its name.

## Tests

```sh
npm test -w @warren/guestpass                 # unit tests: an in-memory chain, no network
npm run lint -w @warren/guestpass             # eslint and tsc

node web/e2e/support/dev-node.ts              # in another terminal: gnodev with the Warren launched
WARREN_RPC=http://127.0.0.1:29557 npm run test:integration -w @warren/guestpass
```

The integration suite refuses any RPC that is not on localhost. Each block
uses a fresh sponsor that test1 funds. It covers:

- the minting tool, with a pass played from its code alone
- the Star Chart with a dispensed full pass and with a staged pass
- every main-key verb the world refuses, and every message the chain refuses
- the cap, expiry and return
- recycling an account: the old guest's key and a stray session are dead
- 16 expired sessions freed by the sweeper, and 16 revoked one by one
- the watcher: it leaves an honest pass alone, and ends a pass on a flag and on a deposit paid elsewhere
- ten passes at once, with the books balanced against the chain
- `close --drain`, the floor, and `serve` refusing to start below the floor

`GUESTPASS_EVIDENCE=<file>` writes every measured number as JSON.
