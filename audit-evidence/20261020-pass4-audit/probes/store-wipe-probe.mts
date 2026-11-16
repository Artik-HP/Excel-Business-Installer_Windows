// Проба: один отказ чтения integrations.json (EBUSY) во время сохранения другой интеграции — что остаётся в файле.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
const { IntegrationStore } = (await import(
  pathToFileURL(path.join(process.cwd(), "src/core/integrations/store.ts")).href
)) as typeof import("../../../../../../../../src/core/integrations/store.ts");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-store-probe-"));
const file = path.join(dir, "integrations.json");
const store = new IntegrationStore(file, {
  available: () => true,
  encrypt: (s) => Buffer.from(s),
  decrypt: (b) => b.toString(),
});
store.save("telegram", true, { chatId: "42", mirror: false, minLevel: "warn" });
store.setSecret("telegram", "123456789:" + "A".repeat(35));
store.save("webhook", true, { url: "https://example.com/h", headerName: "Authorization", mirror: false, minLevel: "warn" });
store.setSecret("webhook", "Bearer abc");
const before = Object.keys(JSON.parse(fs.readFileSync(file, "utf8")).items);
const original = fs.readFileSync;
let once = true;
(fs as { readFileSync: unknown }).readFileSync = (...args: unknown[]) => {
  if (once) {
    once = false;
    throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
  }
  return (original as (...a: unknown[]) => unknown)(...args);
};
let outcome = "saved";
try {
  store.save("llm", true, { baseUrl: "https://api.example.com/v1", model: "m" });
} catch (e) {
  outcome = "threw: " + (e as Error).message;
}
(fs as { readFileSync: unknown }).readFileSync = original;
const after = Object.keys(JSON.parse(fs.readFileSync(file, "utf8")).items);
console.log(JSON.stringify({ outcome, before, after, telegramSecret: store.secret("telegram") !== null, webhookSecret: store.secret("webhook") !== null }));
fs.rmSync(dir, { recursive: true, force: true });
