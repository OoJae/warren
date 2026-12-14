// `.app/simulate` checks no signature on a call: anyone who knows an
// account's address can preview a call as that account, with an empty
// signature, and read the result, the events and the gas. Nothing is sent;
// the account's sequence does not move. (A message that carries code, a
// deploy or MsgRun, still needs a signature.)
//
//   node docs/field-notes/unsigned-sim.mts <rpc-url|onyx> <address> [command]
//   node docs/field-notes/unsigned-sim.mts onyx g14z37mthecrtj4ww63sjk6gdcddwls7gktaw5zp look   (the tour key, a joined player)
//
// The account must have signed one transaction before, so the chain holds
// its public key, and hold enough ugnot to cover the probe's fee and any
// storage deposit the call would charge.

import { callMessage, createRpc, simulateUnsigned } from "../../packages/session-signer/src/index.ts";

const WORLD = "gno.land/r/nym-warren001/world/v1";
const NETWORKS: Record<string, string> = { onyx: "https://rpc.onyx.testnets.gno.land:443" };

const [target, address, command = "look"] = process.argv.slice(2);
if (!target || !address) {
  console.error("usage: node docs/field-notes/unsigned-sim.mts <rpc-url|onyx> <address> [command]");
  process.exit(2);
}
const rpc = createRpc(NETWORKS[target] ?? target);
const before = await rpc.account(address);
if (!before?.pubKeyB64) {
  console.error(`${address} has no public key on this chain: it has never signed a transaction`);
  process.exit(1);
}
const started = Date.now();
const sim = await simulateUnsigned(rpc, [callMessage(address, WORLD, "Do", [command])], before.pubKeyB64);
const ms = Date.now() - started;
const after = await rpc.account(address);
console.log(JSON.stringify({
  rpc: NETWORKS[target] ?? target,
  at: new Date().toISOString(),
  call: `${WORLD}.Do(${JSON.stringify(command)}) as ${address}, signature empty`,
  gasUsed: sim.gasUsed.toString(),
  depositUgnot: sim.depositUgnot.toString(),
  events: sim.events.map((e) => (e.kind === "world" ? { type: e.type, ...e.attrs } : { kind: e.kind, bytes: e.bytes })),
  sequenceBefore: before.sequence,
  sequenceAfter: after?.sequence ?? null,
  ms,
}, null, 2));
