// Единовременный скрипт правки: ORDER BY по названиям заменяется ключом сортировки storeflow_sortkey.
// Каждая замена обязана сработать ровно указанное число раз, иначе скрипт останавливается.
const fs = require("fs");
const edits = [
  ["src/core/service.ts", "`SELECT * FROM products WHERE ${filter} ORDER BY ${p.sort},id LIMIT 100 OFFSET ?`", "`SELECT * FROM products WHERE ${filter} ORDER BY ${p.sort === \"price\" ? \"price\" : `storeflow_sortkey(${p.sort})`},${p.sort},id LIMIT 100 OFFSET ?`", 1],
  ["src/core/service.ts", "\"SELECT DISTINCT category FROM products WHERE category IS NOT NULL ORDER BY category\"", "\"SELECT DISTINCT category FROM products WHERE category IS NOT NULL ORDER BY storeflow_sortkey(category),category\"", 1],
  ["src/core/service.ts", "\"SELECT * FROM stores ORDER BY name\"", "\"SELECT * FROM stores ORDER BY storeflow_sortkey(name),name\"", 1],
  ["src/core/service.ts", "\"SELECT * FROM suppliers ORDER BY name\"", "\"SELECT * FROM suppliers ORDER BY storeflow_sortkey(name),name\"", 1],
  ["src/core/service.ts", "ORDER BY name,id LIMIT 100`", "ORDER BY storeflow_sortkey(name),name,id LIMIT 100`", 1],
  ["src/core/ledger.ts", "ORDER BY p.name,b.store LIMIT ${BALANCE_ROWS_LIMIT}", "ORDER BY storeflow_sortkey(p.name),p.name,b.store LIMIT ${BALANCE_ROWS_LIMIT}", 1],
  ["src/core/ledger.ts", "WHERE ps.product=? ORDER BY s.name", "WHERE ps.product=? ORDER BY storeflow_sortkey(s.name),s.name", 1],
  ["src/core/availability.ts", "ORDER BY p.name,s.name,x.store,x.product", "ORDER BY storeflow_sortkey(p.name),p.name,storeflow_sortkey(s.name),s.name,x.store,x.product", 1],
  ["src/core/analytics.ts", "\"SELECT * FROM products ORDER BY name\"", "\"SELECT * FROM products ORDER BY storeflow_sortkey(name),name\"", 1],
  ["src/core/reportbuilder.ts", "FROM report_views ORDER BY name", "FROM report_views ORDER BY storeflow_sortkey(name),name", 1],
  ["src/core/modules/transfer.ts", "FROM transfer_templates ORDER BY name", "FROM transfer_templates ORDER BY storeflow_sortkey(name),name", 1],
  ["src/core/modules/trading.ts", "WHERE key LIKE 'trade.recipe.%' ORDER BY key", "WHERE key LIKE 'trade.recipe.%' ORDER BY storeflow_sortkey(key),key", 1],
  ["src/core/workflow/engine.ts", "FROM workflows ORDER BY name,created", "FROM workflows ORDER BY storeflow_sortkey(name),name,created", 1],
  ["src/core/workflow/engine.ts", "FROM workflow_folders ORDER BY label,path", "FROM workflow_folders ORDER BY storeflow_sortkey(label),label,path", 1],
];
let failed = false;
for (const [file, from, to, count] of edits) {
  const text = fs.readFileSync(file, "utf8");
  const found = text.split(from).length - 1;
  if (found !== count) {
    console.log(`ПРОПУЩЕНО ${file}: найдено ${found}, ожидалось ${count}: ${from.slice(0, 70)}`);
    failed = true;
    continue;
  }
  fs.writeFileSync(file, text.split(from).join(to));
  console.log(`ok  ${file}: ${from.slice(0, 60)}`);
}
process.exit(failed ? 1 : 0);
