// Проба 4.7(г): слой Service отдаёт понятные тексты вместо сырых ошибок SQLite.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-err-"));
const svc = new Service(dir);
const x = (a: string, i: unknown = {}): Promise<unknown> => svc.execute(a as never, i);
try {
  await x("productSave", { sku: "DUP-1", name: "Один", price: 100, cost: 50 });
  for (const [label, run] of [
    ["повтор артикула", () => x("productSave", { sku: "DUP-1", name: "Два", price: 100, cost: 50 })],
    ["поставщик не найден", () => x("productSave", { sku: "N-1", name: "Три", price: 100, cost: 50, supplier: "00000000-0000-4000-8000-000000000000" })],
  ] as const) {
    try { await run(); console.log("ОШИБКА: исключения не было", label); } catch (e) { console.log(label.padEnd(24), "->", (e as Error).message); }
  }
} finally {
  svc.workflow.dispose();
  svc.db.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
