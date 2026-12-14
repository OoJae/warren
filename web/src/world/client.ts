// The page's one reads client, for the network it was built for.

import { createRpc } from "../chain/rpc.ts";
import { network } from "../config/networks.ts";
import { SANDBOX_BUILD } from "../sandbox/booted.ts";
import { watchedFetch } from "../sandbox/store.ts";
import { createReads } from "./reads.ts";

// on the sandbox, a 503 (being reset) reaches the banner at once
export const rpc = createRpc(network.rpcUrl, SANDBOX_BUILD ? { fetch: watchedFetch(network.rpcUrl) } : {});
export const reads = createReads(rpc, network.worldPath);
