// The page's one reads client, for the network it was built for.

import { createRpc } from "../chain/rpc.ts";
import { network } from "../config/networks.ts";
import { createReads } from "./reads.ts";

export const rpc = createRpc(network.rpcUrl);
export const reads = createReads(rpc, network.worldPath);
