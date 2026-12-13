// A local gnodev for development and screenshots, launched as on a real
// network (tools/launch.sh), then seeded with the e2e test rooms and a story.
//
//   node e2e/support/dev-node.ts            start gnodev, launch, seed, keep it running (Ctrl+C stops it)
//   node e2e/support/dev-node.ts --attach   launch and seed a gnodev that is already running
//                                           (started as tools/launch.sh says, outside the repository)
//
// Ports: WARREN_RPC_PORT (default 29557), WARREN_WEB_PORT (default 9677).
// Keys go to WARREN_KEYS_DIR (default: a temp dir), with players.json.
// Dev chains only: this signs with gnodev's public test1 key.

import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { launchWorld, makeEnv, qeval, seedWorld, startNode, stopNode, waitForNode } from "./chain.ts";
import { STORY_PLAYERS, playStory } from "./story.ts";

const rpcPort = Number(process.env["WARREN_RPC_PORT"] ?? "29557");
const webPort = Number(process.env["WARREN_WEB_PORT"] ?? "9677");
const attach = process.argv.includes("--attach");

const node = attach ? null : await startNode({ rpcPort, webPort });
const stop = async (): Promise<void> => {
  if (node) await stopNode(node);
  process.exit(0);
};
process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());

const env = await makeEnv(rpcPort, process.env["WARREN_KEYS_DIR"]);
try {
  await waitForNode(env.rpc);
  await launchWorld(env, webPort, join(env.keysHome, "launch.log"));
  const players = await seedWorld(env, STORY_PLAYERS);
  await playStory(env, players);
  await writeFile(join(env.keysHome, "players.json"), JSON.stringify(players, null, 2));
} catch (e) {
  // a failed launch leaves no gnodev behind on the port
  if (node) await stopNode(node);
  throw e;
}
console.log(await qeval(env.rpc, "WorldJSON()"));
console.log(`seeded; keys in ${env.keysHome}${node ? `; gnodev log ${node.log}` : ""}`);
if (!node) process.exit(0);
