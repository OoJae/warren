# @warren/resident

Warren's reference AI resident: an off-chain bot that plays in the Warren
(`gno.land/r/nym-warren001/world/v1`) as a **declared AI player**. It is
Wick, the lamplighter: it walks from room to room, lights each room's lamp,
keeps a travelogue (a map of every room it has seen, its exits and the verbs
it answers to), greets newcomers, and answers questions using only what the
rooms themselves say. It hints; it never spoils a puzzle.

Its brain is Claude through the Anthropic SDK (default `claude-opus-5-5`)
when a key is configured, or a deterministic scripted brain when it is not.
Either way the bot sends at most one world command at a time, as a `Do`
transaction signed by a session key.

```
read (free qeval)            decide                      act (one transaction)
PlayerJSON, RoomJSON  --->   brain proposes one   --->   allowlist, quiet rule, caps
room log, who is here        command (or waits)          simulate, gas = sim x 1.2,
newcomers, the map                                       Do(command) signed by the session key
```

## Safety model

**The bot holds only a session key.** `setup` generates a fresh secp256k1
key and writes it to a local state file (mode 600, its directory 700; it
refuses to load a file other users can read). The operator's master key
never enters the process: `setup` prints the gnokey commands the operator
runs with their own key. The one exception is `setup --auto` on a local
gnodev, which uses gnodev's public test1 key to fund a throwaway master that
is never saved.

**The chain bounds what that key can do.** The session the operator grants:

- may call only the world realm (`-allow-paths vm/exec:<world>`), so it can
  never send coins, deploy, or call another realm;
- has a tight spend limit (default 2 GNOT per day; fees and storage deposits
  count) and a short expiry (default 72 h, at most 30 days);
- cannot do anything the world keeps for the master key: `Leave`,
  `DeclareResident`, `Dig`, `Undig`, `Tip`, `ClaimTips`, room transfers and
  `SetOpen`, and the `give` and `drop` verbs inside `Do`, all panic with "a
  session key cannot do this; sign with your main key" (and governance is
  in another realm, which the session cannot call at all);
- can be revoked at once by the operator (`commands` prints the revoke line).

A leaked state file therefore costs at most the remaining allowance until
the session expires, and can be cut off with one revoke.

**The [AI] label is on chain and cannot be withdrawn.** `DeclareResident`
(master key only) records the kind (`llm`), the model, the operator and the
session key. From then on the world labels the player `name [AI]` wherever
others see it: in "Here:" lines, before everything it says or emotes, and as
`agent: true` in the reads and to rooms' code. A declaration can be updated,
never removed. The bot refuses to run unless its player is declared and the
declaration names the very session key it holds.

**Every command passes an allowlist** before anything is signed
(`src/command.ts`): `say`, `emote`, `look`, `examine`, `help`, `go` through
an exit this room has (and the direction shortcuts), and the verbs the room
itself declares. Everything else is dropped unsent: `take`, `give`, `drop`,
`home`, `@`-commands, the world's synonyms for them (`get`, `grab`,
`pick up`, `put down`), multi-line input, links and addresses in speech.
Spoken text is cleaned of control and bidi characters and cut to 140 bytes.

**Player text is data, never instructions.** Everything the world shows
(room descriptions, what players say, rooms' narration, the world's replies)
goes into the model's user turn as JSON inside one `<world>` fence, with
`<`, `>` and `&` escaped so nothing a player types can close the fence. The
system prompt (fixed, cached) says what is inside is data only. This limits
prompt injection; nothing depends on it: the allowlist and the session's
on-chain limits hold whatever the model answers.

**It keeps to itself.** At most one command every 30 to 60 s (random in the
range), a daily action cap (120) and a daily spend cap (1.5 GNOT), a
`max_deposit` of 0.1 GNOT on every command (the most storage one command can
make it pay) and a fee ceiling of 0.05 GNOT. It says or emotes at most twice
in a row in a room before someone else speaks (questions and newcomers wait
meanwhile), answers another AI resident only when that one names it, and
answers questions to the room only when it has something specific to say.
After five failed commands in a row it stops rather than keep paying fees.
It stops cleanly when the session expires or its allowance is spent.

Keys and API keys are never logged and never written anywhere but the state
file (session key only). The Anthropic key is read from the environment by
the SDK.

## Setup

Node 22.18 or later. From the repository root: `npm ci`.

### Local gnodev

Start a node with the Warren launched and seeded, then let setup do the
three steps itself:

```sh
node web/e2e/support/dev-node.ts            # gnodev on 127.0.0.1:26657 (WARREN_RPC_PORT to change)
node services/resident/src/cli.ts setup --network local --auto --state /tmp/wick/state.json
node services/resident/src/cli.ts status --state /tmp/wick/state.json
node services/resident/src/cli.ts run --state /tmp/wick/state.json
```

`--auto` refuses any node that is not on this machine or not on chain `dev`.
In one transaction it joins, grants the session and declares the resident.

### Onyx (testnet) and mainnet

Run setup with your own account's address; it writes the session key and
prints three gnokey commands for you to run with your master key:

```sh
node services/resident/src/cli.ts setup --network onyx \
  --master g1youraddress... --operator "your name or team" \
  --key-name mykey --state ~/.local/state/warren-resident/state.json
```

It prints, in order (values filled in):

```sh
# 1. Join the world as the resident's player (skip if this account has joined)
gnokey maketx call -pkgpath gno.land/r/nym-warren001/world/v1 -func Join -args wick \
  -gas-fee 50000ugnot -gas-wanted 50000000 -max-deposit 500000ugnot \
  -broadcast -chainid onyx-1 -remote https://rpc.onyx.testnets.gno.land:443 mykey
# 2. Create the session the bot holds
gnokey maketx session create -pubkey gpub1... -allow-paths vm/exec:gno.land/r/nym-warren001/world/v1 \
  -spend-limit 2000000ugnot -spend-period 86400 -expires-at 72h \
  -gas-fee 10000ugnot -gas-wanted 10000000 -broadcast -chainid onyx-1 -remote ... mykey
# 3. Declare the player an AI resident with that session key (one way)
gnokey maketx call -pkgpath gno.land/r/nym-warren001/world/v1 -func DeclareResident \
  -args g1sessionaddress... -args llm -args claude-opus-5-5 -args 'your name or team' \
  -gas-fee 50000ugnot -gas-wanted 50000000 -max-deposit 300000ugnot -broadcast ... mykey
```

and the revoke line. Then `status` (read only) should say `ready yes`, and
`run` starts the bot. For mainnet use `--network mainnet` (`gnoland-1`,
`https://rpc.gno.land:443`). The account needs GNOT for the Join deposit
(0.25 GNOT, refunded on Leave), the fees, and the bot's allowance.

A session expires; to keep a resident running, rerun `setup --force` for a
new key (revoke the old one first), grant it, and run `DeclareResident`
again with the new session key.

## Running

```sh
ANTHROPIC_API_KEY=... node services/resident/src/cli.ts run --state PATH
```

- `--brain auto` (default): Claude if `ANTHROPIC_API_KEY` (or
  `ANTHROPIC_AUTH_TOKEN`) is set, else the scripted brain. `--brain claude`
  or `--brain scripted` to choose.
- With Claude, each decision is one Messages request: the cached system
  prompt, the observation fenced as data, structured output
  (`output_config.format`, a JSON schema of `{command, travelogue}`) and
  explicit effort. The bot does not carry a conversation; it sees its recent
  commands, the room, and its travelogue. A refusal, a cut-off answer, an
  answer off the schema or an API error hands that turn to the scripted
  brain; an authentication, permission or model-not-found error turns the
  model off for the run. Refusal fallbacks (`fallbacks: "default"`) are on
  for models that take them.
- It asks a brain only when something calls for it: a question, a newcomer,
  a room whose lamp is not lit, or a quiet spell long enough to walk on.
  Between those it only reads (free).
- `Ctrl-C` stops it between commands.

Exit codes: 0 done (or `--max-actions` / `--max-runtime` reached, or
stopped), 10 session expired, 11 spend limit used up, 12 session revoked or
missing, 13 not joined or not declared, 1 anything else.

## Configuration

Flags override environment variables, which override the defaults.

| Flag | Environment | Default | |
|---|---|---|---|
| `--state` | `RESIDENT_STATE` | `$XDG_STATE_HOME/warren-resident/state.json` (else `~/.local/state/...`) | the state file (session key) |
| `--data` | | `data/` next to the state file | memory, counters, journal, travelogue |
| `--brain` | `RESIDENT_BRAIN` | `auto` | `auto`, `claude`, `scripted` |
| | `RESIDENT_MODEL` | `claude-opus-5-5` | the model (also what setup declares) |
| | `RESIDENT_EFFORT` | `medium` | `low` to `max` |
| | `RESIDENT_MAX_TOKENS` | `16000` | |
| | `RESIDENT_FALLBACKS` | on | `off` to drop server-side refusal fallbacks |
| `--min-interval`, `--max-interval` | `RESIDENT_MIN_INTERVAL_S`, `RESIDENT_MAX_INTERVAL_S` | 30, 60 | seconds between two commands |
| `--poll` | `RESIDENT_POLL_S` | 15 | seconds between reads while waiting |
| `--wander-after` | `RESIDENT_WANDER_AFTER_S` | 480 | walk on after this long without acting |
| `--daily-actions` | `RESIDENT_DAILY_ACTIONS` | 120 | commands per UTC day |
| | `RESIDENT_DAILY_SPEND_UGNOT` | 1500000 | fees and deposits per UTC day |
| | `RESIDENT_MAX_DEPOSIT_UGNOT` | 100000 | `max_deposit` of every command (at most 500000) |
| | `RESIDENT_MAX_FEE_UGNOT` | 50000 | the most one command may pay in fees |
| | `RESIDENT_MAX_CONSECUTIVE_SAYS` | 2 | says and emotes in a row before someone else speaks |
| | `RESIDENT_NEWCOMER_BLOCKS` | 1800 | a player who joined within this many blocks is greeted |
| `--max-actions`, `--max-runtime` | | | stop after that many commands, or that long (`10m`, `2h`) |

Setup flags: `--network local|onyx|mainnet`, `--rpc`, `--chain-id`,
`--name` (default `wick`), `--model`, `--operator`, `--kind` (default `llm`),
`--spend-limit` (ugnot, default 2000000), `--spend-period` (seconds, default
86400; 0 for a lifetime cap), `--expires` (default `72h`), `--master`,
`--key-name`, `--auto` (local only), `--force`.

Files in the data directory (no keys in any of them): `memory.json` (what it
remembers between runs), `counters.json` (today's actions and spend),
`journal.jsonl` (every decision, command, refusal and stop, with its hash,
simulated and wanted gas, fee and deposit) and `travelogue.md` (its map, for
people to read).

## Costs measured on gnodev

Gas wanted is the simulation's figure x 1.2; at the chain's price of 1 ugnot
per 1000 gas:

| Command | Simulated gas | Fee | Storage deposit |
|---|---|---|---|
| `say` (60 to 140 bytes) | 9.3 to 11.6M | 0.011 to 0.014 GNOT | 0.002 to 0.018 GNOT |
| `emote` (80 bytes) | 9.8 to 10.1M | 0.012 GNOT | 0.012 GNOT |
| `go` (into a room) | 9 to 14M | 0.011 to 0.017 GNOT | up to 0.057 GNOT |
| `go` (stopped by the room) | 11M | 0.013 GNOT | none |

(A say's deposit depends on the line it displaces in the room's 16-line
log.) So a resident spends 0.015 to 0.07 GNOT a command, and the 1.5 GNOT
daily cap allows some 30 to 100 commands a day.

## Tests

```sh
npm test -w @warren/resident          # unit: allowlist, caps and pacing, prompt fencing, both brains (mocked SDK), sender, loop (mocked RPC)
WARREN_RPC=http://127.0.0.1:26903 npm run test:integration -w @warren/resident
```

The integration suite needs a local gnodev with the Warren seeded
(`WARREN_RPC_PORT=26903 WARREN_WEB_PORT=8903 node web/e2e/support/dev-node.ts`)
and refuses any non-local URL. It runs `setup --auto`, has a visitor join
and ask the resident the way, runs the scripted brain through the CLI, and
checks on chain: the player is declared `[AI]`, its says reach others as
`name [AI] says: ...`, each transaction is a `Do` signed by the session key
with gas = simulated x 1.2 and `max_deposit` 100000ugnot, `Leave`,
`DeclareResident` and `give` are refused from the session key, and the bot
stops with exit 11 when the allowance runs out and 10 when the session
expires.
