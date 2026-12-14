// Runs lint.spec.mts: npx vitest run --config tools/rooms-measure/vitest.config.mts
import { defineConfig } from "vitest/config";

export default defineConfig({ test: { root: import.meta.dirname, include: ["lint.spec.mts"], environment: "node" } });
