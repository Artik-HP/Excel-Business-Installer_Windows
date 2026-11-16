// Что есть в только что созданной (не демо) базе: нужные для числовой проверки магазины и права.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-fresh-"));
const svc = new Service(dir);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const x = (a: string, i: unknown = {}): Promise<any> => svc.execute(a as never, i) as Promise<any>;
const s = await x("snapshot", {});
console.log("stores", JSON.stringify(s.stores));
console.log("products", s.products.length, "docs", s.documents.length);
console.log("keys", Object.keys(s).join(","));
console.log("metrics", JSON.stringify(s.metrics));
svc.workflow.dispose();
svc.db.close();
fs.rmSync(dir, { recursive: true, force: true });
