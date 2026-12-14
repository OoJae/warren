// A tour with receipts: plays the Star Chart on a live network through a
// session key, one transaction per command, and writes down every hash.
//
//   node tools/tour.mts <onyx|mainnet|rpc-url> <state-dir> [name]
//
// The first run makes a throwaway main key in <state-dir>/main.key (mode
// 600), prints its address and waits until that address holds 2 GNOT; send
// it some from any key. It then
//   1. joins and grants a play session in ONE transaction (what a wallet
//      approves once),
//   2. plays the quest with the session key: three rooms, three realms, each
//      trusting the last one's item by the realm that minted it,
//   3. shows that the session key cannot drop what the player holds,
//   4. revokes the session with the main key.
// Receipts go to <state-dir>/receipts.json and receipts.md. A run that stops
// half-way picks up where it left off.

import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  callMessage, createRpc, grantMessage, keyFromPrivate, keySigner, newSessionKey, parseGnoResults, revokeMessage,
  sessionSigner, type KeyPair, type TxOutcome,
} from "../packages/session-signer/src/index.ts";

const WORLD = "gno.land/r/nym-warren001/world/v1";
const NETWORKS: Record<string, string> = {
  onyx: "https://rpc.onyx.testnets.gno.land:443",
  mainnet: "https://rpc.gno.land:443",
};
const NEED = 2_000_000n;

interface Receipt {
  readonly step: number;
  readonly by: "main key" | "session key";
  readonly what: string;
  readonly hash: string;
  readonly height: number;
  readonly gasUsed: string;
  readonly feeUgnot: string;
  readonly storedUgnot: string;
  readonly reply: string;
}
interface State {
  receipts: Receipt[];
  bearing: string;
  refusal: string;
  revoked: boolean;
}

const [net, dir, nameArg] = process.argv.slice(2);
if (net === undefined || dir === undefined) {
  console.error("usage: node tools/tour.mts <onyx|mainnet|rpc-url> <state-dir> [name]");
  process.exit(2);
}
const url = NETWORKS[net] ?? net;
const name = nameArg ?? "tourguide";
await mkdir(dir, { recursive: true });

async function loadKey(file: string): Promise<KeyPair> {
  const path = join(dir as string, file);
  try {
    return keyFromPrivate(Uint8Array.from(Buffer.from((await readFile(path, "utf8")).trim(), "hex")));
  } catch {
    const k = newSessionKey();
    await writeFile(path, Buffer.from(k.priv).toString("hex"), { mode: 0o600 });
    await chmod(path, 0o600);
    return k;
  }
}
const statePath = join(dir, "receipts.json");
async function loadState(): Promise<State> {
  try {
    return JSON.parse(await readFile(statePath, "utf8")) as State;
  } catch {
    return { receipts: [], bearing: "", refusal: "", revoked: false };
  }
}
const state = await loadState();
const save = (): Promise<void> => writeFile(statePath, JSON.stringify(state, null, 2));

const rpc = createRpc(url, { commitTimeoutMs: 90_000, retryDelaysMs: [1000, 2000, 4000, 8000] });
const { chainId } = await rpc.status();
const main = await loadKey("main.key");
const sess = await loadKey("session.key");
console.log(`chain ${chainId}; the tour's main key is ${main.address}`);

for (let waited = 0; ; waited += 5) {
  const have = (await rpc.account(main.address))?.ugnot ?? 0n;
  if (have >= NEED || state.receipts.length > 0) break;
  if (waited % 30 === 0) console.log(`waiting for 2 GNOT at ${main.address} (it holds ${String(have)} ugnot)`);
  if (waited > 900) throw new Error("no funds after 15 minutes");
  await new Promise((r) => setTimeout(r, 5000));
}

const master = keySigner(rpc, chainId, main);
const first = (s: string): string => s.split("\n").map((l) => l.trim()).filter((l) => l !== "").slice(0, 2).join(" / ").slice(0, 200);

async function record(by: Receipt["by"], what: string, out: TxOutcome): Promise<void> {
  const r: Receipt = {
    step: state.receipts.length + 1, by, what, hash: out.hash, height: out.height,
    gasUsed: String(out.gasUsed ?? ""), feeUgnot: String(out.feeUgnot ?? ""), storedUgnot: String(out.depositUgnot),
    reply: first(out.returns.join("\n")),
  };
  state.receipts.push(r);
  await save();
  console.log(`${String(r.step).padStart(2)}. [${by}] ${what}  ->  block ${String(r.height)}  ${r.hash}\n      ${r.reply}`);
}

// 1. Join and grant, one transaction.
if (state.receipts.length === 0) {
  const expiresAt = (await rpc.status()).time + 7 * 86_400;
  const msgs = [
    callMessage(main.address, WORLD, "Join", [name]),
    grantMessage({ master: main.address, sessionPub: sess.pub, worldPath: WORLD, spendLimitUgnot: 5_000_000n, spendPeriodSec: 86_400, expiresAt }),
  ];
  await master.simulate(msgs);
  await record("main key", `Join("${name}") + /auth.m_create_session, one transaction`, await master.send(msgs, "warren: join and grant a play session"));
}

// 2. The quest, signed by the session key. The world sees the main address as the caller.
const ss = sessionSigner(rpc, chainId, main.address, WORLD, sess);
async function play(line: string): Promise<string> {
  const out = await ss.send("Do", [line], await ss.simulate("Do", [line]));
  await record("session key", line, out);
  return out.returns.join("\n");
}
const QUEST: readonly string[] = [
  "look", "talk to warden", "2", "'Off to find my star.",
  "s", "e", "read riddle", "answer star",
  "w", "w", "assemble lens",
  "e", "e", "read atlas",
  "u", "dial BEARING on telescope", "examine chart",
];
for (let i = state.receipts.length - 1; i < QUEST.length; i++) {
  const line = (QUEST[i] as string).replace("BEARING", state.bearing);
  if (line.includes("BEARING") || (line.startsWith("dial") && state.bearing === "")) throw new Error("no bearing was read from the atlas");
  const reply = await play(line);
  if (line === "read atlas") {
    const m = /bearing (\d{4})/u.exec(reply);
    if (!m) throw new Error(`the atlas gave no bearing: ${reply}`);
    state.bearing = m[1] as string;
    await save();
  }
}

// 3. The session key may not drop what the player holds (simulated: nothing is sent).
if (state.refusal === "") {
  state.refusal = await ss.simulate("Do", ["drop chart"]).then(
    () => "NOT REFUSED",
    (e: unknown) => (e instanceof Error ? e.message : String(e)).split("\n")[0]?.slice(0, 300) ?? "",
  );
  await save();
  console.log(`    the session key tries "drop chart": ${state.refusal}`);
}

// 4. The main key ends the session.
if (!state.revoked) {
  await record("main key", "/auth.m_revoke_session", await master.send([revokeMessage(main.address, sess.pub)], "warren: end the play session"));
  state.revoked = true;
  await save();
}

const q = await rpc.abciQuery("vm/qeval", new TextEncoder().encode(`${WORLD}.PlayerJSON("${name}")`));
const player = parseGnoResults(q.data)[0] ?? "";
const link = (h: string): string => `${url.replace(/:443$/u, "")}/tx?hash=${encodeURIComponent(h)}`;
const gnot = (u: string): string => (u === "" ? "" : (Number(u) / 1e6).toFixed(4));
const md = [
  `The tour on ${chainId}: main key \`${main.address}\`, playing as \`${name}\`.`,
  "",
  "| # | Signed by | Command | Block | Gas used | Fee (GNOT) | Stored (GNOT) | Tx |",
  "|---|---|---|---|---|---|---|---|",
  ...state.receipts.map((r) => `| ${String(r.step)} | ${r.by} | \`${r.what.replace(/\|/gu, "\\|")}\` | ${String(r.height)} | ${r.gasUsed} | ${gnot(r.feeUgnot)} | ${gnot(r.storedUgnot)} | [\`${r.hash}\`](${link(r.hash)}) |`),
  "",
  `The session key tried \`drop chart\` and was refused: ${state.refusal}`,
  "",
].join("\n");
await writeFile(join(dir, "receipts.md"), md);
await writeFile(join(dir, "player.json"), player);
console.log(`\ndone: ${String(state.receipts.length)} transactions; receipts in ${join(dir, "receipts.md")}`);
