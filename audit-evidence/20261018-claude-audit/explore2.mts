import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");
const { readTableFile } = await import(src + "core/table/formats.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-explore2-"));
const svc = new Service(dir);
const x = (a: string, i: unknown = {}, f?: string, s?: string, files?: string[]) => svc.execute(a as never, i, f, s, files) as Promise<any>;
await x("demo", { enabled: true });
const lm = await x("lowMargin", { thresholdBp: 10000, limit: 50 });
console.log("lowMargin keys:", Object.keys(lm), JSON.stringify(lm).slice(0, 400));
const lm2 = await x("lowMargin", {});
console.log("lowMargin default:", JSON.stringify(lm2).slice(0, 300));
const f = path.join(dir, "составной.xml");
fs.writeFileSync(f, '<?xml version="1.0"?><root><item><id>1</id><part><n>10</n></part><part><n>20</n></part></item><item><id>2</id><part><n>30</n></part></item></root>');
const t = await readTableFile(f);
console.log("XML составной:", JSON.stringify(t.sheets[0].headers), JSON.stringify(t.sheets[0].rows), JSON.stringify(t.warnings ?? []));
const csv = path.join(dir, "ввод.csv");
fs.writeFileSync(csv, "SKU;Название\nA;Один\nB;Два\n");
for (const [label, call] of [["file", () => x("transferOpen", { role: "source" }, csv)], ["files", () => x("transferOpen", { role: "source" }, undefined, undefined, [csv])]] as const) {
  try { console.log("transferOpen via", label, "->", JSON.stringify(await call()).slice(0, 300)); } catch (e) { console.log("transferOpen via", label, "ошибка:", (e as Error).message); }
}
svc.workflow.dispose(); svc.db.close(); fs.rmSync(dir, { recursive: true, force: true });
