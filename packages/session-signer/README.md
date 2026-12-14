# @warren/session-signer

Pop-up-free play for a Gno.land realm. The player's wallet (Adena, or a key
held in the page) approves **one** transaction that creates a *session key*:
a fresh secp256k1 key the chain lets act for the player's account, but only
on one realm, only up to a spending allowance, and only until it expires.
From then on the page signs each command with the session key, and the realm
sees the player's own address as the caller.

The package is browser-first TypeScript (ESM, strict), tested in Node. It
builds and signs `/vm.m_call`, `/auth.m_create_session` and
`/auth.m_revoke_session`, sizes gas from a simulation, broadcasts without
ever sending a command twice, keeps keys in an encrypted IndexedDB vault, and
turns every chain or wallet failure into a typed error with a plain-English
message. Design: `docs/design-web.md` §4.

- [Usage](#usage)
- [Security model](#security-model)
- [API](#api)
- [Errors](#errors)
- [Using it in a browser](#using-it-in-a-browser)
- [Adena: verified and not](#adena-verified-and-not)
- [Testing](#testing)
- [Notes for tm2-js-client and gno-js-client](#notes-for-tm2-js-client-and-gno-js-client)

## Usage

```ts
import {
  adenaSigner, callMessage, createRpc, grantMessage, newSessionKey, openVault, revokeMessage, sessionId, sessionSigner,
  WarrenTxError, type AdenaLike,
} from "@warren/session-signer";

const WORLD = "gno.land/r/nym-warren001/world/v1";
const rpcUrl = "https://rpc.onyx.testnets.gno.land:443";
const rpc = createRpc(rpcUrl);
const { chainId, time } = await rpc.status(); // time: the latest block's, which expiries are judged by

// Once: the master account grants a session scoped to the world (one approval in Adena).
const adena = (window as unknown as { adena: AdenaLike & { GetAccount(): Promise<{ data: { address: string; publicKey?: { value: string } } }> } }).adena;
const { data: account } = await adena.GetAccount();
const master = adenaSigner(adena, { rpc, chainId, rpcUrl, address: account.address, pubKeyB64: account.publicKey?.value ?? null });
const key = newSessionKey();
await master.send([
  callMessage(master.address, WORLD, "Join", ["mira"]),                // optional: join in the same approval
  grantMessage({
    master: master.address, sessionPub: key.pub, worldPath: WORLD,
    spendLimitUgnot: 5_000_000n, spendPeriodSec: 86_400,               // 5 GNOT a day, fees and deposits included
    expiresAt: time + 7 * 86_400,                                      // a week
  }),
], "warren: join and grant a play session");
const vault = await openVault();
await vault.saveSession(chainId, master.address, key);

// Every command: no pop-up.
const signer = sessionSigner(rpc, chainId, master.address, WORLD, key);
try {
  const sim = await signer.simulate("Do", ["look"]);   // refusals surface here, before anything is paid
  const out = await signer.send("Do", ["look"], sim);  // gas = ceil(used × 1.2) + 500k
  render(out.returns[0] ?? "");                         // the realm's answer: untrusted text, render as text
} catch (e) {
  if (!(e instanceof WarrenTxError)) throw e;
  showError(e.message, e.action);                       // e.g. "Your play session expired." + "renew"
}

// After a reload: the key comes back from the vault.
const saved = await vault.loadSession(chainId, master.address);

// Logout: revoke on chain (one approval), then forget the key.
await master.send([revokeMessage(master.address, key.pub)], "warren: end the play session");
await vault.remove(sessionId(chainId, master.address));
```

Without a wallet, `keySigner(rpc, chainId, keyPair)` is a `MasterSigner` over a
key held in the page (a burner whose mnemonic lives in the vault, or a test
key). It has the same interface as `adenaSigner`, so the rest of the code does
not change.

## Security model

The session is enforced by the chain, not by this package. The grant
`grantMessage` builds is the whole of what a session key can do:

| Grant field | Value Warren uses | Effect |
|---|---|---|
| `allow_paths` | `["vm/exec:<world realm>"]` | the key can only sign `MsgCall`s to that one realm |
| `spend_limit` | e.g. `5000000ugnot` | gas fees, storage deposits and attached coins, together, per period |
| `spend_period` | e.g. `86400` | the allowance refills once a day (`0`: never refills; at most 30 days) |
| `expires_at` | e.g. now + 7 days | unix seconds, chain time; never `0` (which would mean *never*) |

**What a stolen session key can do** (for instance from an XSS on the page, a
malicious dependency or extension, or a copy of the decrypted key):

- Call the world realm as the player until the session expires or is revoked:
  walk, talk in the player's name, take what lies on floors, use room verbs,
  flag rooms.
- Burn the player's GNOT on fees and storage deposits, up to `spend_limit`
  per `spend_period`. Over a session's life that is at most `spend_limit ×
  ceil(lifetime / spend_period)` (5 GNOT × 7 days = 35 GNOT with the values
  above). Fees go to the chain. Storage deposits are locked in the realm that
  stores the bytes, and a room's own code can store bytes at the player's
  expense that its owner later frees and reclaims: a thief who owns a room
  can turn up to the allowance into GNOT of their own. The allowance, not
  the deposit rules, is the bound (Warren caps each command's deposit at
  0.5 GNOT and each session command's fee at 0.25 GNOT).

**What it cannot do:**

- Call any other realm, send coins with `bank`, deploy or run code
  (`m_addpkg`, `m_run`), or create or revoke sessions: none of these are in
  `allow_paths`, and the chain refuses them before they run.
- Spend past the allowance, or act after `expires_at` or after the master
  revokes the session (`revokeMessage`).
- Anything the world reserves for the master: the world calls
  `runtime.GetSessionInfo()` and refuses a session signature for `Join`,
  `Leave`, `Tip`, `ClaimTips`, `Dig`, `Undig`, `SetOpen`, `TransferRoom`,
  `AcceptRoom`, `DeclareResident`, governance, and the `give` and `drop`
  commands of `Do` (so items cannot be handed away). `Tip` is also the only
  call that accepts coins; every other entry refuses them.

**The vault** (`openVault`) keeps keys in IndexedDB encrypted with AES-GCM-256
under a wrapping key created with `extractable: false` and stored by
structured clone, each record bound to its id as additional data. That is
not protection at rest: "non-extractable" only stops page code from reading
the key's bytes, and the browser keeps those bytes in the same profile
directory as the ciphertext, so a copy of the profile (a backup, a stolen or
synced disk, malware, another OS user) can decrypt every record. Nor does it
protect against code running in the origin (it can ask the browser to
decrypt). What it does do: keep raw keys out of anything that dumps storage
as data (a devtools export, a log) and bind each record to its id. The
on-chain limits above are the real protection, and short expiries plus
revocation keep them small. A burner's mnemonic is in the same vault and is
as safe as the browser profile: pocket money only. `saveBurner` never
overwrites an existing burner.

**Text from the chain is hostile.** A realm's answer (`TxOutcome.returns`),
event attributes and `WarrenTxError.worldText` are whatever room code chose to
print. Render them as text, never as HTML. Chain text placed in error
messages passes `cleanChainText` (controls, bidi overrides and invisible
characters removed, length capped).

## API

All exports are typed; numbers that can exceed 2^53 (`ugnot`, gas) are
`bigint`. Functions throw `RangeError` for malformed input (a bad address, a
non-realm path, a coin string that is not `""` or `<n><denom>`) and
`WarrenTxError` for anything the chain or the wallet refused.

### Entry points

- `@warren/session-signer`: everything below.
- `@warren/session-signer/core`: the dependency-free part (types, result and
  event parsing, gas arithmetic, `WarrenTxError` and the mappers), about 5 KB
  gzip, for a first-paint bundle that loads the rest with `import()`.
- `@warren/session-signer/shims/crypto`: see [Using it in a browser](#using-it-in-a-browser).

### Keys

| Export | |
|---|---|
| `newSessionKey(): KeyPair` | a fresh random key; make a new one for every grant |
| `newMnemonic(): string` | 24 BIP-39 words |
| `keyFromMnemonic(words, index = 0): Promise<KeyPair>` | derived at `m/44'/118'/0'/0/index`, as gnokey and Adena do |
| `keyFromPrivate(priv): KeyPair` | |
| `addressFromPubKey(pub33, prefix = "g")`, `isAddress(s)` | tm2 addresses: bech32 of RIPEMD160(SHA256(pub)) |
| `pubKeyFromBase64(b64)` | raw 33 bytes, or the `0a 21`-prefixed proto form |
| `pubKeyFromBech32(gpub)` | the raw 33 bytes of gnokey's `gpub1…` form (`gnokey list`) |

`KeyPair` is `{ priv: Uint8Array; pub: Uint8Array; address: string }`.

### Messages

Messages use Adena's `{ type, value }` shape (`AdenaMessage`), so the same
object goes to `window.adena.DoContract`, to the local signers and to a test
mock.

| Export | |
|---|---|
| `grantMessage({ master, sessionPub, worldPath, spendLimitUgnot, spendPeriodSec, expiresAt })` | `/auth.m_create_session` with `allow_paths: ["vm/exec:<worldPath>"]` |
| `revokeMessage(master, sessionPub)` | `/auth.m_revoke_session` |
| `callMessage(master, realmPath, func, args, send = "")` | `/vm.m_call` with `max_deposit: "500000ugnot"` (`MAX_DEPOSIT`) |
| `encodeMessage(m)` | the proto `Any`, byte-identical to gno-js-client's encoders |
| `aminoMessage(m)` | the message's JSON in the sign document, equal to gno-js-client's `decodeTxMessages` |
| `adenaKey(pub33)` | a public key as Adena takes it: base64 of `PubKeySecp256k1{key}` |

### Signers

```ts
interface MasterSigner {
  readonly address: string;
  send(msgs: AdenaMessage[], memo: string): Promise<TxOutcome>; // one tx: one approval
  simulate(msgs: AdenaMessage[]): Promise<Simulation>;
}
interface SessionSigner {
  readonly address: string; readonly master: string; readonly chainId: string;
  info(refresh?: boolean): Promise<SessionInfo>;                 // the session as the chain sees it
  simulate(func: string, args: string[]): Promise<Simulation>;   // <worldPath>.<func>(args…)
  send(func: string, args: string[], sim: Simulation): Promise<TxOutcome>;
}
```

- `sessionSigner(rpc, chainId, master, worldPath, key, opts?)`: signs with the
  session account's number and sequence, sets `session_addr`, keeps the
  sequence locally and runs one call at a time. It refuses locally (no
  broadcast) when the session has expired by chain time or its allowance left
  cannot pay the fee plus the simulated deposit (after rereading the session
  once), or when a command's fee would exceed its ceiling (0.25 GNOT by
  default, `maxFeeUgnot`). It retries **once**: after a stale sequence
  (resync), after running out of gas in a block (re-simulate, ×1.5), after
  `InsufficientFee` (reprice).
- `keySigner(rpc, chainId, key, opts?)`: a `MasterSigner` over a key in this
  process (burner; the "local master" of the integration tests); fee ceiling
  1 GNOT a transaction by default.
- `adenaSigner(adena, { rpc, chainId, rpcUrl, address, pubKeyB64?, notify?, pollMs?, waitMs? })`:
  a `MasterSigner` over `window.adena.DoContract`; `simulate` needs the
  account's public key (`GetAccount().data.publicKey.value`). A transaction
  of session messages only (`sessionOnly(msgs)`) carries its own `gasWanted`
  and `gasFee`, with `SESSION_ONLY_GAS_PER_MESSAGE` (2,000,000) a message
  when the chain cannot simulate it first; see [Adena: verified and
  not](#adena-verified-and-not).
- `simulateUnsigned(rpc, msgs, pubKeyB64, { gasWanted? })`: simulate for an
  account known only by its public key (a cost preview before the wallet
  approves anything). Its `Simulation` carries each message's reply text in
  `returns`; a refusal's `failedMsg` names the message that failed.
- `SignerOptions`: `memo` (default `""`), `priceTtlMs` (gas price cache,
  default 10 min), `pollMs`/`waitMs` (lookup after a lost answer, default 2 s
  for 30 s), `maxFeeUgnot` (the fee ceiling above).

Lower level: `signBytes(tx, acct)`, `signTx(tx, key, acct, sessionAddr?)`,
`unsignedTx(tx, pub, sessionAddr?)` (what every simulation sends: an empty
signature, which `.app/simulate` accepts and no node can broadcast),
`panicOf(log)` (a VM panic's message and whether the world raised it, from
its stack trace), `unconfirmed(hash, detail?)`, `priceSpike(price)`,
`broadcast(rpc, txBytes, opts?)`, `waitForTx(rpc, hash, opts?)`,
`retryGasFor(used)`, `txHash(txBytes)`, `normalizeTxHash(hexOrBase64)`.

### Gas and fees

`simulate` runs with a probe of `min(80M, what the allowance left buys)`
gas; `send` asks for `gasWantedFor(used) = clamp(ceil(used × 1.2) + 500k, 2M,
100M)` and pays `feeFor(gasWanted, price)` ugnot at the chain's
`auth/gasprice` (never below 1 ugnot per 1000 gas). A price more than
`MAX_PRICE_MULTIPLE` (10) times that floor is refused as `price-spike`
before anything is signed (a lying or hijacked node cannot make a command
cost a fortune); `SESSION_FEE_CEILING` (0.25 GNOT) and `MASTER_FEE_CEILING`
(1 GNOT) cap one transaction's fee. Simulations are always unsigned
(`unsignedTx`), so a node never receives broadcastable bytes for a dry run.
`allowanceLeft(session, now)` is what the session may still spend;
`DEPOSIT_CONFIRM_UGNOT` is the deposit above which a UI should ask first.

### RPC

`createRpc(url, { timeoutMs = 10 s, commitTimeoutMs = 30 s, retryDelaysMs = [1, 2, 4 s], fetch? })`
is a small JSON-RPC client over `fetch` (no axios, no websocket):

| Method | |
|---|---|
| `status()` | `{ chainId, height, time }` |
| `account(address)` | number, sequence, ugnot, public key; `null` if the account does not exist |
| `session(master, session)`, `sessions(master)` | `SessionInfo`; `null`/`[]` if none |
| `gasPrice()` | `{ gas, amount }` |
| `simulate(txBytes)` | `.app/simulate`: gas used, events, storage deposits, and `returns`, each message's reply text in order |
| `broadcastCommit(txBytes)` | `broadcast_tx_commit` |
| `txByHash(hash)` | a committed tx by base64 or hex hash; `null` while unknown |
| `abciQuery(path, data?)` | any ABCI query (`vm/qeval`, `vm/qrender`, …) |

Reads retry on network errors; a broadcast is never retried by the client. A
refusal throws a mapped `WarrenTxError`; one that happened inside a block
(fee charged, sequence used) has `hash` and `height` set.

### Results

`parseGnoResults(data)` reads a call's results (`("…" string)` lines) as
strings; `parseEvents(json)` and `decodeSimulatedEvents(anys)` give
`ChainEvent`s (`world` events, storage `deposit`s and `refund`s);
`depositOf(events)` sums deposits.

### Vault

```ts
const vault = await openVault({ indexedDB?, crypto?, name = "warren-keys" });
await vault.saveSession(chainId, master, key, grant?);   // replaces the previous key for (chainId, master)
await vault.loadSession(chainId, master);                // { key, meta } | null
await vault.saveBurner(chainId, mnemonic);
await vault.loadBurner(chainId);                         // { mnemonic, key, meta } | null
await vault.list();                                      // clear metadata only, never secrets
await vault.remove(sessionId(chainId, master));
```

A record that does not decrypt (moved, tampered with, or from another
browser profile) throws `VaultError`.

## Errors

`WarrenTxError` has `code`, a plain-English `message`, an `action` the UI can
offer, `detail` (raw `@type` and up to 300 log characters, for a *details*
disclosure) and, where they apply, `worldText`, `ugnot`, `bytes`, `hash`,
`height`. `failedMsg` says which message of a multi-message transaction
failed (counted from 0), read from the whole log before `detail` clips it:
`failedMessageOf(log)` takes only entries that start a line in order, so a
room's panic text cannot move it. It is null when the transaction failed
before any message ran. `mapChainError(type, log)` and
`mapAdenaFailure(response)` are exported for code that talks to the chain or
Adena itself.

| `code` | When | `action` |
|---|---|---|
| `world-refusal` | the world itself refused: a `warren: …` panic whose stack trace's first realm frame is the world's package (`panicOf`); `message` is its text, still untrusted | `join`, `sign-master` (a session key cannot do this) |
| `room-panic` | any other panic, including a room's that borrows the world's or the chain's words or forges a trace in its message; `message` is Warren's, the room's text is in `worldText` | |
| `deposit-cap` | the command would store more than `max_deposit` allows | |
| `out-of-gas` | still out of gas after the retry | `retry` |
| `session-expired` | past `expires_at` (or a grant that expires before it starts) | `renew` |
| `session-missing` | revoked, or never granted on this network | `renew` |
| `spend-limit` | the allowance cannot pay; `ugnot` is the limit when known | `raise` |
| `not-allowed` | outside `allow_paths` | `sign-master` |
| `too-many-sessions` | the account holds 16 sessions | `revoke-old` |
| `sequence` | still out of step after a resync | |
| `insufficient-funds` | no account yet, or not enough GNOT | `faucet` |
| `insufficient-fee` | the fee was under the chain's price after a reprice | `retry` |
| `rejected`, `wallet-locked`, `wallet-busy`, `not-connected`, `unsupported` | Adena's answers | `reconnect` for `not-connected` |
| `network`, `timeout` | no answer before anything was sent | `retry` |
| `unconfirmed` | sent, but no answer and not found by hash in time (or Adena's `NETWORK_TIMEOUT`); it may still land. `sentHash` is its hash: look it up, never resend blindly | |
| `price-spike` | the chain's gas price is over 10× its floor; nothing was signed | `retry` |
| `unknown` | anything else | |

## Using it in a browser

`src/` type-checks with no Node types, and nothing in it uses `Buffer`.
tm2-js-client, however, imports Node's `crypto` module at load time (for a
function this package never calls) and refers to `global`. With Vite:

```ts
// vite.config.ts
export default defineConfig({
  resolve: { alias: { crypto: "@warren/session-signer/shims/crypto" } },
  define: { global: "globalThis" },
});
```

Checked in headless Chromium under a strict CSP (`script-src 'self'`): keys,
signing, result decoding and the vault work with no `Buffer` defined. The
package root costs about 128 KB gzip with every export kept (mostly the
gno-js-client and tm2-js-client proto encoders); load it with `import()` when a
visitor starts to play and keep `/core` in the first bundle.

The node must allow cross-origin `POST` with `content-type: application/json`
(gnodev and the Onyx RPC do).

## Adena: verified and not

Read in the adena-wallet source, v1.23.0 (2026-12-01) and v1.24.0 (tag
`adena-wallet/extension-v1.24.0`, 2026-12-11), not yet run in a browser with
the extension:

- `DoContract` resolves, never throws, with `{ code, status, type, message, data }`.
- A dApp's `DoContract` broadcasts with `broadcast_tx_sync`, so success means
  the tx passed CheckTx. `adenaSigner` looks it up by `data.hash` (hex in
  1.24, base64 accepted too) every second for up to a minute and reports what
  the block says.
- A refusal before the block is `TRANSACTION_FAILED` with `data.error` a
  string: `Error: session expired error` in 1.23,
  `Error: broadcast_tx_sync failed: /std.SessionExpiredError` in 1.24. Both
  are mapped back to the chain's `@type`.
- Adena simulates a transaction and sets its gas and fee itself, except one
  made only of `m_create_session` and `m_revoke_session` messages: that one
  it signs with the request's `gasWanted` and `gasFee`, or with 2,000,000,000
  gas for 100,000 ugnot when the request has none, which the chain refuses
  (its price is 1 ugnot per 1,000 gas). So `adenaSigner` sends `gasWanted`
  and `gasFee` (numbers, ugnot) for those: gas from an unsigned simulation
  (× 1.2 + 500k, at least 2M) when the public key is known, else 2,000,000 a
  message; the fee at the chain's gas price, refused above 10× its floor.
  When that simulation is the chain refusing the transaction itself (a
  session that is not there, too many sessions, no funds), the refusal is
  shown and Adena is not asked; any other simulation failure falls back to
  2,000,000 a message. Any other transaction goes without them. Read in full in v1.24.0; the same
  files exist at v1.23.0 and v1.23.1 (checked by path, not read line by
  line).
- Adena signs a package's files in the order given; the chain refuses them
  unsorted. `addPackageMessage` sorts them by name, and `encodeMessage`
  refuses an unsorted list, so no signer here sends one.
- A `DoContract` with `networkInfo` is approved on that chain through that
  endpoint, whatever endpoint Adena's own settings hold for the chain.
- Adena's message encoder accepts the base64 `session_key.value` that
  `grantMessage` produces, and builds the same bytes as `encodeMessage`.

Not verified in the extension: all of the above, and that it shows and
approves a two-message `DoContract` (`m_call` + `m_create_session`), what it
does when a session account is selected in it, and whether its injection
survives the page's CSP. The e2e tests use a stand-in that behaves as the
source reads (`web/e2e/support/adena-mock.ts`); `docs/adena-test.md` is the
manual test with the real extension.

## Testing

```sh
npm test                    # unit tests: no network
npm run test:integration    # against a local gnodev (needs Go and gnodev)
npm run lint                # eslint (strict, type-checked) and tsc
npm run build               # type-check src with no Node types
```

The unit tests replay JSON-RPC responses recorded on gnodev v1.8.1
(`test/fixtures/gnodev-rpc.json`) for every refusal in the table above,
check `signTx` byte for byte against tm2-js-client's `Wallet.signTransaction`
and `encodeMessage`/`aminoMessage` against gno-js-client, and run the vault on
`fake-indexeddb` with Node's WebCrypto.

The integration tests start `gnodev` on 127.0.0.1:29657 (web 9688) with the
world realm, fund throwaway accounts from gnodev's genesis account, and stop
it afterwards. A local master grants a session (and joins) in one
transaction, the session plays (`Do look`, a `say`), and the tests check that
the realm saw the master (`PlayerJSON`), that the stored tx carries
`session_addr`, the simulated gas × 1.2 + 500k, the fee and
`max_deposit: "500000ugnot"`, and that master-only verbs, other realms, the
spend limit, expiry, revocation, the 16-session cap, a stale sequence and a
too-small gas budget each end the way the table says. Set `WARREN_RPC` to a
local node that is already running to skip starting one; the suite refuses
any non-local URL and never broadcasts anywhere else.

## Notes for tm2-js-client and gno-js-client

Findings from building this, worth upstreaming (all against 4.0.0):

1. `decodeTxMessages`, `uint8ArrayToBase64`, `parseSignCoin` and the JSON-RPC
   provider call `Buffer` without a guard, so `Wallet.signTransaction` does
   not run in a browser without a polyfill; and `import crypto from "crypto"`
   at module load breaks bundling. This package therefore signs with its own
   few lines over tm2-js-client's exported `sortedJsonStringify` and
   `encodeCharacterSet`, with a test that the bytes are equal.
2. `Wallet.signTransaction` calls `provider.getStatus()` on every signature;
   a `chainId` option would save a round trip per command.
3. A stale sequence comes back as `/std.UnauthorizedError` (*signature
   verification failed*), since the sequence is part of the sign bytes;
   clients waiting for `InvalidSequenceError` never see it.
4. `.app/simulate` returns refusals inside the encoded `ResponseDeliverTx`
   (`response_base.error`), not in the query's own error; an
   `/abci.StringError`'s text is in its `value` (proto field 1).
5. A storage deposit over a session's allowance fails as
   `/abci.StringError` (*unable to lock deposit … session not allowed error*),
   not as `SessionNotAllowedError`.
6. Signing a session tx needs only `session_addr` set on the signature; a
   `sessionAddress` option on `signTransaction` would make that first class.

## License

MIT, like the rest of Warren (see the LICENSE file at the repository root).
