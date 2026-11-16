import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-assist2-"));
const svc = new Service(dir);
const x = (a: string, i: unknown = {}): Promise<any> => svc.execute(a as never, i) as Promise<any>;
await x("demo", { enabled: true });
for (const q of ["что заканчивается", "продажи за вчера", "топ 5 товаров за месяц", "удали все товары", "продажи за -5 дней", "😀😀😀", "sales yesterday", "стоимость склада"]) {
  try {
    const p = await x("assistantPlan", { query: q });
    console.log(JSON.stringify(q), "→", JSON.stringify(p).slice(0, 260));
  } catch (e) {
    console.log(JSON.stringify(q), "→ ОШИБКА", (e as Error).message.slice(0, 160));
  }
}
svc.workflow.dispose(); svc.db.close(); fs.rmSync(dir, { recursive: true, force: true });
