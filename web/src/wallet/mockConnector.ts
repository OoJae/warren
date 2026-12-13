// Registers the mock wallet as a way to play when a dev or e2e harness has
// injected its transport (see wallet/mock.ts). Production builds never do.

import { injectedMock, MockWallet } from "./mock.ts";
import { registerConnector } from "./registry.ts";

export function registerMockConnector(): void {
  registerConnector({
    id: "mock",
    label: "Dev mock wallet",
    blurb: "Signs as a seeded test player on a local chain.",
    available: () => injectedMock() !== null,
    async connect(net) {
      const t = injectedMock();
      if (!t) throw new Error("No mock wallet is injected into this page.");
      const w = new MockWallet(t);
      await w.connect(net);
      return { adapter: w, port: w.port() };
    },
  });
}
