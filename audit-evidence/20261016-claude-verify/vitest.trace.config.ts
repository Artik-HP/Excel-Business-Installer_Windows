import { defineConfig } from "vitest/config";
import path from "node:path";
const root = path.resolve(__dirname, "../..");
export default defineConfig({
  root,
  test: { include: ["test/*.test.ts"], testTimeout: 30000, maxWorkers: 4, setupFiles: [path.join(__dirname, "trace-setup.ts")] },
});
