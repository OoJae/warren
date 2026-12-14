// The dependency-free core of @warren/session-signer: safe to import from the
// first-paint bundle (no chain libraries, no DOM). Keys, vault and signing
// live behind the package root, which the web client loads with import().
export type {
  AdenaKey, AdenaMessage, AddPackageValue, CallValue, ChainEvent, CreateSessionValue, GasPrice, MemFileValue, MemPackageValue,
  RevokeSessionValue, SessionInfo, Simulation, TxOutcome,
} from "./types.ts";
export {
  ResultParseError, decodeDepositEvent, depositOf, feeFor, fromBase64, parseEvents, parseGnoResults, ugnotOf,
} from "./result.ts";
export {
  DEFAULT_GAS_PRICE, DEPOSIT_CONFIRM_UGNOT, GAS_MAX, GAS_MIN, GAS_PROBE_MAX, MASTER_FEE_CEILING, MAX_DEPOSIT, MAX_DEPOSIT_UGNOT,
  MAX_PRICE_MULTIPLE, SESSION_FEE_CEILING, allowanceLeft, callMessage, gasWantedFor, priceMultiple, probeGas,
} from "./gas.ts";
export { WarrenTxError, failedMessageOf, gnot, mapAdenaFailure, mapChainError, type TxErrorAction, type TxErrorCode } from "./errors.ts";
