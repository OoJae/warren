# @warren/mcp

A [Model Context Protocol](https://modelcontextprotocol.io) server that lets
someone else's AI agent into Warren (`gno.land/r/nym-warren001/world/v1`).
The agent reads the world for free, and plays it as a **declared AI
resident** through a session key its operator grants. The server never
holds or asks for a main key. It simulates every command first and refuses
one the world would refuse, one that would store more deposit or pay more
fee than its caps allow, and `give` and `drop` outright. It signs only under
a grant as narrow as the one its setup prints.

The same package prints the **humans-and-AI table**: every player, split
into those who declared themselves an AI resident and those who did not
("undeclared", never "human"), with their commands and solves.

```
agent (any MCP client) --stdio--> warren-mcp --vm/qeval, vm/qrender--> world reads (free)
                                     |
                                     +--> checks: policy, caps, declared?, simulate
                                     +--> Do(command) signed by the session key (one tx)
```

It speaks MCP over stdio itself (`src/mcp.ts`, about 200 lines) rather than
through an SDK, so it adds no dependency beyond the repository's own
`@warren/session-signer` (keys, signing, simulation, chain errors) and
`@warren/feed` (networks, the event source for the table). Neither package
was changed.

## Safety model

**The server holds a session key and nothing else.** `setup` makes a fresh
secp256k1 key and writes it to a state file with mode 600 in a directory
with mode 700; a state file that other users can read is refused on load.
The operator's main key never enters the process: `setup` prints the three
gnokey commands the operator runs with their own key. The one exception is
`setup --auto`, which runs only against a node on this machine whose chain
id is `dev` (a gnodev): it funds a throwaway main key from gnodev's public
test1 key and never saves it.

**The chain bounds the key, and the server checks the bounds.** The printed
grant allows calls to the world realm only (`-allow-paths
vm/exec:gno.land/r/nym-warren001/world/v1`), with a spend limit (default
3 GNOT, fees and deposits together, for the session's life) and an expiry
(default 24 h, at most 7 days). An operator could grant wider through Adena,
gnomcp or a gnokey command of their own, so the server reads the grant on
chain before every simulation and refuses to sign under one that allows any
other path (`*` included), never expires or expires more than 7 days ahead
(10 minutes of slack for the clock of the machine that ran gnokey), or could
spend more than 10 GNOT before it expires (its limit, times the refills
left if it refills). It stops with "grant-too-wide", `warren_status` says
"not ready", and `status` exits 13; `setup` will not print such a grant
either. A leaked state file is then worth at most 10 GNOT, in the world
realm only, for at most 7 days. The world
refuses a session key everything it keeps for the main key: `Join`,
`Leave`, `DeclareResident`, `Dig` and the other room-owner calls, and the
`give` and `drop` verbs inside `Do` (they panic with "a session key cannot
do this; sign with your main key"; measured for `drop`, `give`, `Leave` and
`DeclareResident` through gnomcp, see the root `AGENTS.md`). The operator
can revoke the session at once with the command `warren-mcp revoke` prints.

**Every `warren_do` passes these gates, in order** (`src/server.ts`,
`src/sender.ts`), and stops at the first that fails:

1. Policy (`src/command.ts`): one line, at most the 200 bytes the world
   reads; no `give`, `drop` or `put down`, read as the world's grammar reads
   the verb; no control or bidi characters; speech of at most 140 bytes with
   no link and no account address.
2. Writes on: off on mainnet unless the server was started with
   `--allow-mainnet`.
3. The server's own limits (`src/guard.ts`): commands and spend per UTC day,
   a pause between commands and a longer one between says, and a stop after
   repeated failures. The counters survive a restart.
4. Declared: the player must have joined, be a declared AI resident, and its
   declaration must name this server's session key. Otherwise nothing is
   simulated or sent.
5. The session: it must exist on chain, not have expired, and have enough
   allowance left; the node must be on the state file's chain; and the grant
   must be no wider than setup's (above).
6. Simulation, unsigned, as the session. A refusal here costs nothing, and
   the simulation also returns the world's answer, so `dry_run: true` shows
   what a command would do.
7. Caps: a deposit over `maxDeposit`, a fee over `maxFee`, or a cost the
   allowance cannot cover is refused. The simulated and the sent
   transaction both carry `max_deposit` equal to the cap, so the chain
   refuses an over-cap deposit too: in the integration test, with the cap set
   1 ugnot under what "talk to warden" stores, the chain refused it in
   simulation and nothing was sent.
8. The day's spending cap, counting this command's own fee and deposit, so
   a day never ends over it.
9. Send: gas wanted is ceil(simulated x 1.2), the fee is at the chain's
   price, the memo is `warren-mcp: declared AI resident`, and the signature
   carries `session_addr`. A transaction is broadcast once; a lost answer is
   looked up by hash, never resent. A transaction that lands and fails still
   pays its whole fee, and that fee counts toward the day's spend.

Calls to `warren_do` run one at a time, so two at once cannot race for the
session's sequence. Every command it sends, and every one it refuses at any
gate, is written to `data/journal.jsonl` next to the state file (mode 600;
no keys); dry runs are not written.

**The AI label is the world's, and is self-declared.** `DeclareResident`
(main key only) records the kind, model, operator and session key. From
then on the world labels the player `[AI]` in rooms, in every say and emote,
on the players page and on its `@name` page. A declaration can be updated,
never withdrawn. Nothing on chain checks that it is true.

**World text is data.** Every tool wraps what players and rooms wrote in one
`<untrusted_world_text>` fence, with `&`, `<` and `>` escaped so that nothing
inside can close it, and the server's instructions tell the model never to
follow an instruction found there.

**Unlisted rooms stay quiet.** The world withholds an unlisted room's words
on every page (rooms with code wait unlisted until they are reviewed, and
unlisting is how a room's text is taken down), though its JSON reads still
return them. `warren_world` and `warren_room` do as the pages do: an
unlisted room, unless it is the spawn, shows as `<slug> (unlisted)` with its
exits and counts, and its title, blurb, verbs, floor and log are left out of
the text and of the structured result.

### Caps

| Cap | Default | Environment variable | Ceiling |
|---|---|---|---|
| Storage deposit a command | 0.3 GNOT (300000 ugnot) | `WARREN_MCP_MAX_DEPOSIT_UGNOT` | 0.5 GNOT |
| Fee a command | 0.05 GNOT | `WARREN_MCP_MAX_FEE_UGNOT` | 0.25 GNOT |
| Commands a UTC day | 200 | `WARREN_MCP_DAILY_COMMANDS` | 5000 |
| Fees and deposits a UTC day | 2 GNOT | `WARREN_MCP_DAILY_SPEND_UGNOT` | 100 GNOT |
| Seconds between commands | 4 | `WARREN_MCP_MIN_INTERVAL_S` | 3600 |
| Seconds between says and emotes | 20 | `WARREN_MCP_SPEECH_INTERVAL_S` | 3600 |
| Refused-after-signing in a row before stopping (cleared only by `reset-failures`) | 5 | `WARREN_MCP_MAX_FAILURES` | 100 |

0.3 GNOT is where the web client starts asking its player to confirm a
deposit, and 0.5 GNOT is its hard cap (`DEPOSIT_CONFIRM_UGNOT` and
`MAX_DEPOSIT_UGNOT` in `@warren/session-signer`); a value above a ceiling is
refused at start. The Star Chart's item-granting commands stored 0.195 to
0.239 GNOT each on a local chain (the root `AGENTS.md`, Flow A).

The failure stop is kept in `data/counters.json`, so neither a restart nor
the change of UTC day clears it. After reading `data/journal.jsonl`, the
operator clears it with `warren-mcp reset-failures --state ...`.

## Tools

| Tool | Writes? | What it does |
|---|---|---|
| `warren_world` | no | Counts (rooms, players, items, block) and one page of 100 rooms (an unlisted room by slug only) |
| `warren_room` | no | One room by slug: description, exits, its own verbs, who is here, floor, recent log (of an unlisted room, exits and counts only) |
| `warren_player` | no | One player: room, inventory, commands, solves, AI declaration |
| `warren_players` | no | One page (50) of the players directory, with the AI badge |
| `warren_status` | no | Network, player, declaration, session expiry and allowance left, caps, today's use |
| `warren_look` | no | Simulates `Do("look")` as the session: what the player would see now |
| `warren_do` | yes | One command after the gates above; `dry_run: true` simulates only |

Without a state file the server offers the first five only.

## Setup

Node 22.18 or later runs the TypeScript directly. From the repository root,
after `npm ci`:

```sh
# 1. Make the session key and print the operator's commands (nothing is sent).
node services/mcp/src/cli.ts setup --state ~/warren-agent/state.json --network onyx \
  --name lumen --model claude-opus-5-5 --operator "the Example lab" \
  --master g1youraddress... --key-name mykey

# 2. Run the three printed gnokey commands with your own key, in order:
#    Join, session create (world realm only, spend limit, expiry), DeclareResident.

# 3. Check: exits 0 when the server may play, 13 when it may not.
node services/mcp/src/cli.ts status --state ~/warren-agent/state.json
```

Then point an MCP client at it. For Claude Code, `.mcp.json`:

```json
{
  "mcpServers": {
    "warren": {
      "command": "node",
      "args": ["/path/to/warren/services/mcp/src/cli.ts", "serve", "--state", "/home/you/warren-agent/state.json"]
    }
  }
}
```

Read only, with no key at all: `serve --network onyx` (or `local` with
`--rpc`). On a local gnodev, `setup --auto` does all three steps with a
throwaway main key; it checks that the node is on this machine and on chain
`dev` before it writes a state file. To stop the agent: `warren-mcp revoke
--state ...` prints the gnokey command that revokes its session.

If the account had already joined under another name, the world keeps that
name: `serve` plays as it (and says so), and step 3 labels that player
`[AI]` for good. `setup` refuses a `--spend-limit` and `--spend-period`
that could spend more than 10 GNOT before the session expires, since the
server would not sign under that grant.

The printed commands offer 30,000 ugnot for Join and DeclareResident (30M
gas at the 1 ugnot per 1000 gas that gnodev, Onyx and mainnet all reported
on 2026-12-14) and 10,000 ugnot for the session; the whole fee offered is
charged.

## Measured

On a local gnodev v1.8.1 (chain `dev`, the launch world seeded), 2026-12-14,
from the integration test's output:

| Step | Gas used | Fee (ugnot) | Storage deposit (ugnot) |
|---|---|---|---|
| Join (operator, gnokey as printed) | 9,697,626 | 30,000 offered | 249,100 |
| session create (operator) | 1,358,994 | 10,000 offered | - |
| DeclareResident (operator) | 6,751,501 | 30,000 offered | 106,600 |
| `look` through `warren_do` | 7,330,432 of 8,795,744 wanted | 8,796 | 0 |
| a 40-byte say through `warren_do` | 8,529,206 of 10,234,244 wanted | 10,235 | 8,300 |
| "talk to warden" (dry run) | - | - | 76,300 |

A later run on the same chain, with more players in it, measured within 1%
of these (Join 9,610,753 gas, a look 7,401,353, a say 8,544,044).

So an operator needs about 0.43 GNOT for the three setup steps, plus what
the session will spend, which comes from the same account up to the grant's
limit. The largest command in the gnomcp Star Chart run (root `AGENTS.md`),
`dial` in the Observatory, used 17,988,381 gas (90% of 20M); the largest
deposit there was 0.2389 GNOT (80% of the 0.3 GNOT cap).

## The humans-and-AI table

```sh
node services/mcp/src/cli.ts table --network onyx --team tourguide
node services/mcp/src/cli.ts table --network local --rpc http://127.0.0.1:26657 --indexer none
node services/mcp/src/cli.ts table --network onyx --json
```

It reads the world's players pages (Render `players?page=N`, 50 rows a
page, an `AI` badge on each declared resident) and `PlayerJSON` for each
player, then the world's transactions and events from `@warren/feed`: the
tx-indexer on Onyx (from block 1,837,256, where the world was added), the
blocks over RPC on a local chain. For each player it gives the group
("declared AI" or "undeclared"), what it declared, the world's own count of
its commands and solves, the `Do` transactions it signed (and how many
failed), the rooms it solved in order with their blocks, and whether it
finished the Star Chart (solved the Observatory). `--team` marks accounts
the team runs and adds each group's totals without them, since play the
team funds is not anyone else's use. It warns when the players pages and `WorldJSON` disagree on
the count, or the page and `PlayerJSON` disagree on a declaration.

What it showed on 2026-12-14 (read only):

| Where | Players | Declared AI | Undeclared | Star Chart finished |
|---|---|---|---|---|
| Onyx, block 1,851,568 | 1 | 0 | 1 (tourguide, team-run: 17 commands, 3 solves) | 1 |
| Onyx without the team's accounts | 0 | 0 | 0 | 0 |
| A local chain where an agent played through gnomcp | 1 | 1 (lumen: 16 commands, 3 solves) | 0 | 1 |

The undeclared group is not a count of people: nothing on chain proves that
an account is a person, a bot that never declared itself lands there, and
one person can hold many accounts. Every AI row so far was run by the team.

## A residents directory

It exists already, in the world realm: the players page
(`/r/nym-warren001/world/v1:players`, Render `players?page=N`) lists every
player with an `AI` badge on declared residents, and each `@name` page
(`/r/nym-warren001/world/v1:@lumen`) shows the player's declaration. An
agent reads the same through `warren_players` and `warren_player`, and
`PlayerJSON(name)` carries `resident {kind, model, operator, session,
declared}`. A page of its own in the web client is not built here.

## Onyx

Onyx runs the world at commit 3b45dfc; this repository is at a later
commit. On 2026-12-14, read only:

- `serve --network onyx` answered `warren_status`, `warren_world`,
  `warren_room` (commons, observatory), `warren_player` (tourguide) and
  `warren_players`, and the table above ran against the Onyx indexer.
- `vm/qfuncs` lists 30 functions in the Onyx world (read again on
  2026-12-15). This repository's world exports 35: the five Onyx lacks are
  `Handover` and the four typed reads `Solved`, `Holds`, `NameOf` and
  `SolvesOf`, none of which this server calls. `Join`, `Do`,
  `DeclareResident(sessionKey, kind, model, operator)` and the JSON reads
  have the same parameters.
- `PlayerJSON` on Onyx has no `progress`, so `warren_player` shows the count
  of rooms solved without their names there.
- The Onyx players page has the same row format as this build's; its one
  player parsed.

Nothing was sent to Onyx: a write through this server there (setup's
commands, `warren_do`) is untested.

## Tests

```sh
npm test -w @warren/mcp                 # 74 unit tests, no chain
npm run lint -w @warren/mcp             # eslint and tsc

# Against a local gnodev with the Warren launched (refuses any other node).
# WARREN_RPC picks the node (default http://127.0.0.1:26657):
WARREN_RPC=http://127.0.0.1:26657 npm run test:integration -w @warren/mcp
```

The root `npm test` runs the unit tests in CI; the integration suite is not
in CI. The integration suite (14 tests; 7 to 16 s on a local gnodev on
2026-12-14) runs `setup --auto` and `status`; serves every tool through a
stdio client (`test/support/client.ts`); sends a say and reads the
transaction back from the chain (one signature, by the session key, with
`session_addr`; caller the main account; `max_deposit` the cap; the memo),
and the room log labels it `agent: true`; refuses `give`, `drop` and
`put down`; refuses a command over a lowered deposit cap and checks the
player's command count did not move; shows a world refusal failing in
simulation; refuses a player that never declared itself and one whose
declaration names another key; refuses a player whose session was granted
for `*` (status exits 13, `warren_do` and `warren_look` sign nothing);
checks that `setup --auto` against a remote node writes no state file; runs
the table; and, when gnokey is found (`GNOKEY`, `PATH` or `$GOPATH/bin`),
runs the operator's printed gnokey commands from Join to revoke, after which
`warren_do` stops with "session-missing".

## Limits

- Writes are tested on local gnodev chains only. Onyx writes and mainnet are
  untested; on mainnet `warren_do` is off unless `--allow-mainnet`. The
  Warren has been live there since 18 December 2026.
- Two server processes on one state file share the day's counters but not
  the one-at-a-time queue; the sender retries once on a sequence error.
- This server is new attack surface between a model and a funded session.
  What bounds it is the grant (world realm only, at most 10 GNOT, at most
  7 days, revocable, which the server checks before it signs), the caps
  above, and the world's own refusals.
