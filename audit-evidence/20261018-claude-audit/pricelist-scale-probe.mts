// Прайс-лист поставщика на 20 000 строк против каталога в 5 000 товаров: время анализа, страниц и применения.
// Запуск: npx tsx audit-evidence/20261018-claude-audit/pricelist-scale-probe.mts [строк]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");
const ROWS = Number(process.argv[2] ?? 20_000);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-plscale-"));
const svc = new Service(dir);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const x = (a: string, i: unknown = {}, file?: string): Promise<any> => svc.execute(a as never, i, file) as Promise<any>;
const supplier = await x("supplierSave", { name: "Оптовик", contact: "" });
const words = ["Чай", "Кофе", "Сахар", "Мука", "Крупа", "Масло", "Соль", "Печенье", "Конфеты", "Шоколад", "Сок", "Вода", "Макароны", "Консервы", "Специи"];
const kinds = ["чёрный", "зелёный", "молотый", "зерновой", "тростниковый", "пшеничная", "гречневая", "подсолнечное", "морская", "сдобное", "фруктовые", "молочный", "яблочный", "газированная", "спагетти"];
const name = (i: number) => `${words[i % words.length]} ${kinds[(i * 7) % kinds.length]} №${i} ${(i % 20) * 50 + 100} г`;
const t0 = Date.now();
svc.db.transaction(() => {
  svc.db.run("INSERT INTO categories(name) VALUES(?)", "Бакалея");
  for (let i = 0; i < 5000; i++) {
    svc.db.run(
      "INSERT INTO products(id,sku,barcode,name,category,brand,description,unit,cost,price,minimum,supplier,active,tax,created,updated,wholesale,manufacturer,maximum,safety,pack,shelfDays,location,image) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      "p" + i, "SKU-" + String(i).padStart(5, "0"), "4820" + String(i).padStart(9, "0"), name(i), "Бакалея", "", "", "pcs", 10000 + i, 15000 + i, 0, null, 1, 0,
      "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z", 0, "", 0, 0, 0, 0, "", "",
    );
  }
});
console.log(`каталог создан за ${Date.now() - t0} мс`);
const headers = ["Код", "Штрихкод", "Название", "Цена"];
const rows: (string | number)[][] = [];
for (let i = 0; i < ROWS; i++) {
  if (i % 5 === 0) rows.push(["SKU-" + String(i % 5000).padStart(5, "0"), "", name(i % 5000), 100 + (i % 977)]); // по артикулу
  else if (i % 5 === 1) rows.push(["", "4820" + String(i % 5000).padStart(9, "0"), "", 100 + (i % 977)]); // по штрихкоду
  else if (i % 5 === 2) rows.push(["", "", name(i % 5000).replace("№", "N").replace("г", "гр"), 100 + (i % 977)]); // похожее название
  else rows.push(["NEW-" + i, "", `Совершенно новый товар ${i} вариант ${i % 97}`, 50 + (i % 500)]); // новые
}
const file = path.join(dir, "прайс.xlsx");
await svc.excel.write(file, headers, rows);
const opened = await svc.excel.open(file);
const mapping = { code: "Код", barcode: "Штрихкод", name: "Название", price: "Цена", currency: "", moq: "", pack: "" };
const t1 = Date.now();
const page = await x("pricelistAnalyze", { supplier: supplier.id, token: opened.token, sheet: opened.sheets[0].name, mapping });
const analyzeMs = Date.now() - t1;
console.log(`анализ ${ROWS} строк: ${(analyzeMs / 1000).toFixed(1)} с`, JSON.stringify(page.summary ?? page.counts ?? Object.keys(page)).slice(0, 300));
let slow = analyzeMs > 60_000 ? 1 : 0;
for (const tab of ["changes", "review", "new", "unchanged", "errors", "missing"]) {
  const t = Date.now();
  const p = await x("pricelistRows", { id: page.id ?? page.run ?? page.summary?.id, tab });
  const ms = Date.now() - t;
  console.log(`${ms > 3000 ? "МЕДЛЕННО" : "ok      "} ${String(ms).padStart(6)} мс  вкладка «${tab}»: строк ${p.rows?.length ?? "?"} из ${p.total ?? "?"}`);
  if (ms > 3000) slow++;
}
svc.workflow.dispose();
svc.db.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log(slow ? `\nзамечаний: ${slow}` : "\nуложились в пределы");
process.exit(slow ? 1 : 0);
