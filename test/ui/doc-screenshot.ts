import fs from "node:fs";
import path from "node:path";

/**
 * Куда сохранить снимок экрана, который служит иллюстрацией документации (`docs/screenshots/…`,
 * `modernization/evidence/screenshots/…`). Раньше каждый прогон набора перезаписывал эти отслеживаемые файлы, и в каждом
 * коммите появлялись «изменения» картинок на десятки байт (шум отрисовки). Теперь обычный прогон кладёт снимок в
 * `test-results/screenshots/` (папка не отслеживается и попадает в диагностику CI), а обновить иллюстрации можно явно:
 * `STOREFLOW_UPDATE_SCREENSHOTS=1` (PowerShell: `$env:STOREFLOW_UPDATE_SCREENSHOTS = "1"; npm run test:ui`).
 */
export function docScreenshot(trackedPath: string): string {
  const target =
    process.env.STOREFLOW_UPDATE_SCREENSHOTS === "1"
      ? trackedPath
      : path.join(process.env.STOREFLOW_SCREENSHOT_DIR || path.join("test-results", "screenshots"), trackedPath.split(/[\\/]/).join("__"));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  return target;
}
