// Проба: условия отбора по артикулам с ведущими нулями (007 и 7 — разные товары).
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { compileRule } = await import(src + "core/table/rules.ts");
const headers = ["SKU", "Qty"];
const rows = [["7", "1"], ["007", "1"], ["7.0", "1"], ["0007", "1"], ["07", "1"], ["A7", "1"], [" 007 ", "1"]];
const show = (title: string, rule: unknown) => {
  const test = compileRule(rule as never, headers);
  console.log(title.padEnd(34), JSON.stringify(rows.filter((r) => test(r)).map((r) => r[0])));
};
show("eq 007", { type: "cond", field: "SKU", op: "eq", value: "007" });
show("eq 7", { type: "cond", field: "SKU", op: "eq", value: "7" });
show("ne 007", { type: "cond", field: "SKU", op: "ne", value: "007" });
show("in 007|8", { type: "cond", field: "SKU", op: "in", value: "007|8" });
show("notIn 007", { type: "cond", field: "SKU", op: "notIn", value: "007" });
show("eq 007 (matchCase)", { type: "cond", field: "SKU", op: "eq", value: "007", matchCase: true });
show("between 5..8", { type: "cond", field: "SKU", op: "between", value: "5", value2: "8" });
