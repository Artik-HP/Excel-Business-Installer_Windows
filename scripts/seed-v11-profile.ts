// Тестовый профиль схемы 11 (как у 0.4.x) с данными для проверки обновления до 5.0.0:
//   npx tsx scripts/seed-v11-profile.ts <новая папка профиля>
// Папка должна быть новой или пустой. Содержимое синтетическое: магазины и склад, 60 товаров, приходы, продажи,
// возврат, списание, перемещение «в пути», резерв. Профиль после создания закрыт и не содержит файлов WAL.
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Database } from "../src/core/database";
import { Ledger } from "../src/core/ledger";

const directory = process.argv[2];
if (!directory) throw new Error("Укажите новую папку профиля");
if (fs.existsSync(directory) && fs.readdirSync(directory).length) throw new Error("Папка не пуста: данные не перезаписываются");
fs.mkdirSync(directory, { recursive: true });

const db = new Database(path.join(directory, "storeflow.sqlite"), { targetVersion: 11 });
const ledger = new Ledger(db);
// Service при каждом открытии добавляет этот признак; без него «до» и «после» отличались бы лишней строкой
db.run("INSERT OR IGNORE INTO settings VALUES(?,?)", "dataKind", "real");
const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString();

const stores = ["Центр", "Север", "Юг", "Запад", "Восток"].map((name) =>
  ledger.saveStore({ name: "Магазин " + name, address: "", contact: "", active: true }),
);
const warehouse = ledger.saveStore({ name: "Склад", address: "", contact: "", active: true });
const products = Array.from({ length: 60 }, (_, i) =>
  ledger.saveProduct({
    sku: "UPG-" + String(i + 1).padStart(3, "0"),
    name: "Товар " + (i + 1),
    category: ["Чай", "Кофе", "Сладости"][i % 3],
    cost: 1000 + (i % 7) * 100,
    price: 1800 + (i % 9) * 150,
  }),
);

// приходы 120 суток назад: склад получает всё, магазины — часть ассортимента; у каждого магазина свои остатки
for (const [index, store] of [warehouse, ...stores].entries())
  ledger.post({
    id: randomUUID(),
    kind: "receipt",
    store: store.id,
    note: "Начальный приход",
    created: day(120),
    lines: products
      .filter((_, i) => (i + index) % 3 !== 0)
      .map((p, i) => ({ product: p.id, qty: ((i + index) % 11 + 5) * 1000 })),
  });
// продажи за последние 20 суток (разные по магазинам и товарам)
for (const [index, store] of stores.entries())
  for (const ago of [18, 9, 2])
    ledger.post({
      id: randomUUID(),
      kind: "sale",
      store: store.id,
      created: day(ago),
      lines: products
        .filter((p, i) => (i + index + ago) % 4 === 0 && ledger.balance(store.id, p.id).qty >= 3000)
        .map((p, i) => ({ product: p.id, qty: ((i + ago) % 3 + 1) * 1000 })),
    });
// списание, перемещение «в пути» и резерв: состояния, которые обновление обязано сохранить
const stocked = products.find((p) => ledger.balance(stores[0].id, p.id).qty >= 3000)!;
ledger.post({ id: randomUUID(), kind: "writeoff", store: stores[0].id, note: "Брак", lines: [{ product: stocked.id, qty: 1000 }] });
const transit = ledger.post({
  id: randomUUID(),
  kind: "transfer",
  store: warehouse.id,
  target: stores[1].id,
  note: "Остаётся в пути",
  lines: [{ product: products.find((p) => ledger.balance(warehouse.id, p.id).qty >= 2000)!.id, qty: 2000 }],
});
ledger.reserve({ store: stores[2].id, product: products.find((p) => ledger.balance(stores[2].id, p.id).qty >= 2000)!.id, qty: 1000, customer: "Тестовый покупатель", note: "Резерв для проверки", until: undefined } as never);

const summary = {
  directory: path.resolve(directory),
  userVersion: db.one<{ user_version: number }>("PRAGMA user_version")!.user_version,
  stores: db.one<{ n: number }>("SELECT COUNT(*) n FROM stores")!.n,
  products: db.one<{ n: number }>("SELECT COUNT(*) n FROM products")!.n,
  documents: db.one<{ n: number }>("SELECT COUNT(*) n FROM documents")!.n,
  positions: db.one<{ n: number }>("SELECT COUNT(*) n FROM balances")!.n,
  transitDocument: transit.id,
};
db.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
db.close();
console.log(JSON.stringify(summary, null, 2));
