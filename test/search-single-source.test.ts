import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Охранный тест F12: LIKE-шаблон для поиска строится в одном месте (src/shared/search-fold.ts). Второй
// построитель, не сворачивающий «ё», вернул бы прежний дефект в отдельном разделе программы.
const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? walk(full) : /\.(ts|tsx)$/.test(e.name) ? [full] : [];
  });

describe("единый источник поиска", () => {
  const files = walk("src");
  const escaping = String.raw`/[\\%_]/g`; // экранирование служебных символов LIKE
  it("экранирование служебных символов LIKE встречается только в общем модуле поиска", () => {
    const offenders = files
      .filter((f) => !f.replaceAll("\\", "/").endsWith("src/shared/search-fold.ts"))
      .filter((f) => fs.readFileSync(f, "utf8").includes(escaping));
    expect(offenders).toEqual([]);
  });
  it("все разделы с поиском по тексту подключают общий модуль", () => {
    const users = [
      "src/core/service.ts",
      "src/core/purchasing.ts",
      "src/core/reportbuilder.ts",
      "src/core/lots.ts",
      "src/core/modules/system.ts",
      "src/renderer/TradeWorkspace.tsx",
    ];
    for (const file of users)
      expect(fs.readFileSync(file, "utf8"), file).toMatch(/search-fold/);
    // функция свёртки столбца в базе берёт тот же алгоритм
    expect(fs.readFileSync("src/core/database.ts", "utf8")).toMatch(/searchFold\(value\)/);
  });
  it("ядро только переиспользует общий модуль и не копирует его", () => {
    const core = fs.readFileSync("src/core/search-fold.ts", "utf8");
    expect(core).toMatch(/export \* from "..\/shared\/search-fold\.js"/);
    expect(core).not.toMatch(/toLowerCase|normalize/);
  });
});
