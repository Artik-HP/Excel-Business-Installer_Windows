// Запуск на повреждённом и «чужом» файле базы: понятная ошибка, файл не трогается, есть путь к восстановлению.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");
const cases: [string, () => Buffer][] = [
  ["мусор вместо SQLite", () => Buffer.from("это совсем не база данных ".repeat(200))],
  ["пустой файл", () => Buffer.alloc(0)],
  ["обрезанная база", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-src-"));
    const s = new Service(dir);
    s.workflow.dispose(); s.db.close();
    const full = fs.readFileSync(path.join(dir, "storeflow.sqlite"));
    fs.rmSync(dir, { recursive: true, force: true });
    return full.subarray(0, Math.floor(full.length / 2));
  }],
];
let bad = 0;
for (const [title, make] of cases) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-corrupt-"));
  const file = path.join(dir, "storeflow.sqlite");
  const bytes = make();
  fs.writeFileSync(file, bytes);
  let message = "";
  try {
    const s = new Service(dir);
    s.workflow.dispose(); s.db.close();
    message = "ОТКРЫЛАСЬ без ошибки";
  } catch (e) {
    message = (e as Error).message;
  }
  const after = fs.readFileSync(file);
  const untouched = Buffer.compare(bytes, after) === 0;
  const technical = /SQLITE_|at .*:\d+|undefined|\[object/.test(message);
  console.log(`${title}: «${message.slice(0, 160)}» файл ${untouched ? "не тронут" : "ИЗМЕНЁН"}${technical ? " | ТЕХНИЧЕСКИЙ ТЕКСТ" : ""}`);
  if (!untouched || technical || message.startsWith("ОТКРЫЛАСЬ")) bad++;
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(bad ? 1 : 0);
