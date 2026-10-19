// Порядок строк печатного прайс-листа и документа «Мало товара»: по категории и названию без учёта регистра.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-docorder-"));
const svc = new Service(dir);
const x = (a: string, i: unknown = {}): Promise<any> => svc.execute(a as never, i) as Promise<any>;
const rows = [["Яблоки", "яблоко красное"], ["Яблоки", "Яблоко зелёное"], ["овощи", "Огурец"], ["Овощи", "морковь"], ["Фрукты", "Ёжевика"], ["Фрукты", "Ежевика садовая"]];
for (const [i, [category, name]] of rows.entries()) await x("productSave", { sku: "P-" + i, name, category, price: 100 + i, cost: 50 });
const built = await x("docBuild", { source: { kind: "priceList", priceKind: "retail", inStockOnly: false, barcode: false }, lang: "ru" });
const table = built.model.blocks.find((b: any) => b.type === "table")?.table;
console.log(JSON.stringify(table?.rows?.map((r: any[]) => r.map((c) => (typeof c === "string" ? c : c?.text ?? "")).slice(0, 4)), null, 0).slice(0, 900));
svc.workflow.dispose(); svc.db.close(); fs.rmSync(dir, { recursive: true, force: true });
