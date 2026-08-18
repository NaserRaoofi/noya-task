import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      // See test/serverOnlyStub.ts for why this alias exists.
      "server-only": path.resolve(__dirname, "./test/serverOnlyStub.ts"),
    },
  },
  test: {
    environment: "node",
  },
});
