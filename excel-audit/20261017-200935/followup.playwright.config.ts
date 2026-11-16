import {defineConfig} from "@playwright/test";
export default defineConfig({testDir:".",testMatch:"audit-ui.spec.ts",workers:1,timeout:30000,expect:{timeout:2500},reporter:[["list"],["json",{outputFile:"audit-ui-followup-results.json"}]],use:{trace:"retain-on-failure",screenshot:"only-on-failure"},outputDir:"audit-ui-followup-traces"});
