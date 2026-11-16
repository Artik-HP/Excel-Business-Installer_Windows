// Строит таблицы Markdown по результатам install-test.ps1 (install-test-default.json, install-test-nodesktop.json)
// и install-test-msi.ps1 (install-test-msi.json), чтобы не переписывать итоги проверки установщиков вручную.
// Запуск: node audit-remediation-results/evidence/make-install-table.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const labels = {
  "preconditions-clean": "Проверочная идентичность до установки отсутствует (папка данных, каталог, запись реестра, ярлыки)",
  "installer-exit-code": "Тихая установка завершилась кодом 0",
  "msi-install-exit-code": "Тихая установка MSI для текущего пользователя завершилась кодом 0",
  "files-installed": "Установлены EXE и `resources\\app.asar`",
  "docs-installed": "Установлены `README.md` и папка `docs`",
  "registry-entry": "Запись в «Установка и удаление» (раздел реестра пользователя)",
  "registry-uninstall-string": "В записи есть команда удаления",
  "registry-version": "В записи есть версия",
  "registry-uninstall-string-points-to-install-dir": "Команда удаления указывает на деинсталлятор в выбранной папке",
  "start-menu-shortcut": "Ярлык в меню «Пуск» создан",
  "start-menu-shortcut-target": "Ярлык меню «Пуск» указывает на установленный EXE",
  "desktop-shortcut-created": "Ярлык на рабочем столе создан (по умолчанию)",
  "desktop-shortcut": "Ярлык на рабочем столе создан",
  "desktop-shortcut-target": "Ярлык рабочего стола указывает на установленный EXE",
  "desktop-shortcut-absent": "Ярлык на рабочем столе не создан (параметр `--no-desktop-shortcut`)",
  "user-data-marker-created": "В папке данных проверочной идентичности создан файл-метка (имитация данных пользователя)",
  "installed-app-smoke": "Установленная программа запускается (`--smoke`: окно и главный экран)",
  "upgrade-installer-exit-code": "Установка новой версии поверх прежней завершилась кодом 0",
  "upgrade-exit-code": "Установка новой версии поверх прежней завершилась кодом 0",
  "upgrade-single-registry-entry": "После обновления одна запись в реестре, а не две",
  "upgrade-version-changed": "Версия в записи реестра изменилась",
  "upgrade-files-present": "После обновления файлы на месте",
  "upgrade-user-data-kept": "После обновления файл-метка данных на месте и не изменён",
  "upgrade-start-menu-shortcut-kept": "После обновления ярлык меню «Пуск» сохранён",
  "upgrade-desktop-shortcut-kept": "После обновления ярлык рабочего стола сохранён",
  "upgrade-shortcuts-kept": "После обновления оба ярлыка сохранены",
  "upgrade-app-smoke": "Обновлённая программа запускается (`--smoke`)",
  "uninstaller-exit-code": "Тихое удаление завершилось кодом 0",
  "msi-uninstall-exit-code": "Удаление MSI по коду продукта завершилось кодом 0",
  "install-folder-removed": "Каталог установки удалён полностью",
  "registry-entry-removed": "Запись реестра удалена",
  "start-menu-shortcut-removed": "Ярлык меню «Пуск» удалён",
  "desktop-shortcut-removed": "Ярлык рабочего стола удалён",
  "user-data-kept-after-silent-uninstall": "После тихого удаления файл-метка данных на месте (данные не стираются)",
  "user-data-kept-after-uninstall": "После удаления файл-метка данных на месте (данные не стираются)",
  "real-database-untouched": "Рабочая база пользователя не изменилась (SHA-256 до и после совпадает)",
};
const read = (name) => {
  const file = path.join(here, name);
  if (!fs.existsSync(file)) return null;
  const buf = fs.readFileSync(file);
  const text = buf[0] === 0xff && buf[1] === 0xfe ? buf.toString("utf16le") : buf.toString("utf8");
  try { return JSON.parse(text.replace(/^﻿/, "").replace(/\0/g, "")); } catch { return { parseError: text.slice(0, 300) }; }
};
function merged(files, columns) {
  const runs = files.map(read);
  const order = [];
  for (const r of runs) if (r?.steps) for (const k of Object.keys(r.steps)) if (!order.includes(k)) order.push(k);
  let total = 0, ok = 0;
  const rows = order.map((step) => {
    const cells = runs.map((r) => {
      const v = r?.steps?.[step];
      if (!v) return "—";
      total++; if (v.ok) ok++;
      return v.ok ? "да" : "**НЕТ**";
    });
    const detailSource = String(runs.map((r) => r?.steps?.[step]?.detail).find((d) => d) ?? "").replace(/\|/g, "/").replace(/\s+/g, " ");
    // длинные пути и вывод процессов не нужны в отчёте (они есть в JSON); оставляем только значимые значения
    let detail = "";
    if (step === "upgrade-version-changed") detail = detailSource;
    else if (step === "registry-entry") detail = (/name=([^;]+); version=([^;]+); publisher=([^;]+)/.exec(detailSource) ?? []).slice(1).map((s, i) => ["запись", "версия", "издатель"][i] + " " + s.trim()).join(", ");
    else if (step.endsWith("smoke")) detail = [/exit=\d+/.exec(detailSource)?.[0], /screenshot bytes=\d+/.exec(detailSource)?.[0]].filter(Boolean).join("; ");
    else if (step === "real-database-untouched") detail = "SHA-256 " + detailSource.slice(0, 8) + "…" + detailSource.slice(-5);
    else if (/exit-code$/.test(step)) detail = /exit=-?\d+/.exec(detailSource)?.[0] ?? "";
    return `| ${labels[step] ?? step} | ${cells.join(" | ")} | ${detail} |`;
  });
  const missing = files.filter((f, i) => !runs[i]?.steps);
  const head = `| Проверка | ${columns.join(" | ")} | Значение |\n|---|${columns.map(() => "---").join("|")}|---|`;
  const failedAny = runs.some((r) => r && r.allOk === false);
  return { total, ok, text: `${head}\n${rows.join("\n")}`, missing, failedAny };
}
const mode = process.argv[2] ?? "nsis";
let result;
if (mode === "msi") result = merged(["install-test-msi.json"], ["MSI, текущий пользователь"]);
else result = merged(["install-test-default.json", "install-test-nodesktop.json"], ["Обычная установка", "Без ярлыка рабочего стола"]);
if (result.missing.length) console.log(`Нет данных: ${result.missing.join(", ")}\n`);
console.log(`Пройдено ${result.ok} из ${result.total} проверок.\n`);
console.log(result.text);
