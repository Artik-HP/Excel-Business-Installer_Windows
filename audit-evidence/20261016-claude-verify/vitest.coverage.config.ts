import { defineConfig } from "vitest/config";
import path from "node:path";
const root = path.resolve(__dirname, "../..");
export default defineConfig({
  root,
  test: { include: ["test/*.test.ts", "audit-evidence/20261016-claude-verify/probe.test.ts"], testTimeout: 60000, maxWorkers: 4 },
});
