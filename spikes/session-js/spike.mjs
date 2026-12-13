// Spike (b2): sign a MsgCall with a *session* key from JavaScript, using the
// stock gno-js-client 4.0 wallet, then patch in session_addr (which is not
// part of the sign bytes). Proves the browser signer approach without Adena.
//
// usage: node spike.mjs <roomPath> <verb>
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import {
  GnoWallet,
  GnoJSONRPCProvider,
  MsgCall,
  decodeTxMessages,
} from "@gnolang/gno-js-client";
import { TransactionEndpoint } from "@gnolang/tm2-js-client";

const RPC = "https://rpc.onyx.testnets.gno.land:443";
const MASTER = "g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s";
const WORLD = "gno.land/r/nym-warren001/spike/world/v1";
const [room, verb] = process.argv.slice(2);

// Load the session key's mnemonic from the gnokey output file (never printed).
const raw = readFileSync(`${homedir()}/.warren/onyx-session.add.out`, "utf8");
const mnemonic = raw.split("\n").map((l) => l.trim()).find((l) => /^([a-z]+ ){11,23}[a-z]+$/.test(l));
if (!mnemonic) throw new Error("session mnemonic not found");

const provider = await GnoJSONRPCProvider.create(RPC);
const wallet = await GnoWallet.fromMnemonic(mnemonic);
wallet.connect(provider);
const sessionAddr = await wallet.getAddress();

async function abciQuery(path, data = "") {
  const body = {
    jsonrpc: "2.0", id: 1, method: "abci_query",
    params: { path, data: Buffer.from(data).toString("base64") },
  };
  const r = await (await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
  const resp = r.result.response;
  if (resp.ResponseBase?.Error) throw new Error(JSON.stringify(resp.ResponseBase.Error) + " " + resp.ResponseBase.Log);
  return Buffer.from(resp.ResponseBase.Data, "base64").toString();
}

// Session account number + sequence live at /a/<master>/s/<session>.
const sessJSON = JSON.parse(await abciQuery(`auth/accounts/${MASTER}/session/${sessionAddr}`));
const find = (o, k) => {
  if (o && typeof o === "object") {
    if (k in o) return o[k];
    for (const v of Object.values(o)) { const x = find(v, k); if (x !== undefined) return x; }
  }
  return undefined;
};
const accountNumber = String(find(sessJSON, "account_number"));
const sequence = String(find(sessJSON, "sequence"));
console.log("session", sessionAddr, "acct#", accountNumber, "seq", sequence);

function buildTx(gasWanted, gasFee) {
  const msg = {
    caller: MASTER, // the session acts on behalf of the master
    send: "",
    max_deposit: "",
    pkg_path: WORLD,
    func: "Do",
    args: [room, verb],
  };
  return {
    messages: [{ type_url: "/vm.m_call", value: MsgCall.encode(msg).finish() }],
    fee: { gas_wanted: BigInt(gasWanted), gas_fee: `${gasFee}ugnot` },
    memo: "warren spike session-js",
    signatures: [],
  };
}

async function sign(tx) {
  const signed = await wallet.signTransaction(tx, decodeTxMessages, { accountNumber, sequence });
  signed.signatures[signed.signatures.length - 1].session_addr = sessionAddr;
  return signed;
}

// 1) simulate with a generous budget to learn the real gas use
const probe = await sign(buildTx(10_000_000, 10_000));
const sim = await provider.simulateTx(probe);
const used = BigInt(sim.gas_used ?? sim.gasUsed ?? 0);
console.log("simulated gas used:", used.toString());

// 2) re-sign with a tight budget (x1.2) so the session's spend limit isn't burned
const gasWanted = (used * 12n) / 10n;
const fee = (gasWanted + 999n) / 1000n; // 1 ugnot per 1000 gas
const tx = await sign(buildTx(gasWanted, fee));
const res = await wallet.sendTransaction(tx, TransactionEndpoint.BROADCAST_TX_COMMIT);
const dt = res.deliver_tx ?? res.deliverTx ?? {};
const data = dt.ResponseBase?.Data ?? dt.data;
console.log("height", res.height, "hash", res.hash);
console.log("gas wanted", gasWanted.toString(), "fee", fee.toString() + "ugnot");
if (data) console.log("return:\n" + Buffer.from(data, "base64").toString());
console.log(JSON.stringify(dt.ResponseBase?.Error ?? dt.error ?? null));
