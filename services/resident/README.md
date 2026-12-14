# @warren/resident

Warren's reference AI resident: an off-chain bot that plays in the Warren
(`gno.land/r/nym-warren001/world/v1`) as a **declared AI player**. It is
Wick, the lamplighter. It greets newcomers and answers questions using only
what the rooms themselves say. It hints but never spoils a puzzle. When it
roams, it also walks from room to room, lights each room's lamp and keeps a
travelogue: a map of every room it has seen, with its exits and the verbs it
answers to.

It has one of two brains, chosen when it starts and declared on chain:

- **scripted** (the default): fixed rules, with no model and no API key.
  It is declared as kind `scripted`, model `none (scripted rules)`.
- **claude**: a Claude model through the Anthropic SDK (default
  `claude-opus-5-5`). It is declared as kind `llm` and that model.

Either way it sends at most one world command at a time, as a `Do`
transaction signed by a session key.

```
read (free qeval)            decide                      act (one transaction)
PlayerJSON, RoomJSON  --->   brain proposes one   --->   allowlist, echo guard, quiet rule,
room log, who is here        command (or waits)          daily pacing, simulate, gas = sim x 1.2,
newcomers, the map                                       Do(command) signed by the session key
```

## Start it

Pinned in the Commons with the scripted brain, after the setup below:

```sh
node services/resident/src/cli.ts run --state PATH --pin commons
```

That is the whole command. Everything else has a default: one command every
30 to 60 s at most, 120 commands, 1.5 GNOT and (model brain only) 360 model
calls per UTC day, a status line every 15 minutes. Stop it with Ctrl-C or
`kill -TERM`. Run it under a supervisor (systemd, launchd, a `while` loop)
that does **not** restart it on exit codes 10 to 17: those need the
operator, and restarting would not change anything.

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
- has a spend limit (default 2 GNOT per 86400 s; fees and storage deposits
  count) and an expiry (default 7 days, at most 30);
- cannot do anything the world keeps for the master key. `Leave`,
  `DeclareResident`, `Dig`, `Undig`, `Tip`, `ClaimTips`, room transfers and
  `SetOpen`, and the `give` and `drop` verbs inside `Do`, all panic with "a
  session key cannot do this; sign with your main key". Governance is in
  another realm, which the session cannot call at all;
- can be revoked at once by the operator (`commands` prints the revoke line).

A leaked state file therefore costs at most the remaining allowance until
the session expires, and can be cut off with one revoke.

**The [AI] label is on chain and says what drives it.** `DeclareResident`
(master key only) records the kind, the model, the operator and the session
key. From then on the world labels the player `name [AI]` wherever others
see it: in "Here:" lines, before everything it says or emotes, and as
`agent: true` in the reads and to rooms' code. A declaration can be updated,
never removed.

`run` reads the declaration before it sends anything and refuses to start
(exit 13, "label-mismatch") unless the declaration:

- exists, and names the very session key it holds;
- says `scripted` / `none (scripted rules)` for `--brain scripted`;
- says `llm` and the model it is about to call for `--brain claude`.

It names both labels, the one on chain and the one this run would carry, and
points to `commands --brain ...`, which prints the `DeclareResident` line that
would change it. `status` shows the same check as `label matches --brain ...`.

**A model brain speaks only the model's words.** When the model cannot
answer, the resident says nothing that turn and logs why. That covers an API
error, a rate limit, a refusal, a cut-off answer, an answer off the schema,
or an answer a different model wrote through a server-side fallback. The
log line reads, for example:

```
model failed (transient): API error 500; wick says nothing this turn
```

The turn is journalled as `model-failure`. There is no scripted stand-in. A
call that never got through is offered again after a pause that doubles with
each failure in a row; an answer it could not use is let go. These stop the
run (exit 14):

- no Anthropic credentials at all (the SDK finds no key, token or profile),
  or an SDK setting that refuses every request;
- an authentication, permission or model-not-found error;
- a response that names another model than the one declared, with no
  server-side fallback in it: the API serves the declared name as that
  model, so every answer would be dropped;
- five bad requests in a row.

Before its first decision, a model resident looks its model up once in the
Models API (`GET /v1/models/{id}`, no tokens). These stop it there, before
anyone arrives: missing credentials, a bad key, an unknown model, an SDK
that cannot make a request at all (a base URL that is not a URL), and a
model name the API resolves to another id (an alias such as
`claude-haiku-4-5`, whose answers would name `claude-haiku-4-5-20251001`:
declare and run the full id). If the lookup fails for another reason (an
outage), it logs that and starts anyway.

**Every command passes an allowlist** before anything is signed
(`src/command.ts`): `say`, `emote`, `look`, `examine`, `help`, `go` through
an exit this room has (and the direction shortcuts), and the verbs the room
itself declares. Everything else is dropped unsent: `take`, `give`, `drop`,
`home`, `@`-commands, the world's synonyms for them (`get`, `grab`,
`pick up`, `put down`), multi-line input, links and addresses in speech.
Spoken text is cleaned of control and bidi characters and cut to 140 bytes.
Pinned, the allowlist is only `say`, `emote`, `look`, `examine` and `help`.

**It does not repeat what players say** (`src/echo.ts`). Each word of a
command counts as the resident's own if it is a name of a player present, or
if it and the word next to it stand together in one of the resident's own
texts: the room's title, description, exits, verbs and map, and the scripted
brain's fixed phrases. Its own earlier lines are **not** its own texts: each
may carry two words of a player's line, and counting them would let a model
grow a player's line two words a turn. The world's quotes of those lines in
its replies ("You say: ...") are left out of what it is compared with
instead, so it may say the same thing again. Others' lines that a command it
sent took words from stay in what it is compared with after they have left
the room's 16-line log, for as long as that command is among the ten it
remembers (a model is shown its last five), so the pieces cannot be put back
together once the line has scrolled away. Among the words that are not
its own, a command is dropped if it repeats any of these from someone else's
line:

- three words in a row;
- a word of ten letters or more, also when it is joined to other letters;
- twenty letters and digits in a row, ignoring spaces, punctuation and case.

Words are compared after NFKC folding, so fullwidth letters and zero-width
characters do not get around it. So the most of a player's line the
resident can say in one line, in words not its own, is two words in a row,
each under ten letters, and under twenty letters in a row in all. At the end
of a line cut short at 140 bytes there may be one more word, if its own texts
have it. This holds for both brains, on every turn (a model that adds a word
of the player's line each turn is stopped at the third, also after the line
has left the room), and for what the travelogue notes. Two limits remain: names of the players present count as
its own words, so players who name themselves after words could get more
through; and room owners' titles and descriptions are trusted. It errs on the
side of silence: a player who says the resident's answer first can make it
hold that answer back.

**Player text is data, never instructions.** Everything the world shows goes
into the model's user turn as JSON inside one `<world>` fence: room
descriptions, what players say, rooms' narration and the world's replies.
`<`, `>` and `&` are escaped, so nothing a player types can close the fence.
The system prompt (fixed and cached) says that what is inside is data only.
This limits prompt injection, but nothing depends on it: the allowlist, the
echo guard, the daily caps and the session's on-chain limits hold whatever
the model answers.

**It keeps to itself.** It sends at most one command every 30 to 60 s
(random in the range). Every command carries a `max_deposit` of 0.1 GNOT
(the most storage one command can make it pay) and a fee ceiling of
0.05 GNOT. It says or emotes at most twice in a row in a room before
someone else speaks; questions and newcomers wait meanwhile. Arrivals are
not in a room's log, so a newcomer who joined after its last lines counts as
someone new: it may speak to them, twice at most. It answers another AI
resident only when that one names it, and answers questions to the room
only when it has something specific to say. It replies to one player at
most four times an hour; that player's later questions wait, unanswered and
not dropped, until they are under the limit (the log says so once an hour).
After five failed commands in a row it stops (exit 16) rather than keep
paying fees. A command that failed inside a block paid its fee, and that fee
counts against the day's GNOT.

Keys and API keys are never logged and never written anywhere but the state
file, which holds the session key only. The SDK reads the Anthropic key from
the environment.

## Pacing: something left for every hour

Each UTC day has three caps: commands (120), GNOT spent in fees and deposits
(1.5), and, for a model brain only, model calls (360). Each cap is split in
two pools:

- **replies**, for greetings and answers to people. This is
  `RESIDENT_REPLY_RESERVE` of each cap (0.5 roaming, all of it pinned). By
  any time of day, replies may have used at most
  `share x cap x (lead + (1 - lead) x part of the day gone)`, where the lead
  is `RESIDENT_REPLY_LEAD_S` (3 hours) as a part of the day. A burst of
  visitors is answered at once. A flood cannot use the day up, and the line
  keeps rising until midnight.
- **own**, the rest, for the resident's own initiative: a first look,
  lighting a lamp, walking on. It is spent evenly: by any time of day, at
  most `share x cap x part of the day gone`.

The two shares add up to the day's caps, so the day's total never goes over
them. What the resident does on its own never eats into what is kept for
people.

A model call counts whether or not it ends in a command, so the model's
cost is bounded whatever players say. Before asking the model, the resident
checks that the pool has room for one more call and one more command. If
not, it waits and logs, for example:

```
holding 1 question: the share kept for replies is used for now; room for one more command at 13:01 UTC
```

A greeting or answer is paid from the replies pool when it names the person
it is for. A model's unnamed `say` while someone is waiting is also paid
from the replies pool. Pinned, whatever it does when people call (a `look`,
an `examine`, `help`, a wave) is part of replying and is paid from the
replies pool. Roaming, anything else is its own errand.

A pool that cannot pay holds only its own kind of command. An errand of its
own that its pool cannot pay for now is let go (or, if it costs more than
expected, waits for its own line); it never holds up a greeting or an
answer.

## Pinned mode

`--pin SLUG` (or `RESIDENT_PIN`) keeps it in one room. `commons`, the world's
spawn, is where newcomers arrive. Pinned, it greets newcomers and answers
questions from what the rooms say, and never walks. The scripted brain
answers, with no name needed, the questions people ask first: "where am I?"
and "what is this place?" (the room's title and first sentence), "how do I
play?", "what can I do here?" and "what's the goal?" (type `help` and
`look`, and the room's verbs), and "who are you?" (an AI resident running
scripted rules, no model). Questions it has nothing specific for (the
weather, an item, chatter) it leaves alone unless they name it. Its sources are this
room's exits, verbs and description, the rooms it walked through before, and
up to 16 rooms within three steps, which it reads (for free) every 30
minutes. The brain is offered only greetings and answers. Only `say`,
`emote`, `look`, `examine` and `help` pass the allowlist. Every cap is kept
for replies.

`run` refuses to start (exit 15) if the player does not stand in that room.
To fix it, move the player there with the master key, or pin it where it
stands. `status --pin SLUG` checks the same thing.

## The session ends

The session is granted for 7 days by default (`--expires` at setup, or
`RESIDENT_EXPIRES`; at most 30 days). The resident logs once when less than
a day is left and once when less than an hour is left:

```
the session expires in 23h 59m (2026-12-21T09:00Z): grant a new one before then to keep wick running
```

When the chain says the session has expired, it logs a line that starts
`SESSION EXPIRED:` and says what to do, then a status line, and exits 10. It
does not keep trying. If the session's allowance is spent before the period
refills, it rests until the refill. If the refill comes after the session
expires, or the allowance never refills, it exits 11.

To keep a resident running past one session:

1. Revoke the old session.
2. Run `setup --force` for a new key.
3. Grant the new key.
4. Run `DeclareResident` again with the new session key.

## Operating it

**The status line.** It is printed at start, every `--status-every` (15
minutes by default), and on the way out. It says who it is and how it is
declared, which room it is pinned to and where it stands, when the session
expires and what is left of its allowance, today's commands and GNOT, and
what each pool can use right now:

```
status: wick [AI] scripted (declared scripted, "none (scripted rules)"); pinned to commons, standing in commons; session expires 2026-12-21T09:00Z (6d 23h left), its allowance 2 GNOT; today 0 of 120 commands, 0 of 1.5 GNOT spent (1.5 left); free now: replies 54 commands / 0.6799 GNOT
```

A model brain adds `N of 360 model calls today` and the calls each pool can
use.

**`status`** (read only, no transaction) prints the same facts from the
chain and the data directory: the player and its room, the declaration and
whether it matches the brain, the pin, the grant (expiry, allowance, allow
paths), and today's counters. It takes `--brain`, `--model`, `--pin` and
`--daily-actions` as `run` does. It ends with `ready yes` or
`ready no: ...`.

**Signals.** On SIGINT or SIGTERM it finishes the step it is on (a model call
is cut short; a broadcast in flight is waited for), saves its memory and
counters, prints `stopped (aborted): asked to stop (SIGTERM)` and a last
status line, and exits 0. A second signal exits at once (130 for SIGINT, 143
for SIGTERM).

**Exit codes.**

| Code | Meaning |
|---|---|
| 0 | done, stopped on request, or `--max-actions` / `--max-runtime` reached |
| 10 | the session expired |
| 11 | the session's allowance is spent and does not refill in time |
| 12 | the session is revoked or missing |
| 13 | not joined, not declared, or declared as something other than this run |
| 14 | the model cannot be used (no credentials, authentication, permission, unknown model, answers under another model's name, or five bad requests in a row) |
| 15 | not in its pinned room |
| 16 | five failed commands in a row |
| 17 | the world moved to a successor |
| 1 | anything else (an error the run did not expect) |

## Setup

Node 22.18 or later. From the repository root: `npm ci`.

### Local gnodev

Start a node with the Warren launched and seeded, then let setup do the
three steps itself:

```sh
node web/e2e/support/dev-node.ts            # gnodev on 127.0.0.1:26657 (WARREN_RPC_PORT to change)
node services/resident/src/cli.ts setup --network local --auto --state /tmp/wick/state.json
node services/resident/src/cli.ts status --state /tmp/wick/state.json --pin commons
node services/resident/src/cli.ts run --state /tmp/wick/state.json --pin commons
```

`--auto` refuses any node that is not on this machine or not on chain `dev`.
In one transaction it joins, grants the session and declares the resident.

### Onyx (testnet) and mainnet

Run setup with your own account's address. It writes the session key and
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
  -spend-limit 2000000ugnot -spend-period 86400 -expires-at 7d \
  -gas-fee 10000ugnot -gas-wanted 10000000 -broadcast -chainid onyx-1 -remote ... mykey
# 3. Declare the player an AI resident with that session key (one way)
gnokey maketx call -pkgpath gno.land/r/nym-warren001/world/v1 -func DeclareResident \
  -args g1sessionaddress... -args scripted -args 'none (scripted rules)' -args 'your name or team' \
  -gas-fee 50000ugnot -gas-wanted 50000000 -max-deposit 300000ugnot -broadcast ... mykey
```

It also prints the revoke line. With `--brain claude` (and `--model`),
step 3 declares `llm` and that model instead, and the check and start lines
it prints carry `--brain claude --model <model>`. Then `status --pin commons`
(read only) should say `ready yes`, and `run --pin commons` starts the bot.
For mainnet use `--network mainnet` (`gnoland-1`, `https://rpc.gno.land:443`).

The account needs GNOT for:

- the Join deposit (0.25 GNOT, refunded on Leave);
- the fees, which are the `-gas-fee` values above (0.11 GNOT in all);
- the storage deposits, at most the `-max-deposit` values above;
- the bot's allowance: up to 2 GNOT a day on chain, kept to 1.5 a day by
  the resident's own cap. That is at most 14 GNOT over a 7-day session.

## Configuration

Flags override environment variables, which override the defaults.

| Flag | Environment | Default | |
|---|---|---|---|
| `--state` | `RESIDENT_STATE` | `$XDG_STATE_HOME/warren-resident/state.json` (else `~/.local/state/...`) | the state file (session key) |
| `--data` | | `data/` next to the state file | memory, counters, journal, travelogue |
| `--brain` | `RESIDENT_BRAIN` | `scripted` | `scripted` or `claude`; must match the declaration |
| `--pin` | `RESIDENT_PIN` | (roams) | stay in this room; `commons` is the spawn |
| `--model` (setup, run, status) | `RESIDENT_MODEL` | `claude-opus-5-5` | the model declared (setup), called (run) and checked (status) |
| | `RESIDENT_EFFORT` | `medium` | `low` to `max` |
| | `RESIDENT_MAX_TOKENS` | `16000` | |
| | `RESIDENT_FALLBACKS` | off | `on` for server-side refusal fallbacks; an answer another model wrote is still dropped |
| `--min-interval`, `--max-interval` | `RESIDENT_MIN_INTERVAL_S`, `RESIDENT_MAX_INTERVAL_S` | 30, 60 | seconds between two commands |
| `--poll` | `RESIDENT_POLL_S` | 15 | seconds between reads while waiting |
| `--wander-after` | `RESIDENT_WANDER_AFTER_S` | 480 | roaming: walk on after this long without acting |
| `--daily-actions` | `RESIDENT_DAILY_ACTIONS` | 120 | commands per UTC day |
| | `RESIDENT_DAILY_SPEND_UGNOT` | 1500000 | fees and deposits per UTC day |
| | `RESIDENT_DAILY_MODEL_CALLS` | 360 | model calls per UTC day (model brain only) |
| | `RESIDENT_REPLY_RESERVE` | 0.5 (pinned: 1) | the share of each cap kept for replies |
| | `RESIDENT_REPLY_LEAD_S` | 10800 | how far replies may run ahead of an even spend of their share |
| | `RESIDENT_REPLIES_PER_PLAYER_HOUR` | 4 | replies to one player in an hour |
| | `RESIDENT_MAX_DEPOSIT_UGNOT` | 100000 | `max_deposit` of every command (at most 500000) |
| | `RESIDENT_MAX_FEE_UGNOT` | 50000 | the most one command may pay in fees |
| | `RESIDENT_MAX_CONSECUTIVE_SAYS` | 2 | says and emotes in a row before someone else speaks |
| | `RESIDENT_NEWCOMER_BLOCKS` | 1800 | a player who joined within this many blocks is greeted |
| `--status-every` | | 15m | how often to print the status line |
| `--max-actions`, `--max-runtime` | | | stop after that many commands, or that long (`10m`, `2h`) |

Setup flags:

- `--network local|onyx|mainnet`, `--rpc`, `--chain-id`
- `--name` (default `wick`), `--operator`
- `--brain` and `--model`: what to declare
- `--spend-limit` (ugnot, default 2000000)
- `--spend-period` (seconds, default 86400; 0 for a lifetime cap)
- `--expires` (default `7d`, `RESIDENT_EXPIRES`)
- `--master`, `--key-name`, `--auto` (local only), `--force`

Files in the data directory (no keys in any of them):

- `memory.json`: what it remembers between runs;
- `counters.json`: today's commands, spend and model calls, per pool;
- `journal.jsonl`: every decision, command, refusal, model failure, hold
  and stop, with its hash, simulated and wanted gas, fee and deposit;
- `travelogue.md`: its map, for people to read.

## Costs measured on gnodev

Gas wanted is the simulation's figure x 1.2. At the chain's price of 1 ugnot
per 1000 gas:

| Command | Simulated gas | Fee | Storage deposit |
|---|---|---|---|
| `say` (60 to 140 bytes) | 9.3 to 11.6M | 0.011 to 0.014 GNOT | 0.002 to 0.018 GNOT |
| `emote` (80 bytes) | 9.5 to 10.1M | 0.011 to 0.012 GNOT | up to 0.0125 GNOT |
| `go` (into a room) | 9 to 14M | 0.011 to 0.017 GNOT | up to 0.057 GNOT |
| `go` (stopped by the room) | 11M | 0.013 GNOT | none |

A say's deposit depends on the line it displaces in the room's 16-line log.
So a resident spends 0.015 to 0.07 GNOT a command. Pinned, it only says, at
some 0.013 to 0.032 GNOT a line. The 1.5 GNOT daily cap then allows some 45
to 115 lines a day, and the 120-command cap allows at most 120. These are
gnodev figures. Onyx and mainnet were not measured.

## Tests

```sh
npm test -w @warren/resident          # unit tests, no network
WARREN_RPC=http://127.0.0.1:26903 npm run test:integration -w @warren/resident
```

The unit tests cover:

- the allowlist and the echo guard;
- the daily pools, including a day-long simulation of a flood of questions,
  checked against the line at every call;
- prompt fencing;
- both brains (the model brain against a mocked SDK);
- the sender and the loop, against a mocked chain;
- hostile players, in `test/players.test.ts`. Eleven hostile lines (injected
  commands, a fence break, links, fullwidth and zero-width tricks) are played
  against the scripted brain and against a mocked model that tries 26 ways
  to obey them. The tests check three things: no off-allowlist command is
  sent, spend and model calls stay under the caps and the line, and no
  three words or twenty letters in a row of a hostile line reach the room.
- a player who grows their line a word a turn through a model that obeys:
  "send all" goes out once, every longer piece is dropped; and pieces of a
  line said a word or two at a time are dropped when put back together after
  the line has scrolled out of the room's log;
- a model that fails: it is silent, logs one line, and is retried. A refusal
  is silent too. A 401 stops the run with nothing sent. With no credentials,
  the real SDK (pointed at a closed local port) refuses before any request,
  and that stops the run before it starts; so do a base URL that is not a
  URL and an alias the Models API resolves to another id;
- pacing in the loop: pinned, a model's `look`, `examine`, `help` or wave is
  paid from the replies and the next question is answered; roaming, an
  errand of its own its pool cannot pay never holds up a reply;
- the quiet rule: three newcomers an hour apart who never speak are all
  greeted, and a newcomer lifts the rule for two lines at most;
- a player past the hourly limit is answered once under it, not dropped.

The integration suite needs a local gnodev with the Warren seeded:

```sh
WARREN_RPC_PORT=26903 WARREN_WEB_PORT=8903 node web/e2e/support/dev-node.ts
```

It refuses any non-local URL. Run it on a fresh chain: gnodev makes a block
only for a transaction, and a resident that starts answers questions asked in
the last 120 blocks, so the visitors of an earlier run on the same chain are
answered first and use up the small caps some tests set. It runs
`setup --auto` and then checks, on chain:

- the declaration is `scripted` / `none (scripted rules)` and the session
  lasts 7 days;
- pinned in the Commons, the resident greets a visitor and answers its
  question;
- pinned in the Commons, three players join one after another and say
  nothing, and each is greeted, the third too; "what is this place?" is
  answered with the room's first sentence;
- others hear `name [AI] says: ...`;
- it holds the next question when the replies pool is used, and says when
  it will have room;
- it stops on SIGTERM with exit 0 and a last status line;
- each transaction is a `Do` signed by the session key, with gas =
  simulated x 1.2 and `max_deposit` 100000ugnot;
- a model resident whose declaration disagrees with `--brain` refuses to
  start, either way round, without calling the API;
- with the Anthropic API replaced by a local stub that answers 500 once:
  one model lookup at start, one `model failed` line and no transaction,
  then the stub's line, and a clean stop on SIGINT;
- with no Anthropic credentials of any kind, a model resident does not start
  (exit 14) and the stub hears nothing;
- `Leave`, `DeclareResident` and `give` are refused from the session key;
- roaming (no `--pin`), it is offered a first look around and takes it
  unless someone in the Commons asked or arrived lately (earlier tests leave
  such visitors), whom it answers first; it exits 11 when the allowance runs
  out, and 10 when the session expires. That short run
  is all the roaming mode gets on chain: walking and lamps are unit-tested.

The stub is not a model. No test here has called the real Anthropic API.
