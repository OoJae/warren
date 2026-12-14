// @warren/session-signer (docs/design-web.md §4). The web client loads this
// entry with import() when a visitor starts to play, so ghosts never
// download the chain libraries; the dependency-free parts are also at
// "@warren/session-signer/core".
export * from "./core.ts";

export { createRpc, type AccountInfo, type ChainStatus, type Rpc, type RpcOptions } from "./rpc.ts";
export {
  ADDRESS_PREFIX, addressFromPubKey, hdPath, isAddress, keyFromMnemonic, keyFromPrivate, newMnemonic, newSessionKey,
  normalizeMnemonic, pubKeyFromBase64, pubKeyFromBech32, type KeyPair,
} from "./keys.ts";
export {
  MAX_ALLOW_PATHS, MAX_SPEND_PERIOD, PUBKEY_SECP256K1, adenaKey, addPackageMessage, aminoMessage, carriesCode, encodeMessage,
  grantMessage, revokeMessage, signerOf, type GrantParams,
} from "./messages.ts";
export {
  broadcast, keySigner, priceSpike, retryGasFor, sessionSigner, signBytes, signTx, simulateUnsigned, unconfirmed, unsignedTx, waitForTx,
  type BroadcastOptions, type MasterSigner, type SessionSigner, type SignerAccount, type SignerOptions, type UnsignedSimOptions,
  type UnsignedTx,
} from "./sign.ts";
export {
  SESSION_ONLY_GAS_PER_MESSAGE, adenaSigner, sessionOnly, type AdenaContractOptions, type AdenaDoContractParams, type AdenaLike, type AdenaResponse, type AdenaSignerOptions,
} from "./adena.ts";
export {
  VaultError, burnerId, openVault, pubOf, sessionId, type Vault, type VaultGrant, type VaultId, type VaultMeta, type VaultOptions,
} from "./vault.ts";
export { decodeSimulatedEvents } from "./proto.ts";
export { normalizeTxHash, toBase64, txHash } from "./encoding.ts";
export { WORLD_REALM, cleanChainText, panicOf } from "./errors.ts";
