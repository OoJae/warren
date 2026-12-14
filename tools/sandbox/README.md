# Warren sandbox

A throwaway chain where anyone can play Warren and build rooms for it with no
wallet and no tokens of their own. One Node process runs all of it:

- a local gnodev with the Warren launched by `tools/launch.sh`, as on a real
  network, and seven template rooms seeded and listed;
- a JSON-RPC proxy, the only thing exposed, which passes what the web client
  and gnokey send (and `broadcast_tx_sync`, for Adena) and refuses everything
  else;
- a faucet that drips a little GNOT to a fresh address;
- a lister that lists a visitor's room as soon as the Workshop's room lint
  finds no errors in its deployed code;
- a nightly reset that wipes the chain and does all of the above again.

It is not hosted anywhere. Nothing here has been run on a public host or on
Linux; everything below was run and measured on one Mac (macOS, Apple
silicon, Node 26.0.0, gno toolchain v1.8.1) on 2026-12-14.

It is run by Warren's team, not by Gno.land, and it is not a Gno.land network.
Its chain id is new at every run, such as `warren-sandbox-261214-1429` (see
"The chain id"), its GNOT are worthless, and nothing on it carries over to
Onyx, mainnet or anywhere else.

## Requirements

- Node 24.2 or later (it uses `import.meta.main`, TypeScript type stripping
  and `module.registerHooks`). Tested on 26.0.0 only.
- `npm ci` at the repository root: the sandbox has no dependencies of its own,
  but it imports the Workshop's room lint and templates from `web/src`, and
  its tests use two encoders from the root's `node_modules`.
- The gno toolchain at v1.8.1: `gnodev` and `gnokey` (from `$(go env
  GOPATH)/bin` unless `SANDBOX_GNODEV` and `SANDBOX_GNOKEY` say otherwise)
  and a gno checkout at that tag for `GNOROOT`.
- bash and jq, for `tools/launch.sh`.

## Run it

```sh
npm ci                        # once, at the repository root
node tools/sandbox/sandbox.ts
```

Then open http://127.0.0.1:8080/. A start took 35 to 80 s here (see
"Measured"); until the chain is up the page says so and the RPC answers
503. Ctrl+C or SIGTERM stops the node with it; SIGHUP wipes and relaunches
the chain at once, as the nightly reset does.

To check a running sandbox from outside, as a stranger would:

```sh
node tools/sandbox/smoke.ts http://127.0.0.1:8080 --node http://127.0.0.1:26657
```

It shows that the node itself serves `unsafe_flush_mempool` (`--node`, from
the host only), then that the proxy refuses it and the other routes below
in every form, refuses a deploy under the Warren's namespace, an oversized
body and a faucet form posted from another site, and answers the reads a
client needs, with the node's `status` under the chain id that `/health`
and the page name. It exits 1 if a check fails.

To play from the command line, point gnokey at the proxy, with the current
run's chain id (it is new at every wipe; the page and `/health` give it):

```sh
CHAIN=$(curl -s http://127.0.0.1:8080/health | jq -r .chainId)
gnokey maketx call -pkgpath gno.land/r/nym-warren001/world/v1 -func Join -args pat \
  -gas-fee 20000ugnot -gas-wanted 20000000 -max-deposit 500000ugnot \
  -broadcast -chainid "$CHAIN" -remote http://127.0.0.1:8080 mykey
```

The web client cannot be pointed at it yet: a "sandbox" network entry in
`web/` is the second phase, and is not in this directory.

## Settings

All from the environment (`config.ts`).

| Variable | Default | What it sets |
|---|---|---|
| `SANDBOX_STATE_DIR` | `~/.local/state/warren-sandbox` | keys, the examples copy, the node's home, logs |
| `SANDBOX_LISTEN` | `127.0.0.1:8080` | where the proxy listens |
| `SANDBOX_TRUST_PROXY` | off; `1` turns it on | read the client's address from the last `X-Forwarded-For` entry, only from a loopback peer |
| `SANDBOX_CORS_ORIGIN` | `*` | `Access-Control-Allow-Origin` for the RPC |
| `SANDBOX_FAUCET_ORIGINS` | none | other sites (`https://host`, comma-separated) whose pages may ask the faucet for a drip: the web client's |
| `SANDBOX_RPC_PORT` | `26657` | the node's RPC, always on 127.0.0.1 |
| `SANDBOX_CHAIN_ID` | `warren-sandbox` | the base of each run's chain id (`<base>-yymmdd-hhmm`): up to 34 lower-case letters, digits and `-`, starting and ending with a letter or digit; `dev` is refused |
| `SANDBOX_RESET_AT` | `04:00` | the nightly reset, HH:MM UTC |
| `SANDBOX_DRIP_UGNOT` | `5000000` (5 GNOT) | one drip |
| `SANDBOX_FLOAT_UGNOT` | `2000000000` (2,000 GNOT) | the faucet key's balance at each reset |
| `SANDBOX_ADMIN_UGNOT` | `1000000000` (1,000 GNOT) | the admin key's balance at each reset |
| `SANDBOX_DRIPS_PER_ADDRESS` | `1` | drips an address may have between resets |
| `SANDBOX_DRIPS_PER_CLIENT` | `3` | drips one client (an IPv4 address, or an IPv6 /64) may have between resets |
| `SANDBOX_DRIP_GAP_SEC` | `60` | seconds between one client's drips |
| `SANDBOX_DRIPS_PER_HOUR` | `20` | drips an hour for everyone together |
| `SANDBOX_LISTS_PER_OWNER` | `5` | rooms the lister lists for one owner between resets |
| `SANDBOX_MAX_TX_GAS` | `500000000` | the most gas a transaction may ask for; also the chain's block gas limit |
| `SANDBOX_MAX_BODY_BYTES` | `524288` | the largest request body the proxy reads |
| `SANDBOX_SEED` | `templates` | `none` launches the Warren without the template rooms |
| `SANDBOX_GNODEV`, `SANDBOX_GNOKEY` | `$(go env GOPATH)/bin/...` | the binaries |
| `GNOROOT` | `gno env GNOROOT` | the gno checkout gnodev loads its standard library and examples from |

## The chain

`node.ts` starts gnodev the way `web/e2e/support/dev-node.ts` does (gnodev,
then `tools/launch.sh` against it), without its test keys, and with these
changes for a chain the public can reach:

- **Staging mode**, not local mode. gnodev's local mode puts a proxy in front
  of the node that loads any example package a query or transaction names,
  by reloading the whole node, and turns on its `/reset` and `/reload`
  routes; one request naming an unloaded path would make the node replay
  every transaction. Staging mode has neither.
- **Only the example packages the Warren needs** (`-no-examples` and a copy
  in `-extra-root`): seven, eight with what they import (`node.ts`,
  `WARREN_EXAMPLES`). A copy that would import an `r/` realm is refused.
- **The test1 premine cut to 1 ugnot.** `-add-account <test1>=1ugnot`
  overrides gnodev's default balance for the public test1 key, whose
  mnemonic is in gno's sources; on the sandbox test1 holds `"1ugnot"`
  (queried after start). Nothing lower is possible this way: gnodev parses
  the amount with tm2's `ParseCoins`, which refuses a zero amount. The
  node's own key home is empty, so gnodev premines no other key.
- **Two keys of its own**, made with a random password at every reset (see
  "Nightly reset"): `sandbox-admin` (1,000 GNOT) deploys the examples at
  genesis, runs the launch, seeds and lists rooms; `sandbox-faucet` holds
  only the faucet's float (2,000 GNOT) and signs only drips.
- **A chain id of its own for each run** (next section), so nothing signed
  for gnodev's `dev` chain, or for an earlier run, is valid here.
  `tools/chain.sh` hard-codes `dev` for `-n local`, so the launch runs gnokey
  through `gnokey-chainid.sh`, which swaps in the run's id.
- **The RPC on 127.0.0.1 only** (`-node-rpc-listener`). gnodev's other
  listeners (P2P, the proxy app) are on 127.0.0.1 too; `lsof` on the running
  node showed nothing listening elsewhere. No gnoweb (`-no-web`).
- **A block gas limit of `SANDBOX_MAX_TX_GAS`** (`-max-gas`): gnokey sizes its
  simulation from the block limit (`consensus_params`), and the chain then
  enforces the same cap as the proxy.

Package paths: the sandbox has no working `r/sys/names` (its checks only
start once GovDAO enables them), so on gnodev anyone could deploy under any
name, `gno.land/r/nym-warren001/...` included. The proxy refuses a deploy
anywhere but under the deployer's own address: `gno.land/r/<address>/...` or
`gno.land/p/<address>/...`. The seeded rooms are under the admin's address.

`tools/launch.sh` sometimes stops on a transaction that went through: its
`tx()` reads gnokey's output with `printf ... | grep -q '^OK!'` under
`set -o pipefail`, and when grep exits on the match before printf has written
the rest, the pipeline fails. It stopped 3 of the first 3 launches run from
the sandbox, at a different step each time, and 1 of the 6 since. The launch
skips what is done, so the sandbox runs it again (up to 12 times) when its
output shows `failed:` followed by gnokey's `OK!` (`misreadSuccess` in
`node.ts`). The fix belongs in `tools/chain.sh`, which this directory does
not change.

## The chain id

Every run of the chain, from one reset to the next, has its own chain id:
`SANDBOX_CHAIN_ID` and the run's start in UTC, yymmdd-hhmm, as in
`warren-sandbox-261214-1429` (`chainid.ts`). A start, a reset and every
retry of a failed reset each begin a run. A second run started within the
same minute gets `-2`, a third `-3`, and so on up to `-99`. The ids given out
are written to `chain-ids` in the state directory, which survives resets, so
a sandbox restarted within the minute of its last start does not use that
run's id again. An id is at most 49 characters, is checked against
`^[a-z0-9][a-z0-9-]{1,48}$`, and is never `dev`.

Everything that names the chain uses the current run's id: gnodev's
`-chain-id`, the admin's and the faucet's gnokey (the faucet, the lister,
the seeding), the launch (`gnokey-chainid.sh`, which gets it as
`SANDBOX_RUN_CHAIN_ID`), the page and `/health`; `smoke.ts` checks that the
node's `status` names the id `/health` gives.

To find the current id, read the page ("Connect") or `chainId` in
`/health`:

```sh
curl -s http://127.0.0.1:8080/health | jq -r .chainId
```

During a reset `/health` keeps answering, with phase `"resetting"` and the
id of the run that was up before the wipe. It changes to the new run's id
in the same step as the phase changes to `"up"` (no answer has the new
phase with the old id, or the other way round). Ids of attempts that failed
are never shown once a run has been up; after a reset that failed, `/health`
still names the last run that was up. Only before the first run of a
sandbox process is up does it name the run being started. So a client that
reads `chainId` when it starts and compares it later sees it change once
per reset, when the new chain can take transactions signed for it. The
page shows the same id, and says when the sandbox is not up.

A wallet keeps a network's chain id, so a custom network for the sandbox
(in Adena, say) has to be added again after each wipe, with the new id.
Adena was not tried against the sandbox.

Replay across wipes is closed. A key funded again after a wipe can come
back with the same account number and sequence as before, and with one
chain id for every run, whatever it signed before the wipe could be
broadcast again by anyone. A transaction signs its chain id, so one from an
earlier run now fails its signature check. Run here on 2026-12-14, all
through the proxy: on `warren-sandbox-261214-1429` a fresh visitor key got
a drip (account 33, sequence 0), and a `Join` was made with
`gnokey maketx call -broadcast=false`, signed with `gnokey sign` and sent
with `gnokey broadcast` (hash `iUmVpN4Z8zb0Wc9otBog1DPTxv81JRcw/0K0mrs2Hag=`).
After a SIGHUP the new run was `warren-sandbox-261214-1430`; the same key
got a drip and again had account 33, sequence 0. Through that reset
`/health`, read every second, answered all 33 times with
`warren-sandbox-261214-1429` and `"resetting"`, then with
`warren-sandbox-261214-1430` and `"up"`. The same signed file, broadcast
again, was refused at CheckTx with `std.UnauthorizedError`: "signature
verification failed; verify correct account, sequence, and chain-id". The
same unsigned `Join` signed under the new id went through (hash
`g93PvXA0r8wKReYWZiaJYQZQPhhbUo/O+yxOyZIpuHw=`). Two resets by SIGHUP in one
minute got `warren-sandbox-261214-1433` and `warren-sandbox-261214-1433-2`.

## What it exposes

Only the proxy, on `SANDBOX_LISTEN`:

| Route | What |
|---|---|
| `GET /` | the page: how to connect, the faucet form, the rooms, when the next wipe is, what the sandbox is not |
| `GET /health` | JSON: `{chainId, phase, height, nextReset, lastReset, rooms, listed, faucet: {dripUgnot, sent, leftUgnot}}`; `chainId` is the current run's (see "The chain id" for what it is during a reset) |
| `POST /` | JSON-RPC, filtered (below) |
| `POST /faucet` | a drip: JSON `{"address":"g1..."}` or a form's `address=`; answers `{ok, message, hash?, ugnot?}`; not to other sites' pages (below) |
| `OPTIONS /`, `OPTIONS /faucet` | CORS preflight; the faucet's names only the sites in `SANDBOX_FAUCET_ORIGINS` |

Anything else gets 404, a websocket upgrade gets 400, and while the chain is
being reset the RPC answers 503 with `Retry-After`.

JSON-RPC methods passed on, each with named params of the expected type only
(`rpcfilter.ts`):

| Method | Who calls it |
|---|---|
| `status` | the web client, gnokey |
| `abci_query` | the web client, gnokey; paths below, latest height, no proofs |
| `broadcast_tx_commit` | the web client, gnokey |
| `broadcast_tx_sync` | Adena |
| `tx` | the web client |
| `consensus_params` | gnokey, to size a simulation |
| `blockchain`, `block`, `block_results`, `health` | block readers such as `services/feed` |

Adena was not tried against the sandbox.

`abci_query` paths: `vm/qrender`, `vm/qeval`, `vm/qeval_json`, `vm/qfile`,
`vm/qfuncs`, `vm/qdoc`, `vm/qpaths`, `vm/qpkgmeta_json`, `vm/qstorage`,
`auth/gasprice`, `auth/accounts/<address>` (and its `/sessions`,
`/session/<address>`), `bank/balances/<address>`, `params/...`, and
`.app/simulate`.

A transaction, broadcast or simulated, must decode as a tm2 transaction,
carry 1 to 10 messages, all of them calls, runs, deploys, bank sends or
session messages (`/vm.m_call`, `/vm.m_run`, `/vm.m_addpkg`,
`/bank.MsgSend`, `/auth.m_create_session`, `/auth.m_revoke_session`,
`/auth.m_revoke_all_sessions`), ask for at most `SANDBOX_MAX_TX_GAS` gas,
and deploy only under its creator's address. A refused transaction gets HTTP
200 with a JSON-RPC error that says why, so a wallet can show it.

Refused, among others: every `unsafe_*` route (gnodev's RPC always has them
on; on this node `unsafe_flush_mempool` sent straight to the RPC answered
`{"result":{}}`, and through the proxy it got 403), `broadcast_tx_async`,
`genesis`, `net_info`, `validators`, `commit`, `dump_consensus_state`,
`consensus_state`, `unconfirmed_txs`, `abci_info`, `subscribe`,
`tx_search`, the GET form (`/status?...`), batches with any refused entry
and batches over 10. The request sent on is rebuilt from the checked values,
never the client's bytes. `test/proxy.test.ts` sends each of these through
the proxy to a stand-in node and checks that nothing reached it.

Rate limits, per client (`proxy.ts`, `DEFAULT_LIMITS`): reads 20 a second
with bursts of 60; writes (broadcasts and simulations) one every 2 seconds
with bursts of 10; faucet requests one every 5 seconds with bursts of 3; at
most 8 requests in flight per client and 256 in all, a request whose body is
still arriving included (each request is charged one read, and takes its
slot, before its body is read). Requests that run code on the node
(`vm/qeval`, `vm/qeval_json`, `vm/qrender`, `.app/simulate`) go to the node
at most 2 at a time per client: a client's further ones wait for its earlier
ones (the web client loads several reads at once), and only when the
sandbox has 32 at the node from everyone together does one get 429. A batch
holds at most 4 of them. On this node a query that runs out of its gas cost
about half a second of one core. Before this cap, one client sending eight
at once kept four cores busy (4.1 s of the node's CPU in 1.1 s), and a batch
of ten ran 4.5 s; with it, the eight were answered two at a time (0.49 to
2.0 s, 3.9 s of CPU in 2.0 s: two cores), the batch was refused, and five
ordinary `vm/qeval` reads sent at once were all answered in 4 to 7 ms. Over
a limit a client gets 429 with `Retry-After`. A client is its IPv4 address,
or its IPv6 /64.

## The faucet

One drip is 5 GNOT. An address gets one drip between resets, a client three,
at least 60 seconds apart, and an IPv6 /48 twelve (four clients' worth: one
home or host can often use any /64 of its /48). Everyone together gets 20
drips an hour (`SANDBOX_DRIPS_PER_HOUR`; the bucket holds an hour's worth),
so many clients at once cannot empty the float in minutes: at that pace the
float's 400 drips last at least 19 hours. An address that already holds a
drip's worth is refused, and so are the admin, the faucet and test1. A drip
is counted before it is sent and given back if the send fails. At most 16
drips wait in line. When the float is spent the faucet says so and gives
nothing until the next reset. There is no captcha (see "What it does not
protect").

The faucet answers the sandbox's own page, programs (curl, scripts: no
`Origin` header) and the sites in `SANDBOX_FAUCET_ORIGINS`. A form or a
`fetch` another site's page makes a visitor's browser send carries that
site's `Origin` (or `Sec-Fetch-Site: cross-site`) and gets 403: without
this, a busy page could take each of its visitors' three drips for
addresses of its own.

What a drip buys, measured through the proxy: `Join` used 8.39M gas and
stored 2,514 bytes (271,400 ugnot in all at the gas price the clients pay),
`Do look` 6.76M gas and 18 bytes, `Do s` 8.38M gas and 579 bytes, `Do e`
12.96M gas and 209 bytes, and deploying a template room 28.0M to 32.5M gas
and about 14,300 bytes (the cellar: 14,335 bytes, a 1,433,500 ugnot
deposit). The chain asks 1 ugnot per 1,000 gas (`auth/gasprice`) and 100
ugnot a stored byte. No visitor command measured asks for more than 20M gas
or 0.3 GNOT of deposit.

## The lister

On Onyx and mainnet a room with code registers unlisted, and the Warren's
stewards list it after reading it. Here there are no stewards to read
anything, so the lister, signing as the admin (the only steward, threshold
1), lists a room as soon as `web/src/build/check.ts`, the Workshop's room
lint, finds no errors in its deployed code. It proposes `list` with the
reason "Sandbox: listed automatically because the Workshop's room lint found
no errors in its deployed code. Nobody read it. Sandbox only.", which
executes at once. It lists at most 5 rooms per owner between resets, tries a
failed listing 3 times, and shows every decision (listed, refused with the
lint's errors, failed, over the limit) on the page. It reads the room list
when its count changes and every minute; a visitor's room deployed at block
103 was listed at block 105.

The lint is not a review. A listed room here says nothing about how it would
fare with the stewards.

## The seeded rooms

The seven Workshop templates (`web/src/build/templates.ts`) are deployed
under the admin's address as cellar, vault, lodge, study, stair, safe and
garden, and listed. The garden, which is scenery, is dug from the portal
hall's east door, and the other six from the garden, one door each, named
after the room, with a door back to the garden. No players are seeded:
made-up players would look like use that did not happen.

## Nightly reset

At `SANDBOX_RESET_AT` (UTC) the sandbox:

1. closes the faucet, stops the lister, and stops the node (SIGTERM, then
   SIGKILL after 10 s); the node keeps its state in memory only, so this
   wipes everything;
2. gives the new run its own chain id (see "The chain id"), and makes new
   admin and faucet keys in a new key home and deletes the old one;
3. starts the node, runs the launch, seeds and lists the template rooms;
4. reopens the faucet with a full float and clears every limit.

If a step fails it tries again after 30 s, then 60 s; after 3 failures the
page says the sandbox is down and it tries again every 15 minutes (a reset
that starts in the meantime, by schedule or SIGHUP, cancels that retry).
If the node exits on its own the sandbox resets at once. The page and
`/health` say when the next wipe is. The page shows that a reset failed,
not why; the reason, with the state directory's paths, is in the log.

SIGHUP (`systemctl reload warren-sandbox`) runs the same reset at once.

Run here on 2026-12-14: a reset by SIGHUP (45 s to seven rooms listed) and
one by the schedule (`SANDBOX_RESET_AT` set four minutes ahead; it started
at 12:36:00.001 UTC and took 40 s, and `/health` then named the same time
the next day). During a reset the RPC answered 503 with `Retry-After: 120`,
the faucet 503, and the page "Being reset". Before the chain id was made new
at every run, a drip signed before a reset and broadcast again after it was
refused with `std.UnknownAddressError`: the faucet key that signed it has no
account on the new chain.

The chain id is new at every reset because the account and sequence numbers
repeat: those of keys that exist at genesis, and those of a visitor's key
funded again in the same order. With one chain id for every run, anyone
could take yesterday's drips, or a visitor's transactions, from the public
blocks and broadcast them again, the drips past the faucet's limits. The
new chain id alone stops that (see "The chain id"); the keys are new as
well, so an old drip is also signed by a key with no account on the new
chain. Before the keys were made new, a drip to the same address after a
reset had the same hash as the drip before it; with new keys, the same drip
has a different hash. Before the chain id was made new, the same visitor
key, funded on two runs, sent `Do look` as its second transaction on each,
and both had the hash `CX/tWVpbYK7qZimsjDjeKN7+GaxnD0gkaCUjUK8uSec=`.

## Measured

On the Mac named at the top, all through the proxy where a client is
involved.

| What | Measured |
|---|---|
| gnodev memory after launch, seed and a little play | 517 to 547 MB (`footprint`; at idle `ps` RSS read only 11 to 55 MB, because macOS compresses idle pages) |
| the sandbox process (proxy, faucet, lister) | 42 to 63 MB |
| CPU at idle | 0.0% for both |
| disk (state directory, one run) | 2.0 MB, of which the gnodev log is about 720 KB a run; `sandbox.log` is appended to and never trimmed |
| node up after start | 1 to 7.4 s |
| launch | 27 s to 3 min 50 s; slower when the machine was busy |
| whole reset or start, to the seven rooms listed | 35 to 80 s over 15 runs (35, 37, 38, 38, 38, 39, 40, 40, 40, 42, 45, 47, 48, 56, 80) |
| a query that runs out of gas (`vm/qeval` of an endless loop) | 0.44 s wall, about 0.5 s of one core |
| 190 visitor commands (`Do look`, `s`, `n`), one after another, straight to the node | 100 in 14 s, then 90 in 18 s, none failed; gnodev went from 547 to 573 to 586 MB |
| admin's spend per run (genesis examples, launch, seed, listings) | 73.80 GNOT of its 1,000 (the same in two runs) |
| a drip (bank send) | 1.24M gas; 4,000 ugnot fee as the faucet pays it |

Not measured: anything on Linux or on a server, many clients at once, the
proxy under load, memory after a full day of use, and bandwidth. The
`MemoryMax` in the systemd unit is a ceiling chosen from the figures above,
not a measurement.

## What it costs to run

No GNOT of anyone's: the chain mints its own at every reset. In machine
terms, from the figures above: about 0.6 GB of memory (gnodev 517 to 586 MB,
the sandbox process up to 63 MB), so a host with 2 GB leaves room for the
growth through a day that was not measured; CPU near zero at idle, and up to
two cores per client running code-running queries at the cap, so 2 vCPUs
leave one for the node's blocks while one client is at its cap; a few MB of
disk a day (the logs; `sandbox.log` is never trimmed, so rotate it). It
needs no public port of its own beyond the TLS terminator's 443. In money,
it costs whatever such a VM costs at the chosen provider: no provider's
price was looked up for this README.

## What it does not protect

- **No captcha.** The faucet's limits are per address, per client (an IP
  address or an IPv6 /64), per IPv6 /48 and per hour for everyone. Anyone
  with many IPv4 addresses or /48s can take three (or twelve) drips with
  each, up to the hourly pace, and so take most of a day's float and leave
  little for others. The float bounds the damage: 2,000 GNOT a day, which at
  100 ugnot a byte pays for at most 20 MB of stored state; with the admin's
  1,000 GNOT, no more than 30 MB of deposits can exist on the chain at once.
- **Other sites' pages can use the RPC.** With `SANDBOX_CORS_ORIGIN=*` any
  page can make its visitors' browsers send reads and signed transactions to
  the sandbox, each under that visitor's own limits. Set it to the web
  client's origin to allow only that site's pages. (The faucet is not
  affected: it refuses other sites' pages unless listed.)
- **The block store grows with every transaction**, failed ones included,
  and deposits do not pay for it. The per-client write limit and the nightly
  wipe are the only bounds.
- **Query cost.** `vm/qeval` and `vm/qrender` run code. Each query is
  bounded by the node's query gas limit (3,000,000,000 gas,
  `DefaultQueryMaxGas` in gno.land/pkg/sdk/vm/keeper.go at v1.8.1; about half
  a second of one core here) and each client by the cap of two such queries
  at the node at once. Many clients together can still keep every core
  busy; the proxy's cap of 32 at the node in all, and the node's own limit on
  concurrent queries, are the only bounds on that.
- **Local users.** The node's RPC, with its unsafe routes, listens on
  127.0.0.1; anyone with a shell on the host can reach it.
- **Keys on disk.** The admin and faucet keys sit in the state directory
  with their password beside them (0600, in a 0700 directory). Anyone who can
  read the state directory can spend the float and list rooms until the next
  reset.
- **The listing is lint-only.** Nobody reads a room's code before it is
  listed, so a listed room can say anything the lint allows.
- **The portal hall's doors.** An open room lets each builder dig one door
  from it, and a room holds at most 12. After the launch and the seed the
  portal hall has two (north to the Threshold, east to the garden), so the
  first 10 builders to dig from it take the rest until the next reset.
- **The room lint runs in the sandbox's own process**, on code anyone can
  deploy, so a lint that took long would hold up the proxy. On 20 shapes of
  hostile source up to 400 KB (deep nesting, unclosed brackets, long
  strings, many declarations) it took at most 104 ms, growing linearly. Its
  one superlinear rule, a regular expression on `gnomod.toml`
  (`web/src/build/lint.ts`, rule `private`), cannot be reached from the
  chain: gno rewrites `gnomod.toml` when it stores a package.
- **No persistence.** The chain lives in memory; a crash or a restart is a
  wipe, and the sandbox relaunches.
- **No TLS.** The proxy speaks plain HTTP; put a TLS terminator in front.

## Deploying

`warren-sandbox.service` is a systemd unit for a host with the repository
checked out under `/opt/warren-sandbox/warren` and the toolchain under
`/opt/warren-sandbox`; its comments give the commands. It has not been tried:
there was no systemd host to try it on.

The proxy listens on 127.0.0.1:8080. Put a TLS terminator such as Caddy or
nginx in front of it, on the same host, passing the client's address as the
last entry of `X-Forwarded-For` (nginx: `proxy_set_header X-Forwarded-For
$proxy_add_x_forwarded_for`) and the `Host` header unchanged (nginx:
`proxy_set_header Host $host`; the faucet compares a page's `Origin` with
it; neither terminator was tried here), and set `SANDBOX_TRUST_PROXY=1`
(the unit does). Without that setting every client looks like the
terminator, and they all share one client's limits; the sandbox logs once
if a local request comes without the header. With it but with the proxy
reachable some other way, a client could choose its own address; the proxy
only reads the header from a loopback peer. A terminator on another host
is not supported: its requests are not from a loopback peer, so their
header is ignored.

## Files

| File | What |
|---|---|
| `sandbox.ts` | the process: resets, the schedule, wiring |
| `node.ts` | gnodev's arguments, the examples copy, keys, the launch |
| `rpcfilter.ts`, `txdecode.ts`, `address.ts` | what the proxy passes |
| `proxy.ts`, `ratelimit.ts` | the HTTP server and its limits |
| `faucet.ts`, `lister.ts`, `seed.ts`, `weblint.ts` | the faucet, the lister, the seeded rooms, the room lint loader |
| `page.ts` | the page |
| `chain.ts`, `config.ts` | RPC and gnokey helpers, settings |
| `chainid.ts` | each run's chain id, and the ids given out |
| `gnokey-chainid.sh` | runs gnokey with the run's chain id in place of `dev` |
| `smoke.ts` | probes a running sandbox from outside |
| `warren-sandbox.service` | the systemd unit |
| `test/` | `node --test test/*.test.ts` |

Checks, from this directory: `node --test test/*.test.ts`, then
`../../node_modules/.bin/tsc -p .`, `../../node_modules/.bin/eslint .` and
`shellcheck gnokey-chainid.sh`; against a running sandbox, `smoke.ts`.
