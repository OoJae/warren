// Playwright global setup: a local gnodev with the Warren launched on it as
// on a real network (tools/launch.sh), then the e2e test rooms and a story.
//
// If a node already answers on WARREN_E2E_RPC_PORT, it is reused as is and
// WARREN_KEYS_DIR must hold its keys and players.json (from
// `npm run node:dev`). Otherwise a fresh gnodev starts in a temp dir, is
// launched and seeded, and is stopped at teardown. Dev chains only.

import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type ChainEnv, launchWorld, makeEnv, removeEnv, seedWorld, startNode, stopNode, waitForNode, worldUp } from "./chain.ts";
import { STORY_PLAYERS, playStory } from "./story.ts";

export const rpcPort = Number(process.env["WARREN_E2E_RPC_PORT"] ?? "29757");
export const webPort = Number(process.env["WARREN_E2E_WEB_PORT"] ?? "9788");

export default async function globalSetup(): Promise<() => Promise<void>> {
  const rpc = `http://127.0.0.1:${String(rpcPort)}`;
  if (await worldUp(rpc)) {
    const keys = process.env["WARREN_KEYS_DIR"];
    if (!keys) throw new Error(`a node is already running at ${rpc}: set WARREN_KEYS_DIR to its keys (with players.json), or stop it`);
    await readFile(join(keys, "players.json"), "utf8");
    process.env["WARREN_E2E_KEYS"] = keys;
    return () => Promise.resolve();
  }
  const node = await startNode({ rpcPort, webPort });
  let env: ChainEnv;
  try {
    env = await makeEnv(rpcPort, join(node.home, "keys"));
    await waitForNode(env.rpc);
    await launchWorld(env, webPort, join(node.home, "launch.log"));
    const players = await seedWorld(env, STORY_PLAYERS);
    await playStory(env, players);
    await writeFile(join(env.keysHome, "players.json"), JSON.stringify(players, null, 2));
    process.env["WARREN_E2E_KEYS"] = env.keysHome;
  } catch (e) {
    await stopNode(node);
    throw e;
  }
  const made = env;
  return async () => {
    await stopNode(node);
    await removeEnv(made);
  };
}
