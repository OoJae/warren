// Gas, fee and deposit cap for a deploy (docs/design-web.md §1.3), by the
// rules tools/deploy.sh uses for the launch: gas = simulated × 1.3; the fee
// is that gas at the chain's price, never below 1 ugnot per 1000 gas; the
// deposit cap is the simulated storage fee × 1.5, and where the network
// parks packages ("inert") at least 400 ugnot a source byte and 5 GNOT,
// because the deposit is only taken when the package is enabled, against
// the cap stamped at submission, and a cap too low leaves it parked for good.

export const PER_BYTE_UGNOT = 400n;
export const DEPOSIT_FLOOR_UGNOT = 5_000_000n;
/** Gas when nothing could be simulated (the README's deploy command). */
export const GAS_ESTIMATE = 100_000_000n;

export interface Price {
  readonly gas: bigint;
  readonly amount: bigint;
}

/** The -max-deposit for a package of `sourceBytes`. `simulated` null: no simulation (the floor rule applies). */
export function depositCap(o: { readonly simulated: bigint | null; readonly sourceBytes: number; readonly parks: boolean }): bigint {
  const byBytes = BigInt(o.sourceBytes) * PER_BYTE_UGNOT;
  const floor = o.parks || o.simulated === null ? (byBytes > DEPOSIT_FLOOR_UGNOT ? byBytes : DEPOSIT_FLOOR_UGNOT) : 0n;
  const bySim = o.simulated === null ? 0n : (o.simulated * 3n) / 2n;
  const cap = bySim > floor ? bySim : floor;
  return cap > 0n ? cap : 1n;
}

/** -gas-wanted: the simulated gas × 1.3, or the README's 100M when there is no simulation. */
export function deployGas(simulatedGas: bigint | null): bigint {
  if (simulatedGas === null || simulatedGas <= 0n) return GAS_ESTIMATE;
  return (simulatedGas * 13n + 9n) / 10n;
}

/** -gas-fee in ugnot: `gas` at the chain's price, rounded up, never below 1 ugnot per 1000 gas. */
export function deployFee(gas: bigint, price: Price | null): bigint {
  const floor = (gas + 999n) / 1000n;
  if (!price || price.gas <= 0n) return floor;
  const at = (gas * price.amount + price.gas - 1n) / price.gas;
  return at > floor ? at : floor;
}

export interface CommandParts {
  readonly path: string;
  /** the directory holding the files */
  readonly dir: string;
  readonly gas: bigint;
  readonly fee: bigint;
  readonly deposit: bigint;
  readonly chainId: string;
  readonly remote: string;
  readonly simulateOnly: boolean;
}

/** The gnokey addpkg command with these numbers; YOUR_KEY is the one word left to fill. */
export function deployCommand(p: CommandParts): string {
  return [
    "gnokey maketx addpkg",
    `-pkgpath ${p.path}`,
    `-pkgdir ${p.dir}`,
    `-gas-wanted ${p.gas.toString()}`,
    `-gas-fee ${p.fee.toString()}ugnot`,
    `-max-deposit ${p.deposit.toString()}ugnot`,
    `-broadcast${p.simulateOnly ? " -simulate only" : ""}`,
    `-chainid ${p.chainId}`,
    `-remote ${p.remote}`,
    "YOUR_KEY",
  ].join(" ");
}

/** ugnot as GNOT for people: 1350000 → "1.35". */
export function amountText(ugnot: bigint): string {
  const whole = ugnot / 1_000_000n;
  const frac = (ugnot % 1_000_000n).toString().padStart(6, "0").replace(/0+$/u, "");
  return frac === "" ? whole.toString() : `${whole.toString()}.${frac}`;
}
