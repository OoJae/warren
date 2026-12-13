# feed

What the warden and the notifier share: reading the world's transactions from a gno.land chain, and decoding them.

- `Indexer`: the tx-indexer's GraphQL API (`getTransactions`), paged by (height, index).
- `Rpc`: Tendermint JSON-RPC (`status`, `blockchain`, `block`, `block_results`, `abci_query`), for chains without an indexer (a local gnodev), and for the world's reads (`vm/qeval_json`, `vm/qpkgmeta_json`).
- `sourceFor(network)`: the indexer if the network has one, else blocks over RPC; `follow()` polls either from a height on.
- `decodeTx`: amino-binary transactions (`/vm.m_call`, `/vm.m_addpkg`, `/vm.m_run`, `/bank.MsgSend`), hashed as gnokey prints them (base64 SHA-256).
- `worldEvents(tx, world)`: the world's 24 event types, typed, keeping only events whose package path is the world itself. A test checks the table against every `wd.event(...)` call in `gno/r/nym-warren001/world/v1`.
- `RoomBook`: rooms by path and slug, owners and listing, from `RoomsJSON` and from `Register` / `Transfer` / `Listed` events.
- `plainText`: players' text made one line, without control, zero-width or bidi characters, capped.

## The indexer

Onyx and mainnet run the same tx-indexer schema (checked by introspection): `getTransactions(where: FilterTransaction!, order: {heightAndIndex: ASC|DESC}, limit)` and `latestBlockHeight`. A transaction has `hash`, `block_height`, `index`, `success`, `gas_wanted`, `gas_used`, `messages { typeUrl route value }` and `response { log error events }`. Messages are a union (`MsgCall`, `MsgAddPackage`, `MsgRun`, `BankMsgSend`, ...); events are a union (`GnoEvent`, `StorageDepositEvent`, `StorageUnlockEvent`, `TransferEvent`, ...).

The world's traffic is selected as an `_or` of: a `MsgCall` to the world (`typeUrl: {eq: "exec"}` with `messages.value.MsgCall.pkg_path`), a `GnoEvent` from the world, and a `StorageUnlockEvent` of a known room (refunds the owner earns outside the world). A nested `MsgCall` filter on its own also matches transactions whose message is not a `MsgCall` at all (it holds vacuously), hence the `typeUrl` condition; every result is checked again client-side.

`https://indexer.gno.land/graphql/query` is mainnet's (chain `gnoland-1`, tracking the head); `https://indexer.onyx.testnets.gno.land/graphql/query` is Onyx's.

## Tests

`test/fixtures/` holds real responses: Onyx indexer pages (`onyx-indexer.json`), raw gnodev blocks and results (`gnodev-rpc.json`), and the decoded world traffic of a seeded local gnodev (`gnodev-world.json`), which the warden's and notifier's tests also use.
