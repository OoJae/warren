// Ways to start playing. The Play dialog lists what is registered here; the
// Adena and burner connectors plug in with the session integration, and the
// mock registers itself in dev and e2e builds when a harness injects it.

import type { Network } from "../config/networks.ts";
import type { PlayPort, WalletAdapter } from "./types.ts";

export type ConnectorId = "adena" | "burner" | "mock";

export interface Connector {
  readonly id: ConnectorId;
  readonly label: string;
  readonly blurb: string;
  available(): boolean;
  connect(net: Network): Promise<{ adapter: WalletAdapter; port: PlayPort }>;
}

const connectors = new Map<ConnectorId, Connector>();

export function registerConnector(c: Connector): void {
  connectors.set(c.id, c);
}

export function connector(id: ConnectorId): Connector | null {
  return connectors.get(id) ?? null;
}

/** For tests. */
export function clearConnectors(): void {
  connectors.clear();
}
