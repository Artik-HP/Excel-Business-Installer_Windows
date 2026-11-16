// Порядок названий в списках: латиница, затем кириллица по единому русско-украинскому алфавиту, без учёта регистра.
// Правила (src/core/text-order.ts): … г ґ д е є ё ж … и і ї й …; числа внутри названия — по значению.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-sort-"));
const svc = new Service(dir);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const x = (a: string, i: unknown = {}): Promise<any> => svc.execute(a as never, i) as Promise<any>;
const names = ["Яблоко", "абрикос", "Банан", "ананас", "Ёлка", "ежевика", "Еда", "Жук", "Єнот", "Їжак", "Ґанок", "apple", "Zebra", "Banana", "Игрушка", "игла", "Товар 10", "Товар 2"];
const expected = ["apple", "Banana", "Zebra", "абрикос", "ананас", "Банан", "Ґанок", "Еда", "ежевика", "Єнот", "Ёлка", "Жук", "игла", "Игрушка", "Їжак", "Товар 2", "Товар 10", "Яблоко"];
for (const [i, n] of names.entries()) await x("productSave", { sku: "S" + i, name: n, price: 100, cost: 50 });
const got = (await x("snapshot", {})).products.map((p: { name: string }) => p.name);
console.log("получено :", got.join(" | "));
console.log("ожидалось:", expected.join(" | "));
const ok = JSON.stringify(got) === JSON.stringify(expected);
console.log(ok ? "порядок как в правилах: OK" : "ПОРЯДОК НЕ СОВПАДАЕТ С ПРАВИЛАМИ");
svc.workflow.dispose();
svc.db.close();
fs.rmSync(dir, { recursive: true, force: true });
process.exit(ok ? 0 : 1);
