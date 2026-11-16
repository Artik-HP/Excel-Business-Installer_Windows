// Копия рабочей базы пользователя (только чтение оригинала) открывается текущей версией: миграции, целостность.
// Оригинал не открывается и не изменяется: копируются байты файла, дальнейшая работа идёт с копией во временной папке.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");
const real = path.join(process.env.APPDATA!, "storeflow-desktop", "storeflow.sqlite");
const sha = (f: string) => createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const before = sha(real);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-realcopy-"));
fs.copyFileSync(real, path.join(dir, "storeflow.sqlite"));
console.log("хэш оригинала до:", before);
console.log("хэш копии       :", sha(path.join(dir, "storeflow.sqlite")));
const svc = new Service(dir);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const x = (a: string, i: unknown = {}): Promise<any> => svc.execute(a as never, i) as Promise<any>;
const info = await x("dbInfo", {});
console.log("dbInfo:", JSON.stringify(info).slice(0, 400));
console.log("integrityCheck:", JSON.stringify(await x("integrityCheck", {})).slice(0, 300));
const snap = await x("snapshot", {});
console.log("товаров", snap.products.length, "точек", snap.stores.length, "документов", snap.documents.length);
svc.workflow.dispose();
svc.db.close();
fs.rmSync(dir, { recursive: true, force: true });
const after = sha(real);
console.log("хэш оригинала после:", after, after === before ? "(не изменился)" : "(ИЗМЕНИЛСЯ!)");
process.exit(after === before ? 0 : 1);
