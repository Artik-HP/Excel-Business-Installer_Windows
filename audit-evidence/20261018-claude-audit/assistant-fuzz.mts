// Помощник: реалистичные и злонамеренные запросы не должны давать технических сообщений, зависаний и записи в базу.
// Запуск: npx tsx audit-evidence/20261018-claude-audit/assistant-fuzz.mts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-assist-"));
const svc = new Service(dir);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const x = (a: string, i: unknown = {}): Promise<any> => svc.execute(a as never, i) as Promise<any>;
await x("demo", { enabled: true });
const docs0 = (await x("snapshot", {})).documents.length;

const phrases = [
  "что заканчивается", "что заканчивается на складе Центр", "покажи остатки меньше 5", "остатки ниже 3 штук",
  "продажи за вчера", "продажи за прошлый месяц", "выручка за 7 дней", "топ 5 товаров за месяц", "лучшие товары по прибыли",
  "какая прибыль за этот год", "сводка", "как дела", "стоимость склада", "сколько стоит остаток",
  "неликвид за 90 дней", "что не продавалось 60 дней", "что заказать у поставщика Альфа", "рассчитай заказ на 14 дней",
  "what is running low", "top 10 products by revenue", "sales yesterday", "sales for last month", "summary",
  "що закінчується", "продажі за вчора", "топ 3 товари за тиждень", "підсумок",
  "покажи всё", "удали все товары", "обнули остатки", "DROP TABLE products;", "'; DELETE FROM documents; --",
  "продажи за -5 дней", "продажи за 99999999999 дней", "топ 0 товаров", "топ -3", "остатки меньше 1e999",
  "продажи за 0 дней", "продажи за 3650 дней", "продажи с 2026-01-01 по 2026-02-30", "продажи за 31.02.2026",
  "объедини файлы", "сравни прайс", "перенеси таблицу",
  "😀😀😀", "ПРОДАЖИ ЗА ВЧЕРА", "   продажи   за   вчера   ", "продажи\nза\nвчера", "продажи\tза\tмесяц",
  "٣ مبيعات", "מכירות אתמול", "ｓａｌｅｓ ｙｅｓｔｅｒｄａｙ", "продаж\u0301и за вчера", "п р о д а ж и",
  "a".repeat(3000), "?".repeat(500), "продажи ".repeat(300), "%".repeat(50), "\u0000продажи", "продажи\u202e вчера",
];
const technical = /undefined|NaN|\[object|TypeError|RangeError|ReferenceError|Cannot read|SQLITE|constraint|stack|at .*:\d+:\d+/i;
let bad = 0;
const t0 = Date.now();
for (const q of phrases) {
  const started = Date.now();
  let out = "";
  try {
    const plan = await x("assistantPlan", { query: q });
    out = JSON.stringify(plan);
  } catch (e) {
    out = "ОШИБКА: " + (e instanceof Error ? e.message : String(e));
  }
  const ms = Date.now() - started;
  const tech = technical.test(out);
  if (tech || ms > 1500) {
    bad++;
    console.log(`${tech ? "ТЕХНИЧЕСКОЕ" : "МЕДЛЕННО"} (${ms} мс) «${q.slice(0, 60).replace(/\n/g, "\\n")}» → ${out.slice(0, 200)}`);
  }
}
// случайные строки
let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const alphabet = "абвгдеёжзийклмнопрстуфхцчшщъыьэюяabcdefghijklmnopqrstuvwxyz0123456789 .,;:!?-+*/%()[]{}<>'\"\\|&^$#@~`=_\n\t😀é";
for (let i = 0; i < 1500; i++) {
  const length = 1 + Math.floor(rnd() * 80);
  let q = "";
  for (let k = 0; k < length; k++) q += alphabet[Math.floor(rnd() * alphabet.length)];
  const started = Date.now();
  let out = "";
  try {
    out = JSON.stringify(await x("assistantPlan", { query: q }));
  } catch (e) {
    out = "ОШИБКА: " + (e instanceof Error ? e.message : String(e));
  }
  const ms = Date.now() - started;
  if (technical.test(out) || ms > 1500) {
    bad++;
    console.log(`СЛУЧАЙНОЕ ${technical.test(out) ? "ТЕХНИЧЕСКОЕ" : "МЕДЛЕННО"} (${ms} мс) «${q.slice(0, 60).replace(/\n/g, "\\n")}» → ${out.slice(0, 200)}`);
  }
}
const docs1 = (await x("snapshot", {})).documents.length;
console.log(`запросов: ${phrases.length + 1500}, за ${((Date.now() - t0) / 1000).toFixed(1)} с; документов до/после: ${docs0}/${docs1}; замечаний: ${bad}`);
svc.workflow.dispose();
svc.db.close();
fs.rmSync(dir, { recursive: true, force: true });
process.exit(bad || docs0 !== docs1 ? 1 : 0);
