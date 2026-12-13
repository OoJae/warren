# notifier

The notifier turns the world's events into pings. The one it exists for: **someone escaped your room** (a `Solved` event), sent to the room's owner. It also reports new visitors, tips, new ways dug into a room, flags, new rooms and listings, and anything else the world emits.

It reads `gno.land/r/nym-warren001/world/v1` by default, through the network's tx-indexer when it has one, else by scanning blocks over JSON-RPC. It holds no keys and signs nothing.

## What it sends

| Event | Headline | Matched by |
|---|---|---|
| `Solved` | Someone escaped your room: *cyrus solved library.* | the room |
| `Enter` | New visitor: *cyrus walked into library from threshold.* (first visits only, unless `firstVisitOnly: false`) | the room walked into |
| `Tip` | A tip: *library got a tip of 2 GNOT from g1...* | the room |
| `Dig` / `Undig` | A new way in: *g1... dug a way into library from threshold (east).* | the room the way leads into |
| `Flag` | A room was flagged: *ada flagged hog for the stewards.* | the room |
| `Register` | A new room: *lantern (gno.land/r/...) was registered by g1..., unlisted until the stewards review its code.* | the room |
| `Listed` | A room was listed / unlisted | the room |
| `Say` / `Emote` | Someone spoke: *cyrus said in library: "..."* | the room |
| any other world event (`Grant`, `Transfer`, `Join`, `Policy`, ...) | the event's name and its attributes | the room, if it has one |

Each notice carries the height, the tx hash and a link to the room's record on gnoweb (`<gnoweb>/r/nym-warren001/world/v1:room/<slug>`).

Only events the world realm itself emitted count. A room's code can emit events too, but they carry the room's package path, so a room cannot forge a `Solved` or a `Tip`.

## Configuration

JSON, or YAML when the file ends in `.yaml` or `.yml`. A value written `env:NAME` is read from the environment, so webhook URLs and tokens need not sit in the file. See `examples/notifier.yaml`.

```yaml
network: onyx                 # local | onyx | mainnet (default local)
# rpc, indexer, gnoweb, chainId, world: override the network's ("indexer: none" scans blocks over RPC)
state: notifier-state.json    # relative to this file
start: latest                 # first run: "latest" (only what happens from now on) or a height
pollSeconds: 5

sinks:
  console: { type: stdout }
  discord: { type: discord, url: "env:DISCORD_WEBHOOK_URL", username: Warren }
  hook:
    type: webhook
    url: https://example.org/warren
    headers: { Authorization: "env:HOOK_TOKEN" }

subscriptions:
  - name: my rooms
    owners: [g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5]   # every room these accounts own
    events: [Solved, Enter, Tip, Dig, Flag]
    sinks: [discord]
  - name: the library
    rooms: [library]              # slugs or package paths
    events: [Solved, Say]
    sink: console
  - name: world news
    events: [Register, Listed]    # no rooms and no owners: every room
    sink: hook
```

Subscription keys:

| Key | |
|---|---|
| `events` | world event names (required) |
| `sink` / `sinks` | sink names (required) |
| `rooms` | room slugs or package paths |
| `owners` | owner addresses: every room they own, including rooms they register later |
| `firstVisitOnly` | `Enter`: only a player's first visit to the room since the notifier began (default `true`) |
| `includeOwn` | also notify the `owners` about what they signed themselves, such as their own tips and digs (default `false`) |
| `name` | shown in the JSON webhook's body |

An event that matches several subscriptions goes to each sink once, worded by the first subscription that routes it there. Unknown keys, unknown events, sinks that are not defined, malformed addresses and non-http(s) URLs are refused at start.

## Sinks

- **stdout**: one line per notice, `[h199] Someone escaped your room: cyrus solved library. <url> (tx ...)`.
- **discord**: a Discord-compatible webhook (`POST {content, username, allowed_mentions, flags}`).
- **webhook**: a JSON `POST` of the event: `{id, type, subscription, headline, text, attrs, room, height, tx, caller, url}`, with any extra headers.

Webhook requests time out after 10 seconds and do not follow redirects. Logs show a webhook's host only, never its path (Discord webhook URLs carry their secret in the path).

### Players' words

Names, chat text, directions, item names and room slugs come from players and room authors. Every sink strips control, zero-width and bidi characters, joins lines into one and caps each piece of text. For Discord, the notifier also:

- sends `allowed_mentions: {parse: []}`, so nothing pings, and puts a zero-width space after every `@`, so `@everyone`, `@here` and `<@id>` do not even render as mentions;
- escapes Markdown (`* _ ~ \` | > # - < : [ ] ( ) ! .` and `\`), so text cannot bold, spoil, quote, make headings or code blocks, form masked links, or form `<@id>`, `<#channel>` or `<t:...>` tags;
- breaks `://` with a zero-width space, so a bare URL does not autolink, and sets the suppress-embeds flag;
- keeps the message under Discord's 2000 characters.

## Delivery, cursor and dedupe

The state file holds the last height fully handled, the deliveries made (`<tx hash>#<event index>|<sink>`, the last 20,000), the rooms each player has entered (for first-visit pings), and deliveries waiting for a retry. It is written atomically after every transaction that sent something and after every batch.

- A restart resumes after the saved height. `--from H` reads again from `H`. Deliveries already made are not repeated, so reading a height twice sends nothing twice.
- A sink that fails (an HTTP error, a timeout) gets the notice again later: 5 seconds after the first failure (or Discord's `retry_after`), then 10 seconds, doubling up to 15 minutes, never sooner than a `retry_after`. After 8 attempts the notice is dropped, with a log line. Waiting retries survive a restart.
- The state file names its chain and world; the notifier refuses a state file written for another.
- Delivery is at least once: a crash between a sink accepting a notice and the state being saved can repeat that one notice.

## Run

Node 22.18 or newer. From the repository root, `npm ci` once, then:

```sh
cd services/notifier
node src/cli.ts --config notifier.yaml          # follow the chain (Ctrl+C stops it)
node src/cli.ts --config notifier.yaml --once   # catch up to the latest height, deliver, exit
node src/cli.ts --config notifier.yaml --from 1 # read again from height 1; notices already sent are not sent again
```

| | chain | RPC | indexer | gnoweb |
|---|---|---|---|---|
| `local` | `dev` | http://127.0.0.1:26657 | none (blocks over RPC) | http://127.0.0.1:8888 |
| `onyx` | `onyx-1` | https://rpc.onyx.testnets.gno.land:443 | https://indexer.onyx.testnets.gno.land/graphql/query | https://onyx.testnets.gno.land |
| `mainnet` | `gnoland-1` | https://rpc.gno.land:443 | https://indexer.gno.land/graphql/query | https://gno.land |

**Local.** Against a plain `gnodev` the `local` defaults work. Against the seeded dev node (`node web/e2e/support/dev-node.ts`), set `rpc: http://127.0.0.1:29557` and `gnoweb: http://127.0.0.1:9677`, or the ports you gave it. Without an indexer the notifier reads blocks over RPC: it asks for block headers 20 at a time and fetches only blocks that have transactions.

**Onyx / mainnet.** Set `network: onyx` or `network: mainnet`. History comes from the indexer, so `start: 1` replays everything the world has done.

At start the notifier reads the world's room directory (`RoomsJSON`) to match rooms by slug and owner. If the world answers no reads, rooms are learned from `Register` and `Transfer` events as they come.
