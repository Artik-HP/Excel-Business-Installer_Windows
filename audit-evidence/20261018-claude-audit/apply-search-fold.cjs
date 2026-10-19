const fs = require("fs");
const edits = [
  // колонка в базе
  ["src/core/database.ts", "import { sortKey } from \"./text-order.js\";", "import { sortKey } from \"./text-order.js\";\nimport { searchFold } from \"./search-fold.js\";", 1],
  ["src/core/database.ts", "typeof value === \"string\" ? value.normalize(\"NFKC\").toLowerCase() : \"\",", "typeof value === \"string\" ? searchFold(value) : \"\",", 1],
  // шаблоны запросов
  ["src/core/service.ts", "function searchPattern(search: string) {\n  return (\n    \"%\" +\n    search\n      .normalize(\"NFKC\")\n      .toLowerCase()\n      .replace(/[\\%_]/g, \"\\$&\") +\n    \"%\"\n  );\n}", "function searchPattern(search: string) {\n  return \"%\" + searchFold(search).replace(/[\\%_]/g, \"\\$&\") + \"%\";\n}", 1],
  ["src/core/service.ts", "import { humanizeDbError } from \"./errors.js\";", "import { humanizeDbError } from \"./errors.js\";\nimport { searchFold } from \"./search-fold.js\";", 1],
  ["src/core/lots.ts", "const search = (f.search ?? \"\").normalize(\"NFKC\").toLowerCase();", "const search = searchFold(f.search ?? \"\");", 1],
  ["src/core/lots.ts", "import type { Database } from \"./database.js\";", "import type { Database } from \"./database.js\";\nimport { searchFold } from \"./search-fold.js\";", 1],
  ["src/core/modules/system.ts", "input.search.normalize(\"NFKC\").toLowerCase().replace(", "searchFold(input.search).replace(", 1],
  ["src/core/reportbuilder.ts", "const likePattern = (search: string) =>\n  \"%\" +\n  search\n    .normalize(\"NFKC\")\n    .toLowerCase()\n    .replace(/[\\%_]/g, \"\\$&\") +\n  \"%\";", "const likePattern = (search: string) =>\n  \"%\" + searchFold(search).replace(/[\\%_]/g, \"\\$&\") + \"%\";", 1],
  ["src/core/reportbuilder.ts", "import type { Database } from \"./database.js\";", "import type { Database } from \"./database.js\";\nimport { searchFold } from \"./search-fold.js\";", 1],
  ["src/core/purchasing.ts", "const likePattern = (search: string) =>\n  \"%\" +\n  search\n    .normalize(\"NFKC\")\n    .toLowerCase()\n    .replace(/[\\%_]/g, \"\\$&\") +\n  \"%\";", "const likePattern = (search: string) =>\n  \"%\" + searchFold(search).replace(/[\\%_]/g, \"\\$&\") + \"%\";", 1],
];
let failed = false;
for (const [file, from, to, count] of edits) {
  const text = fs.readFileSync(file, "utf8");
  const found = text.split(from).length - 1;
  if (found !== count) { console.log(`ПРОПУЩЕНО ${file}: найдено ${found}, ожидалось ${count}: ${from.slice(0, 80).replace(/\n/g, "⏎")}`); failed = true; continue; }
  fs.writeFileSync(file, text.split(from).join(to));
  console.log(`ok  ${file}: ${from.slice(0, 60).replace(/\n/g, "⏎")}`);
}
process.exit(failed ? 1 : 0);
