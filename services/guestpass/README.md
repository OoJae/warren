# @warren/guestpass

A guest pass lets someone with no wallet and no GNOT try the Warren
(`gno.land/r/nym-warren001/world/v1`) on the team's money, **on the Onyx test
network only**.

**Guest play is not usage, and this is not for mainnet.** The team funds every
account in the pool and pays for every transaction a pool account signs, so a
guest pass player is not a user. The pool publishes its addresses
(`GET /v1/pool`, or the file `GUESTPASS_LIST` names) so that anyone counting
users, players or transactions can leave them out, and every transaction the
pool signs carries the memo `warren guest pass (team-funded)`. Nothing here is
pointed at mainnet: there is no mainnet preset, and the service refuses
mainnet's chain id (`gnoland-1`) unless `GUESTPASS_ALLOW_MAINNET=1` is set on
purpose. The team does not set it.

The team owns a pool of accounts, all derived from one mnemonic (the
*sponsor*). To lend a pass, a pool account joins the world as a guest player
and grants the visitor's key a session. That session can call only the world.
It can spend a fixed amount at most, fees and storage deposits together, and
the amount never refills. It stops at a fixed chain time. When the pass ends,
the account revokes every session it holds and leaves the world. The next
guest gets the same account as a new player.

There are two ways to hand out passes:

- **The minting tool** (`node tools/guestpass/mint.mts`) lends *n* passes and
  prints each one, once, as a code or a link. The code holds the session key.
  Label each pass and give it to one person, in private.
- **The dispenser** (`warren-guestpass serve`) is an HTTP service. A browser
  makes its own key, sends only the public key, and gets a pass back. No
  secret crosses the wire. Each client gets one pass per 6 hours and holds
  one at a time, however many requests it sends at once. The dispenser stops
  lending when the pool's money falls below a floor, and while its watcher is
  behind the chain.

**How it is used now.** The team hands out minted passes only: private and
labelled, one per person. The dispenser is not run as a public service.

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

The integration suite measured these on gnodev v1.8.1 with the Warren
launched ([Tests](#tests)).

| The guest key tries | What happens | Cost to the pool |
| --- | --- | --- |
| Any world command (`Do`) | Runs. Fees and storage deposits come out of the pass's allowance. | up to the cap |
| `drop`, `give`, `Leave`, `Join`, `Dig`, `DeclareResident`, `ClaimTips`, `TransferRoom`, `SetOpen`, `Tip` with coins | The world refuses: `warren: a session key cannot do this; sign with your main key` | 0 through the client (refused at simulation). A hand-signed broadcast lands, fails and pays its fee, counted against the cap (measured: a `Leave` paid its 20,000 ugnot fee, and `spend_used` rose by the same). |
| A bank send (to anyone, the guest key included), a call to any other realm | The chain refuses before execution: `not permitted by session AllowPaths [vm/exec:gno.land/r/nym-warren001/world/v1]` | 0 |
| Create a session, revoke sessions | The chain refuses: `cannot be signed by a session (privilege escalation)` | 0 |
| Spend past the cap | `session spend limit would be exceeded` | 0 |
| Play after expiry | `session expired: expires_at=..., block_time=...` | 0 |
| Play with an earlier guest's key after the account was recycled | `unknown session` | 0 |
| `Flag` a room | **Allowed** (see [Limits](#limits-stated-plainly)) | the command's fee |
| Hand-sign a command with a large `max_deposit` into a room that charges for storage | **Allowed** up to the cap (see [Limits](#limits-stated-plainly)) | up to the cap |

The allowance counts fees and deposits as they are paid. When a command frees
storage (a room's log dropping old lines), the deposit refund goes to the
pool account and `spend_used` does not go down, so the cap errs on the side of
the pool.

## Two kinds of pass

| | `full` | `staged` (dispenser default) |
| --- | --- | --- |
| Starts in | the Commons, as a new player | the Library, holding the feather and the lens |
| Cap (`GUESTPASS_CAP_UGNOT`) | 1.5 GNOT | 0.5 GNOT |
| Reserve beyond the cap (`GUESTPASS_RESERVE_UGNOT`) | 0.4 GNOT | 1.2 GNOT |
| The rest of the Star Chart, measured on gnodev | 17 commands, 0.839 to 0.929 GNOT of allowance | 5 commands, 0.230 to 0.257 GNOT |
| The same at the Onyx tour's prices | 1.145 GNOT (the tour's 17 session-key commands) | about 0.34 GNOT |

The caps are sized for Onyx, whose world stores more per step than this tree
does on gnodev. The Onyx figures come from the root README's tour table: the
tour paid 0.250 GNOT in fees and 0.895 in deposits for its 17 session-key
commands. The staged figure adds up the tour's `read atlas`, `u`,
`dial 4066 on telescope` and `examine chart`, plus a `look`.

**Why 1.5 GNOT for `full`.** Most of a Star Chart run is storage deposit, not
fees. On Onyx the run came to 1.145 GNOT, so 1.5 leaves about 0.35 GNOT for
looking around and talking. On gnodev the same route used 0.839 to 0.929.

**Why `staged` is the dispenser's default.** Before a staged account is lent,
the sponsor key plays the first nine commands itself (`s`, `e`,
`read riddle`, `answer star`, `w`, `w`, `assemble lens`, `e`, `e`). The guest
then starts in the Library with the lens, and the rest of the quest costs
about 30% as much, so the cap can be 0.5 GNOT. A pass that is abused
loses at most 0.5 GNOT, not 1.5. The burn per pass is about the same or
lower, because Leave refunds most of the staging cost (the deposits). The
dispenser keeps `GUESTPASS_PREPARED` accounts (default 2) staged and waiting.

**A staged pass is less of the game.** Its guest arrives with the Library
riddle answered and the lens made: two of the Star Chart's three puzzles were
solved by the pool, and the guest plays five commands of the third. For a
pass handed to a person, mint `--kind full`: the whole quest, from the
Commons.

**Why the reserve.** An account is topped up to cap + reserve before each
lend. The reserve pays for what the pool spends: the Join deposit (0.25 GNOT,
refunded on Leave), the staging (about 0.94 GNOT at the tour's Onyx prices,
0.786 to 0.842 on gnodev, mostly deposit), and the lend and release fees.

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
  on the terminal, or appended to a new file with mode 600 (`--out`) as soon
  as its pass is lent, and is stored nowhere else. If a later pass in the
  same run fails, the codes already lent are on the screen or in the file.
- **A key must be fresh, and is never granted twice.** A key whose address is
  already an account on chain is refused (`bad-key`) before anything is
  reserved or spent: the chain would refuse the grant ("session key address
  collides with existing account"). Every session address the pool has ever
  granted stays in the state file, and a reused key is refused (`key-used`).
- **Client limits are settled before the chain is touched.** Under one lock,
  the dispenser reserves the account for the client, stamps the client's
  last pass and counts the day's pass. Requests sent at once from one client
  get one pass between them.
- **A lend the chain refuses costs nothing.** A refused lend changes nothing
  on chain: a staged account goes back to waiting, a full one is freed at
  once. If the key was at fault (its address became an account between the
  check and the grant), the attempt still counts against the client and the
  day. If the pool or the chain was at fault, it does not, and the client may
  ask again at once.
- **Clients are pseudonymous.** A client is its IP address (an IPv6 address
  by its /64). The pool keeps only an HMAC of it, keyed by a secret derived
  from the sponsor's treasury key, so the state file alone does not give an
  address back. Whoever holds both files could recover an IPv4 client by
  trying all 2^32 addresses. Logs show the route, the status and 8 characters
  of the HMAC: no address, no body, no token.
- **One process per pool.** The state file is written atomically (mode 600)
  under a lock file. A second process on the same pool refuses to start. An
  interrupted step leaves its account marked `dirty`, and the next sweep
  releases it.
- **Staging that keeps failing stops.** A failed staging marks its account
  `dirty`, and the next sweep releases it (refunding its deposits) and tries
  again. After 3 failures in a row the account is set aside as `held`,
  staging stops, and the log says so. Run `release <n>` on the held account
  once the cause is found; staging then resumes.
- **The money is bounded at every level.** The floor (`GUESTPASS_FLOOR_UGNOT`,
  default 5 GNOT) stops lending and staging when the treasury plus the
  accounts hold less. The daily budget (`GUESTPASS_DAILY_BURN_UGNOT`, default
  25 GNOT) counts today's burn plus the cap of every live pass, and staging
  also stops when one more staging (up to the reserve) would pass it. There
  is also a daily pass count (`GUESTPASS_DAILY_PASSES`, default 40), which
  counts attempts the client caused, not only passes lent. A single pool
  transaction refuses to pay more than 0.2 GNOT in fees. `serve` exits with
  code 3 when the pool starts below its floor.
- **No pass is lent unwatched.** The dispenser refuses (`busy`) while its
  watcher has not read more than `GUESTPASS_MAX_WATCH_LAG` (default 20) of the
  chain's latest blocks, for example while the RPC or the indexer fails. If
  the watcher stops, `serve` logs it and lends nothing once it falls behind.

## Limits, stated plainly

- **A guest can Flag a room.** The world lets a session key flag
  (`build.gno`, `Flag`), and keeps one flag per account for good. The pool
  cannot take a flag back. This is handled in two ways. The rule: the
  dispenser's watcher sees any pool account's `Flag`, bans the client of the
  pass that held the account at that transaction's height for 7 days
  (`GUESTPASS_BAN`), and ends that pass if it is still live. A guest who
  flags and returns the pass at once is still the one banned, even if the
  account has gone to someone else (tested). The stated limit: each pool
  account can leave at most one flag per room, ever, and the published list
  ties every flag to the pool. A web client should also hide Flag from
  guests ([phase two](#web-client-phase-two-not-built)).
- **A guest sets max_deposit.** The client always sends `500000ugnot`, so a
  command that would store more is refused at simulation. Someone who signs
  by hand can set any `max_deposit`. A room that charges visitors for
  storage can then keep up to the whole remaining cap in one command. The
  bound is the cap: the session's spend limit covers deposits. Measured with
  the e2e hog room, a hand-signed `hoard` stored about 10 KB (a 1.007 to
  1.038 GNOT deposit) and left the session at 1.205 to 1.241 of its 1.5 GNOT
  cap. The watcher ends a pass as soon as it pays any storage deposit to a
  realm other than the world (`GUESTPASS_FOREIGN_DEPOSIT_UGNOT`, default 0),
  and bans the client. The watcher acts after a transaction lands, so before
  it reads the chain a guest can land one transaction, which can hold several
  messages (a flag on every listed room, several commands), and more
  transactions after it. The cap bounds the money: 0.5 GNOT for a `staged`
  pass, 1.5 for a `full` one.
- **An honest guest in a room that keeps its own state is ended and banned
  too.** Any deposit outside the world counts, and a listed room that stores
  state in its own realm charges its visitors exactly that. The watcher
  cannot tell such a room from a hostile one; if one is listed, raise
  `GUESTPASS_FOREIGN_DEPOSIT_UGNOT` above that room's per-command storage.
- **Pool accounts take first-solver places.** A room keeps its first ten
  solvers for good and shows them on its page. Every staged account solves
  the Library riddle and makes the Tinker's lens under a `guest-` name
  before any guest arrives, and every guest who finishes a pass takes an
  Observatory place. On a freshly seeded local world, after the suite's
  runs, `guest-` accounts held 8 of the Library's 10 places, 9 of the
  Tinker's and 9 of the Observatory's. On Onyx on 14 December 2026 each of
  those rooms had one first solver, the team's own `tourguide`, so a pool
  run there now would take the other nine places with team-funded accounts.
  Staging takes them before any guest has played; a full pass takes one only
  when its guest solves. Run staging only once real players hold those
  places.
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
- **The trusted header must be one your proxy writes.** With
  `GUESTPASS_TRUST_HEADER`, the client's address comes from that header. Use
  a single-value header your proxy overwrites, such as `cf-connecting-ip`.
  For a list such as `x-forwarded-for`, the service takes the last entry, the
  one your own proxy added; behind two proxies that is the first proxy's
  address, so use a single-value header there.
- **Sessions outlive Leave, and expired sessions still fill an account's 16
  slots.** That is why every lend and every release revokes all of the
  account's sessions in the same transaction, and why the sweeper releases
  idle accounts that hold any session. On a chain whose build lacks
  `/auth.m_revoke_all_sessions`, set `GUESTPASS_REVOKE=each` to revoke them
  one by one (tested on gnodev with 16 at once).
- **Only gnodev is measured.** Nothing here has been run against Onyx. The
  world's session gate (`core.user`), `Leave` and `PlayerJSON` on Onyx are
  identical to this tree's (read-only `vm/qfile`, 14 December 2026); `Join`,
  `Do` and `Flag` differ only by this tree's successor check. The rest of
  `world.gno` and `build.gno` differ in other places (110 and 84 changed
  lines). The Onyx costs above are the tour's, not a pass's. Whether Onyx's
  chain build has `/auth.m_revoke_all_sessions` was not checked.

## Setup

Node 22.18 or later. From the repository root run `npm ci`, then use
`node services/guestpass/src/cli.ts <command>` (or `npm run guestpass -w
@warren/guestpass -- <command>`).

| Command | What it does |
| --- | --- |
| `init` | Writes a new sponsor file (mode 600) and prints the treasury address to fund and the pool addresses to publish. |
| `addresses` | Prints the public pool list and writes it to `GUESTPASS_LIST`. |
| `status` | Shows the float, the burn, the watcher's lag, failed stagings, and every account with its lease. |
| `mint <n> [--app <url>] [--out <file>]` | Lends *n* passes now and prints each code (or link) once. Same as `node tools/guestpass/mint.mts`. |
| `serve` | Runs the dispenser: HTTP API, sweeper every 30 s, watcher. |
| `sweep` | Runs the sweeper once: releases expired, spent or broken passes, revokes stray sessions, stages accounts. |
| `release <n\|all>` | Ends account *n*'s pass now (or every pass). Releasing a `held` account lets staging resume. |
| `close [--drain]` | Releases every account. `--drain` also sends what each account holds back to the treasury. |

### Local gnodev

```sh
node web/e2e/support/dev-node.ts          # a gnodev with the Warren launched and seeded (RPC port 29557)
export GUESTPASS_NETWORK=local GUESTPASS_RPC=http://127.0.0.1:29557
export GUESTPASS_SPONSOR_FILE=$HOME/guestpass/local.mnemonic GUESTPASS_STATE=$HOME/guestpass/local.state.json
node services/guestpass/src/cli.ts init    # then send the printed treasury GNOT from gnodev's test1
node services/guestpass/src/cli.ts mint 1 --kind full --app http://127.0.0.1:5173/
```

### Onyx (not run)

1. `init` on the machine that will run the tool. Back up the sponsor file
   offline. It controls every pool account.
2. Before any pool account signs anything, add the treasury and every pool
   account to `tools/census/team-addresses.json`, and publish the pool list
   (`addresses`) wherever usage is counted. These accounts are team-funded
   and are never users.
3. From your own wallet, send the treasury what the pool needs: about
   (cap + reserve) × `GUESTPASS_ACCOUNTS`, plus the floor. With the defaults
   that is 17 GNOT for 10 staged accounts, or 19 GNOT for 10 full ones, plus
   5 GNOT.
4. Set `GUESTPASS_NETWORK=onyx` (the RPC, the chain id and the indexer
   follow), `GUESTPASS_STATE` and `GUESTPASS_LIST`. Mint passes with
   `--kind full`, label each, and hand each to one person in private.
5. To stop: `close --drain`, then send the treasury's balance back with your
   own tools.

The dispenser is not run in public. To try it, run `serve` behind a proxy you
control, with `GUESTPASS_TRUST_HEADER` set to the single-value header that
proxy writes the client's address into (for example `cf-connecting-ip`), and
`GUESTPASS_ALLOW_ORIGIN` set to the web client's origin.

Onyx gas prices and storage costs for a pass were not measured. Check
`status` after the first few passes and adjust the caps.

## Dispenser API

| Route | Body | Answer |
| --- | --- | --- |
| `POST /v1/pass` | `{"pub": "<base64 of a 33-byte compressed secp256k1 public key>"}` | `201 {"pass": Pass, "returnToken": "..."}` |
| `POST /v1/return` | `{"id": "<pass id>", "token": "<return token>"}` | `200 {"returned": true, "burnUgnot": "..."}` |
| `GET /v1/status` | | float, floor, burn (total, today, per pass), passes out, the watcher's lag. The same answer is reused for 10 s. |
| `GET /v1/pool` | | the public pool list: treasury, accounts, every guest name with its join and leave heights |

`Pass` is `{version, id, chainId, world, master, name, session, spendLimit,
expiresAt, kind, start, memo}`. `master` is the pool account: it is the
caller of every command, and the session signer's `master`. `expiresAt` is in
chain time (unix seconds). Refusals are `{"error": code, "message": text}`:
`bad-key` 400 (malformed, or the key's address is already an account),
`banned` and `bad-token` 403, `not-found` 404, `key-used` 409, `rate-limited`
and `has-pass` 429, `daily-limit`, `below-floor`, `pool-empty`, `busy` (the
watcher is behind) and `chain` 503. A 429 or 503 carries `Retry-After`. A body
must be JSON (else 415) of at most 2048 bytes (else 413). After a refusal, a
client should make a new key before it asks again.

## Configuration

Every amount is in ugnot (1 GNOT = 1,000,000 ugnot). Durations take `90s`,
`30m`, `2h` or `3d`. `mint` also takes `--kind`, `--cap-ugnot`, `--ttl`,
`--accounts`, `--rpc`, `--chain-id`, `--state` and `--sponsor-file`.

| Variable | Default | Meaning |
| --- | --- | --- |
| `GUESTPASS_NETWORK` | `local` | `local` or `onyx`: the RPC, chain id and indexer |
| `GUESTPASS_RPC`, `GUESTPASS_CHAIN_ID`, `GUESTPASS_INDEXER`, `GUESTPASS_WORLD` | from the network | override them |
| `GUESTPASS_ALLOW_MAINNET` | unset | the chain id `gnoland-1` is refused unless this is `1`; the team does not set it |
| `GUESTPASS_SPONSOR_FILE` | (required) | the mnemonic file, mode 600 |
| `GUESTPASS_STATE` | (required) | the pool's state file |
| `GUESTPASS_LIST` | none | where the public pool list is written |
| `GUESTPASS_KIND` | `staged` | `full` or `staged` |
| `GUESTPASS_ACCOUNTS` | 10 | pool accounts 1..n (at most 64) |
| `GUESTPASS_CAP_UGNOT` | 1500000 full, 500000 staged | a pass's lifetime spend limit |
| `GUESTPASS_RESERVE_UGNOT` | 400000 full, 1200000 staged | topped up beyond the cap |
| `GUESTPASS_TTL` | `2h` | how long a pass lives |
| `GUESTPASS_FLOOR_UGNOT` | 5000000 | no lending or staging below this float |
| `GUESTPASS_DAILY_PASSES` | 40 | passes (and attempts a client caused) per UTC day |
| `GUESTPASS_DAILY_BURN_UGNOT` | 25000000 | today's burn plus live caps may not pass this |
| `GUESTPASS_PREPARED` | 2 | staged accounts kept waiting |
| `GUESTPASS_PER_CLIENT` | `6h` | one pass per client per this long |
| `GUESTPASS_BAN` | `7d` | how long a client is refused after a flag or a foreign deposit |
| `GUESTPASS_FOREIGN_DEPOSIT_UGNOT` | 0 | storage paid outside the world above this ends the pass |
| `GUESTPASS_MIN_LEFT_UGNOT` | 15000 | a pass with less allowance left is released |
| `GUESTPASS_MAX_WATCH_LAG` | 20 | the dispenser lends nothing while the watcher is more blocks behind than this; 0 turns the check off |
| `GUESTPASS_REVOKE` | `all` | `each` revokes sessions one by one |
| `GUESTPASS_HOST`, `GUESTPASS_PORT` | `127.0.0.1`, 8794 | where `serve` listens |
| `GUESTPASS_ALLOW_ORIGIN` | none | the web client's origin, for CORS |
| `GUESTPASS_TRUST_HEADER` | none | a header your proxy writes the client's address into; a single value it overwrites (of a list, the last entry is taken) |
| `GUESTPASS_SWEEP` | `30s` | how often `serve` sweeps |

## Costs measured on gnodev

These come from gnodev v1.8.1 on this tree, 2026-12-14: nine runs of the
integration suite on two chains, the first run on one of them freshly
seeded, and one probe. The run on the freshly seeded chain gave the highest
figures; later runs on the same chain cost less.

| What | Measured |
| --- | --- |
| Full pass, Star Chart from the Commons (17 commands) | allowance used 0.839 to 0.929 GNOT (0.929 on the fresh chain: fees 0.245, deposits 0.684) |
| Staged pass, rest of the Star Chart (5 commands) | allowance used 0.230 to 0.257 GNOT |
| Staging an account (Join and 9 commands by the sponsor key, probe) | 0.786 to 0.842 GNOT in fees and deposits, mostly deposit |
| Burn per full pass (lend to release, after Leave's refund) | 0.269 to 0.385 GNOT |
| Burn per staged pass, staging included | 0.230 to 0.338 GNOT |
| Ten full passes at once (170 commands) | all finished in 1.7 to 8.3 s; burn 2.74 to 3.25 GNOT; at most 8.73 GNOT drawn at once; the float fell by exactly the burn |
| Most gas in one guest command | 16,004,629 (under the 20M limit) |
| Most deposit in one guest command | 0.194 GNOT (`answer star`, fresh chain); on Onyx the tour's `dial 4066 on telescope` stored 0.2418 GNOT |
| Lend (Join and two grants, probe) | 10.2M gas, 0.013 GNOT fee, 0.25 GNOT deposit |
| Release (revoke all + Leave, probe) | 9.67M gas, 0.012 GNOT fee, 0.62 GNOT refunded |
| Treasury top-up (bank send) | 1.24M gas, 0.002 GNOT fee |
| A lend the chain refuses (a key whose address became an account) | 0: refused at simulation |

## Web client (phase two, not built)

The web client lives in `web/`, which this package does not change. To play
with a pass it needs the following.

**Two ways in.** A link `<app>/#guestpass=wgp1.<chainId>.<master>.<key>`
from the minting tool. Or a "Play as a guest" button that calls the
dispenser (`VITE_GUESTPASS_URL`). For the button, the browser makes a session
key, `POST`s `{"pub": base64(pub)}` to `/v1/pass`, and keeps the returned
`pass` and `returnToken`. After any refusal it makes a new key before asking
again.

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
and the expiry, the start room (a staged pass starts part-way through the
Star Chart: say so), and a "Return pass" button (`POST /v1/return`). Give,
drop, Tip, Leave, Flag and every building verb are hidden or refused with
"join with your own wallet to do this". Every guest command carries the memo
`warren guest pass (team-funded)`.

**Deposits.** For a guest, refuse any command whose simulation pays storage
to a realm other than the world. Set `max_deposit` to the smaller of 0.3 GNOT
(`300000ugnot`, the client's own confirm level) and the allowance left,
never lower: Star Chart steps store up to 0.2418 GNOT on Onyx (`dial`) and
0.2262 (`answer star`). This needs a `maxDeposit` option in
`packages/session-signer`'s `sessionSigner`.

**Labels.** The client marks a player as a guest only if its address is in
the published pool list, never by its name.

## Tests

```sh
npm test -w @warren/guestpass                 # unit tests: an in-memory chain, no network
npm run lint -w @warren/guestpass             # eslint and tsc (tsc also checks tools/guestpass/mint.mts)

node web/e2e/support/dev-node.ts              # in another terminal: gnodev with the Warren launched
WARREN_RPC=http://127.0.0.1:29557 npm run test:integration -w @warren/guestpass
```

The integration suite refuses any RPC that is not on localhost. Each block
uses a fresh sponsor that test1 funds, and the dispenser listens on a port
the system picks. It covers:

- the minting tool, with a pass played from its code alone, and `--out`
  keeping the code of a pass lent before a later one failed
- the Star Chart with a dispensed full pass and with a staged pass
- a key whose address is an account: refused before anything is spent, and,
  when it becomes one mid-lend, the chain's refusal leaving the staged
  account staged and the client charged
- one client's four simultaneous requests getting one pass
- every main-key verb the world refuses, and every message the chain
  refuses; a refused verb broadcast by hand paying its fee from the cap
- the cap, expiry and return
- recycling an account: the old guest's key and a stray session are dead
- 16 expired sessions freed by the sweeper, and 16 revoked one by one
- the watcher: it leaves an honest pass alone, ends a pass on a flag and on
  a deposit paid elsewhere, and, reading a flag late, bans the guest who
  sent it and not the next guest on that account
- ten passes at once, with the books balanced against the chain
- `close --drain`, the floor, and `serve` refusing to start below the floor

`GUESTPASS_EVIDENCE=<file>` writes every measured number as JSON.
