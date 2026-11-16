// Как числа попадают в CSV с разделителем «;» (формат русского Excel): десятичный разделитель и защита от дат.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-csvdec-"));
const svc = new Service(dir);
const x = (a: string, i: unknown = {}, file?: string): Promise<any> => svc.execute(a as never, i, file) as Promise<any>;
const store = await x("storeSave", { name: "Магазин" });
const p = await x("productSave", { sku: "D-1", name: "Товар с дробной ценой", price: 19990, cost: 12050, unit: "kg" });
await x("post", { id: crypto.randomUUID(), kind: "receipt", store: store.id, lines: [{ product: p.id, qty: 2500, price: 12050 }] });
for (const [delimiter, encoding] of [[";", "utf-8-bom"], [",", "utf-8"], [";", "windows-1251"]]) {
  await x("settings", { language: "ru", theme: "light", currency: "UAH", autoBackup: "off", csvDelimiter: delimiter, csvEncoding: encoding });
  svc.applyWriteSettings();
  const file = path.join(dir, `каталог-${encoding}.csv`);
  await x("export", { report: "catalog" }, file);
  const bytes = fs.readFileSync(file);
  const text = encoding === "windows-1251" ? new TextDecoder("windows-1251").decode(bytes) : bytes.toString("utf8").replace(/^\uFEFF/, "");
  console.log(`--- разделитель «${delimiter}», кодировка ${encoding}:`);
  console.log(text.split(/\r?\n/).slice(0, 2).join("\n").slice(0, 400));
}
svc.workflow.dispose(); svc.db.close(); fs.rmSync(dir, { recursive: true, force: true });
