# warden

The warden watches the world's traffic and reports rooms that abuse their visitors. It reads the chain, writes a report, and prints the exact `Flag` call a player or steward can run. It holds no keys and signs nothing.

It reads `gno.land/r/nym-warren001/world/v1` by default (`--world` for another), through the network's tx-indexer when it has one, else by scanning blocks over JSON-RPC.

## What it finds

Every world call (`Do`, `Join`, `Tip`, `Flag`, ...) is read with its gas, its result and the chain's own storage events. A command is placed in a room from the world's events: where the player stood (`Join`, `Enter`, `Leave`), where they walked to, or, for a panic, the frame in the VM's stack trace that called into room code.

| Finding | What it means | Evidence |
|---|---|---|
| **siphon** | Visitors' commands grew the room realm's storage, and the storage deposit for it was charged to them: the deposit goes to whoever signs. The warden sums the bytes and GNOT per payer, and counts commands that a visitor's `-max-deposit` cap stopped (those still show what the room tried to take). Growth the room's owner paid for in their own room does not count. | tx hash and height of each charge, payer table |
| **gas-bomb** | Commands into the room used far more gas than a normal command: at least `factor` times the median successful `Do` and at least `minGas`, or ran out of gas. `minTxs` such commands flag the room. | the heaviest commands, with gas used of gas wanted |
| **panicky** | The room's own code (its handler or describe func) panicked on at least `minPanics` commands, and on at least `minRate` of its commands. The panic value is the room's text, so the warden reads the real stack frames, not the message. A command the world rejected (below) is not a panic. | each panic's tx |
| stateless / stateful | **stateless**: at least `minCommands` visitor commands ran the room's code and none grew its storage. **stateful**: some did, below the siphon threshold. **no code**: the room has no handler or describe func. **unobserved**: too little traffic to say. | |

Failed commands are split into panic (room code), rejected (the world refused what the room's code handed it), deposit (a cap refused the storage), gas, refused (the world said no to the player: not joined, no exit, ...) and other.

A command is **rejected** when the world itself raised the panic inside its call into the room: the room's code returned a reply that breaks the room contract (too many lines, an exit the room does not have, a scene state its picture cannot show, ...), or called back into the world while it ran. Nothing the room asked for was applied. The warden tells this from a panic by the frame where the panic was raised, the first after `panic: <value>` in the VM's trace, read past the whole value (the chain's error is that same value): a world frame there is the world's refusal, a room frame the room's panic. A room cannot fake it, since its own frame always follows its own panic's value. The Rogues' Gallery (`gno/r/nym-warren001/checks/v1`) is a room built of such replies; `test/fixtures/gallery-refusals.json` is its seven refusals recorded on gnodev.

## Output

- Markdown (`--md FILE`, else stdout): flagged rooms first, with payers, evidence (full tx hashes), the `Flag` command, a gnoweb link that opens the `Flag` form filled in, and the stewards' `Propose("unlist", ...)` call; then a table of every room.
- JSON (`--json FILE`): the same, per room: commands, visitors, failures by kind, gas median/max/ratio, storage charged/attempted/owner-paid/freed, payers, panics, heavy commands, verdicts, the flag calls.

Players' words (command text, names, room titles, panic values) are escaped in the Markdown and capped.

A printed flag looks like this:

```sh
gnokey maketx call -pkgpath gno.land/r/nym-warren001/world/v1 -func Flag -args hog \
  -args 'warden: siphon: visitors paid 2.0444 GNOT for 20444B (h211 QeIitIhA)' \
  -gas-fee 1000000ugnot -gas-wanted 30000000 -max-deposit 300000ugnot \
  -broadcast -chainid dev -remote http://127.0.0.1:26657 YOUR_KEY
```

Any joined player may flag a room, once per room, with a reason up to 140 bytes. A flag stores about 870 bytes (0.087 GNOT of deposit at 100 ugnot per byte). A flag only records the reason; the stewards decide whether to unlist the room.

## Run

Node 22.18 or newer. From the repository root, `npm ci` once, then:

```sh
cd services/warden
node src/cli.ts report [options]     # one report of the heights asked for, then exit
node src/cli.ts watch  [options]     # follow the chain; prints a FLAG block when a room first crosses a threshold
```

| Option | |
|---|---|
| `--network local\|onyx\|mainnet` | which chain (default `local`) |
| `--rpc URL` | JSON-RPC endpoint (for the world's reads, and for blocks when there is no indexer) |
| `--indexer URL\|none` | tx-indexer GraphQL endpoint; `none` scans blocks over RPC |
| `--gnoweb URL` | gnoweb, for the Flag links |
| `--chain-id ID` | for the printed gnokey calls |
| `--world PATH` | the world realm |
| `--from H` / `--to H` | heights (default 1 to the latest) |
| `--config FILE` | thresholds (below) |
| `--md FILE` / `--json FILE` | where to write the reports; watch mode rewrites them after each batch |
| `--interval SECONDS` | watch: seconds between polls (default 10) |
| `--no-reads` | do not read the room directory (`RoomsJSON`) from the world; rooms are learned from events |

Networks:

| | chain | RPC | indexer | gnoweb |
|---|---|---|---|---|
| `local` | `dev` | http://127.0.0.1:26657 | none (blocks over RPC) | http://127.0.0.1:8888 |
| `onyx` | `onyx-1` | https://rpc.onyx.testnets.gno.land:443 | https://indexer.onyx.testnets.gno.land/graphql/query | https://onyx.testnets.gno.land |
| `mainnet` | `gnoland-1` | https://rpc.gno.land:443 | https://indexer.gno.land/graphql/query | https://gno.land |

**Local.** Against a plain `gnodev` the defaults work. Against the seeded dev node (`node web/e2e/support/dev-node.ts`, ports 29557 and 9677 by default):

```sh
node src/cli.ts report --rpc http://127.0.0.1:29557 --gnoweb http://127.0.0.1:9677 --md report.md --json report.json
```

**Onyx / mainnet.** Read-only; the indexer is used for history:

```sh
node src/cli.ts report --network onyx --md onyx.md --json onyx.json
node src/cli.ts watch  --network mainnet --from 2265000
```

A full history read on Onyx takes about 10 to 25 seconds while the world has little traffic. If the world package is not running on the chain (Onyx parks new packages as "inert" until a package approver enables them), the report says so.

## Thresholds

A JSON file (`--config`), each key optional; unknown keys are refused. The defaults:

```json
{
  "siphon": { "minUgnot": 100000 },
  "gasBomb": { "factor": 3, "minGas": 30000000, "minTxs": 2 },
  "panics": { "minPanics": 3, "minRate": 0.25 },
  "stateless": { "minCommands": 5 },
  "evidence": 8
}
```

`gasBomb.norm` fixes the normal command's gas instead of the median (with fewer than 10 successful commands the median is not trusted and 10M is used). `evidence` is how many evidence items each finding keeps. See `examples/thresholds.json`.

## Limits

- The siphon finding needs the chain's storage events (`StorageDepositEvent` / `StorageUnlockEvent`, one per realm per message). gnodev v1.8.1 and Onyx emit them, and both indexers serve them.
- Storage charged to a realm that is a room counts for that room. Storage charged to another realm (a package the room writes to) counts for the room the command ran in.
- Commands are placed in rooms from the world's events since the first height read. Reading from a later height, players who joined earlier are placed by their next move or panic; until then their commands count as "not placed in a room".
- Rejected commands are checked on gnodev over JSON-RPC only, where a failed transaction's error is the panic value itself. From an indexer whose error text differed, a rejection would read as a panic, as it did before the split.
- Gas bombs are tested on synthetic traffic only: no room on the local chain is one, and a test room cannot be registered without the owner key it names.

## Tests

`npm test` runs on recorded traffic from a local gnodev (`../feed/test/fixtures/gnodev-world.json`: the e2e story, two hoards in the hog, the liar's panics, tips and a flag; `test/fixtures/gallery-refusals.json`: the Rogues' Gallery's refused commands) and synthetic transactions.
