// Проба: условия по датам в разных записях (ISO с временем из Excel, русская запись, с временем).
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { compileRule } = await import(src + "core/table/rules.ts");
const { parseDate } = await import(src + "core/table/dates.ts");
const headers = ["Date"];
const samples = ["2026-10-17", "2026-10-17T15:30:45.000Z", "2026-10-17T00:00:00.000Z", "17.10.2026", "17/10/2026 15:30", "17.10.26", "2026-10-17 15:30:45", "10/17/2026", "текст", ""];
for (const s of samples) console.log(JSON.stringify(s).padEnd(32), JSON.stringify(parseDate(s)));
const rule = (op: string, value: string, value2?: string) => compileRule({ type: "cond", field: "Date", op, value, ...(value2 ? { value2 } : {}) } as never, headers);
const after = rule("dateAfter", "17.10.2026");
const between = rule("dateBetween", "2026-10-01", "2026-10-31");
const before = rule("dateBefore", "2026-10-16");
console.log("\nafter 17.10.2026   :", samples.map((s) => (after([s]) ? "1" : "0")).join(" "));
console.log("between октябрь    :", samples.map((s) => (between([s]) ? "1" : "0")).join(" "));
console.log("before 2026-10-16  :", samples.map((s) => (before([s]) ? "1" : "0")).join(" "));
