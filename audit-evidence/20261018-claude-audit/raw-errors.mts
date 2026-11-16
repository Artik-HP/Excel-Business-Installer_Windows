import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-raw-"));
const svc = new Service(dir);
const x = (a: string, i: unknown = {}) => svc.execute(a as never, i) as Promise<any>;
await x("productSave", { sku: "DUP-1", name: "Один", price: 1, cost: 1, barcode: "4820000000019" });
for (const [name, call] of [
  ["повтор артикула", () => x("productSave", { sku: "DUP-1", name: "Другой", price: 1, cost: 1 })],
  ["повтор штрихкода", () => x("productSave", { sku: "DUP-2", name: "Другой", price: 1, cost: 1, barcode: "4820000000019" })],
  ["повтор названия магазина", async () => { await x("storeSave", { name: "Точка" }); return x("storeSave", { name: "Точка" }); }],
  ["повтор названия поставщика", async () => { await x("supplierSave", { name: "Пост" }); return x("supplierSave", { name: "Пост" }); }],
] as const) {
  try { await call(); console.log(name.padEnd(28), "→ без ошибки"); } catch (e) { console.log(name.padEnd(28), "→", (e as Error).message.slice(0, 110)); }
}
svc.workflow.dispose(); svc.db.close(); fs.rmSync(dir, { recursive: true, force: true });
