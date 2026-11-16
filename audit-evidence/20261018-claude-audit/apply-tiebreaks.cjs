const fs = require("fs");
const edits = [
  ["src/core/service.ts", "\"SELECT * FROM stores ORDER BY storeflow_sortkey(name),name\"", "\"SELECT * FROM stores ORDER BY storeflow_sortkey(name),name,id\"", 1],
  ["src/core/service.ts", "\"SELECT * FROM suppliers ORDER BY storeflow_sortkey(name),name\"", "\"SELECT * FROM suppliers ORDER BY storeflow_sortkey(name),name,id\"", 1],
  ["src/core/analytics.ts", "\"SELECT * FROM products ORDER BY storeflow_sortkey(name),name\"", "\"SELECT * FROM products ORDER BY storeflow_sortkey(name),name,id\"", 1],
  ["src/core/analytics.ts", "ORDER BY storeflow_sortkey(p.name),p.name,storeflow_sortkey(s.name),s.name`,", "ORDER BY storeflow_sortkey(p.name),p.name,p.id,storeflow_sortkey(s.name),s.name,s.id`,", 1],
  ["src/core/documents/builders.ts", "storeflow_sortkey(p.name),p.name LIMIT ${maxRows + 1}", "storeflow_sortkey(p.name),p.name,p.sku LIMIT ${maxRows + 1}", 1],
  ["src/core/documents/builders.ts", "ELSE p.minimum END,storeflow_sortkey(p.name),p.name LIMIT 15", "ELSE p.minimum END,storeflow_sortkey(p.name),p.name,p.sku,s.name LIMIT 15", 1],
  ["src/core/reportbuilder.ts", "FROM report_views ORDER BY storeflow_sortkey(name),name", "FROM report_views ORDER BY storeflow_sortkey(name),name,id", 1],
  ["src/core/modules/system.ts", "ORDER BY storeflow_sortkey(p.name),p.name,storeflow_sortkey(s.name),s.name LIMIT 30", "ORDER BY storeflow_sortkey(p.name),p.name,p.sku,storeflow_sortkey(s.name),s.name LIMIT 30", 1],
  ["src/core/assistant/index.ts", "COALESCE(b.qty,0),storeflow_sortkey(p.name),p.name,storeflow_sortkey(s.name),s.name LIMIT", "COALESCE(b.qty,0),storeflow_sortkey(p.name),p.name,p.sku,storeflow_sortkey(s.name),s.name LIMIT", 1],
  ["src/core/ledger.ts", "ORDER BY storeflow_sortkey(s.name),s.name`", "ORDER BY storeflow_sortkey(s.name),s.name,s.id`", 1],
  ["src/core/purchasing.ts", "ORDER BY storeflow_sortkey(p.name),p.name,storeflow_sortkey(p.sku),p.sku`", "ORDER BY storeflow_sortkey(p.name),p.name,storeflow_sortkey(p.sku),p.sku,l.id`", 1],
];
let failed = false;
for (const [file, from, to, count] of edits) {
  const text = fs.readFileSync(file, "utf8");
  const found = text.split(from).length - 1;
  if (found !== count) { console.log(`ПРОПУЩЕНО ${file}: найдено ${found}, ожидалось ${count}: ${from.slice(0, 80)}`); failed = true; continue; }
  fs.writeFileSync(file, text.split(from).join(to));
  console.log(`ok  ${file}: ${from.slice(0, 60)}`);
}
process.exit(failed ? 1 : 0);
