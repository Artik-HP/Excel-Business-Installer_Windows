import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-tg-"));
const svc = new Service(dir);
const x = (a: string, i: unknown = {}) => svc.execute(a as never, i) as Promise<any>;
await x("demo", { enabled: true });
const out: Record<string, unknown> = {};
for (const [name, input] of [["help", { command: "help" }], ["report", { command: "report" }], ["stock", { command: "stock" }], ["stock+поиск", { command: "stock", search: "DEMO-001" }], ["stock+нет", { command: "stock", search: "НЕТТАКОГО" }], ["orders", { command: "orders" }], ["critical", { command: "critical" }]] as const) {
  try { const r = await x("telegramRead", input); out[name] = typeof r === "string" ? r.slice(0, 260) : JSON.stringify(r).slice(0, 260); out[name + " длина"] = String(r).length; } catch (e) { out[name] = "ОШИБКА: " + (e as Error).message; }
}
for (const bad of [{ command: "delete" }, { command: "stock", search: "x".repeat(500) }]) {
  try { out["некорректно " + JSON.stringify(bad).slice(0, 30)] = String(await x("telegramRead", bad)).slice(0, 80); } catch (e) { out["некорректно " + JSON.stringify(bad).slice(0, 30)] = "отказ: " + (e as Error).message.slice(0, 80); }
}
console.log(JSON.stringify(out, null, 1));
svc.workflow.dispose(); svc.db.close(); fs.rmSync(dir, { recursive: true, force: true });
