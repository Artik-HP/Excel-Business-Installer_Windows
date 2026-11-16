const fs = require("fs");
const edits = [
  ["src/core/analytics.ts", "ORDER BY p.name`,", "ORDER BY storeflow_sortkey(p.name),p.name,storeflow_sortkey(s.name),s.name`,", 1],
  ["src/core/documents/builders.ts", "ORDER BY p.category,p.name LIMIT ${maxRows + 1}", "ORDER BY storeflow_sortkey(p.category),p.category,storeflow_sortkey(p.name),p.name LIMIT ${maxRows + 1}", 1],
  ["src/core/documents/builders.ts", "ELSE p.minimum END,p.name LIMIT 15", "ELSE p.minimum END,storeflow_sortkey(p.name),p.name LIMIT 15", 1],
  ["src/core/modules/system.ts", "ORDER BY p.name,s.name LIMIT 30", "ORDER BY storeflow_sortkey(p.name),p.name,storeflow_sortkey(s.name),s.name LIMIT 30", 1],
  ["src/core/assistant/index.ts", "ORDER BY COALESCE(b.qty,0),p.name,s.name LIMIT ${MAX_ROWS}", "ORDER BY COALESCE(b.qty,0),storeflow_sortkey(p.name),p.name,storeflow_sortkey(s.name),s.name LIMIT ${MAX_ROWS}", 1],
  ["src/core/lots.ts", "ORDER BY (l.expiry IS NULL),l.expiry,p.name,l.id,b.store LIMIT ? OFFSET ?", "ORDER BY (l.expiry IS NULL),l.expiry,storeflow_sortkey(p.name),p.name,l.id,b.store LIMIT ? OFFSET ?", 1],
  ["src/core/purchasing.ts", "ORDER BY p.name,p.sku`", "ORDER BY storeflow_sortkey(p.name),p.name,storeflow_sortkey(p.sku),p.sku`", 1],
];
let failed = false;
for (const [file, from, to, count] of edits) {
  const text = fs.readFileSync(file, "utf8");
  const found = text.split(from).length - 1;
  if (found !== count) { console.log(`ПРОПУЩЕНО ${file}: найдено ${found}, ожидалось ${count}: ${from.slice(0, 70)}`); failed = true; continue; }
  fs.writeFileSync(file, text.split(from).join(to));
  console.log(`ok  ${file}: ${from.slice(0, 60)}`);
}
process.exit(failed ? 1 : 0);
