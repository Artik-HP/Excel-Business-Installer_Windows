import { it, expect } from "vitest";
import { diagnosticReport } from "../src/core/diagnostics";
it("diagnostics exports an allowlist without secrets, paths or remote error text", () => {
  const source = {
    version: "5.4.0", platform: "win32", arch: "x64",
    database: { version: 12, latest: 12, kind: "real" as const, lastMigrationBackup: "C:/private/customer.sqlite", tables: [{ name: "products", rows: 7 }] },
    integrations: { items: [{ id: "llm", enabled: true, secret: true, lastTest: { ok: false, message: "Bearer sensitive-test-value" }, config: { apiKey: "sensitive-test-value" } }] },
    connectorIds: ["github"], backups: 2, license: { status: "trial", keyConfigured: false, owner: "Private customer" },
  };
  const report = diagnosticReport(source), json = JSON.stringify(report);
  expect(json).not.toContain("sensitive-test-value"); expect(json).not.toContain("customer.sqlite"); expect(json).not.toContain("Private customer");
  expect(report.database.tables).toEqual([{ name: "products", rows: 7 }]); expect(report.integrations[0].credentialStored).toBe(true);
});
