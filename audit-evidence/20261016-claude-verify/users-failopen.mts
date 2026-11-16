// Перепроверка находки Codex («данные доступны без входа при нечитаемом users.json»), своими средствами.
// Смотрим, включена ли защита (UserStore.protected) в разных состояниях файла пользователей:
//   нет файла (ожидаемо: защиты нет), файл с пользователем (защита есть), файл с мусором (закрыто по замыслу в
//   коде: «защита не выключается молча»), каталог вместо файла (читается с ошибкой EISDIR; так же для читателя
//   выглядят EACCES и временный EBUSY от антивируса).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const root = "file:///D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/src/";
const { UserStore } = await import(root + "core/auth/users.ts");

const results: Record<string, { protected: boolean; users: number }> = {};
function probe(name: string, setup: (file: string) => void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-failopen-"));
  const file = path.join(dir, "users.json");
  setup(file);
  const store = new UserStore(file);
  results[name] = { protected: store.protected, users: store.list().length };
  fs.rmSync(dir, { recursive: true, force: true });
}

probe("файла нет", () => {});
probe("в файле один пользователь", (f) => new UserStore(f).create({ name: "Админ", role: "owner", pin: "123456" }));
probe("в файле мусор", (f) => fs.writeFileSync(f, "{ это не json"));
probe("каталог вместо файла (EISDIR)", (f) => fs.mkdirSync(f));
console.log(JSON.stringify(results, null, 1));
