import { defineConfig } from "@playwright/test";
export default defineConfig({ testDir: "test/manager-ui", workers: 1, timeout: 60000, reporter: "list", outputDir: "local-work/stages/20261102-license-system/manager-ui-results", use: { trace: "retain-on-failure" } });
