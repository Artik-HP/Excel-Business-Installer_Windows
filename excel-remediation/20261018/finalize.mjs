import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
const root = path.dirname(fileURLToPath(import.meta.url));
const json = async file => JSON.parse((await fs.readFile(path.join(root, file), "utf8")).replace(/^\uFEFF/, ""));
const source = await json("ui-source-results.json"), packaged = await json("ui-packaged-results.json");
for (const result of [source, packaged]) if (result.stats.unexpected || result.stats.skipped || result.stats.flaky || result.stats.expected !== 101) throw new Error("Incomplete UI acceptance");
const probes = await json("probes.json");
if (probes.length !== 21 || probes.some(r => r.status !== "PASS")) throw new Error("Probe failure");
const dates = await json("native-dates.json"), native = await json("native-excel.json"), grouped = await json("native-real-grouped.json"), formulas = await json("native-formula-results.json"), files = await json("real-files.json"), pkg = await json("package-verification.json");
if (dates.length !== 24 || dates.some(r => !r.pass) || native.length !== 8 || native.some(r => !r.opened) || !grouped.passed || formulas.length !== 7 || formulas.some(r => !r.passed) || !pkg.ok) throw new Error("Native/package acceptance failure");
const unchanged = [];
for (const file of files) {
  const hash = createHash("sha256").update(await fs.readFile(path.join(os.homedir(), "Downloads", file.file))).digest("hex");
  if (hash !== file.sha256 || !file.sourceUnchanged || file.formulaMismatch) throw new Error("Input integrity failure: " + file.file);
  unchanged.push({ file: file.file, sha256: hash, unchanged: true });
}
const build = await fs.readFile(path.join(root, "build-win.log"), "utf8");
if (!/1109 passed/.test(build) || !/61 passed/.test(build) || !build.includes("StoreFlow-Portable-0.4.2.exe")) throw new Error("Build acceptance failure");
for (const suffix of ["source", "packaged"]) {
  const screenshots = await json(`screenshots-preserved-${suffix}.json`);
  if (screenshots.some(r => r.before !== r.after)) throw new Error("Screenshot preservation failed");
}
const fixes = {
  EX01: "Дата/время и нативный тип Excel сохранены; XLSX/XLS/XLSB, 1900/1904, копирование и отмена",
  EX02: "Неполные строки остаются в диагностике с физическими номерами",
  EX03: "Проверенные аддитивные итоги обновляются; неоднозначные копии блокируются",
  EX06: "Скрытие переживает переименование, экспорт и отмену",
  EX07: "Вычисления сохраняют число/текст/boolean; потеря точности отвергается атомарно",
  EX08: "Диагностика перечисляет конфликтующие упаковки одного SKU между магазинами/файлами",
  EX09: "Изменения столбцов 100/101/120/200 проходят Service и сохраняются в XLSX",
  EX10: "Поздний выбор папки сохраняет маску и не возвращает заменённый триггер",
};
const summary = { version: "0.4.2", checkedAt: new Date().toISOString(), closed: Object.keys(fixes), priorFixesRechecked: ["EX04", "EX05"], csvL01: "Documented rectangular-table contract; missing syntax is not retained", unitTests: 1109, unitFiles: 61, addedUnitTests: 29, sourceUI: source.stats, packagedUI: packaged.stats, independentProbes: probes.length, randomizedAllocationCases: 500, nativeDateCases: dates.length, nativeRegressionBooks: native.length, nativeRealGrouped: grouped, nativeFormulaCases: formulas.length, actualExcelVersions: [...new Set(dates.map(r => r.version))], originalFiles: unchanged, package: pkg, signatures: await json("signatures.json"), boundaries: ["Excel 2010/2013/2016/2019/2021 not installed or executed", "No clean installation, upgrade, uninstall, MSI rebuild, live provider login/API, deployment, commit or push", "Active installation and user databases not changed", "Generated EXE files are not digitally signed"] };
await fs.writeFile(path.join(root, "qa-summary.json"), JSON.stringify(summary, null, 2) + "\n");
const rows = Object.entries(fixes).map(([id, fix]) => `| ${id} | PASS | ${fix} |`).join("\n");
const report = `# Исправления Excel-аудита и выпуск StoreFlow 0.4.2

Исправлены восемь оставшихся подтверждённых дефектов. Ранее исправленные EX04/EX05 повторно проверены. Исторические отчёты аудита и выпуска 0.4.1 сохранены.

## Закрытие находок

| Находка | Статус | Результат |
|---|---|---|
${rows}
| EX04 | PASS повторно | Итерации, 500 итераций и PrecisionAsDisplayed сохранены в Excel |
| EX05 | PASS повторно | Книга с extLst открывается в Excel без восстановления |

L01: выбран и явно объяснён контракт прямоугольной таблицы. Короткие CSV-строки дополняются пустыми полями с видимым предупреждением. Синтаксическое отличие отсутствовавшего разделителя от явно пустого поля не сохраняется. Это ограничение объяснено, а не объявлено поддержкой такого различения.

## Выполненные проверки

| Проверка | Результат | Доказательство |
|---|---|---|
| typecheck, lint, полный npm test, build, licenses, NSIS/Portable | PASS; 1109/1109, 61 файл | build-win.log |
| Новые регрессионные unit-сценарии | PASS; 29/29 | test/excel-audit-regressions.test.ts, targeted-unit.log |
| Полный npm run test:ui, исходная программа | PASS; 101/101, 0 skip, 0 flaky | ui-source-results.json |
| Полный UI готового EXE | PASS; 101/101, 0 skip, 0 flaky | ui-packaged-results.json |
| Независимые пробы | PASS; 21/21, в том числе 500 распределений | probes.json |
| Дата/время в настоящем Excel | PASS; 24/24, число + система дат + отображаемый текст | native-dates.json |
| Ранее найденные ошибки и статические итоги | PASS; открыты 8/8 книг | native-excel.json |
| Реальная сгруппированная копия годового отчёта | PASS; N6: 1→2, N3: 4961→4962 | real-grouped.json, native-real-grouped.json |
| Общая формула шести профилей + файл из UI | PASS; 7/7, результат 7 | native-formula-results.json |
| Четыре исходных файла | PASS; SHA-256 неизменны, 704 формулы сохранены | real-files.json, qa-summary.json |
| Состав готовой программы | PASS; 141 compiled-файл, 23 документа поставки, 22 текущих source-документа | package-verification.json |
| Сохранение прежних снимков UI | PASS; исходные снимки восстановлены побайтно | screenshots-preserved-source.json, screenshots-preserved-packaged.json |

Нативные проверки выполнены только Microsoft Excel 2007 / 12.0. Название профиля 2010/2013/2016/2019/2021 не означает запуска такой версии Office: общий пример из каждого профиля открыт одним установленным Excel 2007. Формулы новее выбранной версии блокируются, новые функции старым версиям Office не добавляются.

В годовом исходнике по-прежнему 2 дублирующих снимка одного артикула/магазина и 76 строк с отрицательным остатком. Полный план по такому входу блокируется. Отдельная тестовая выборка без 78 конфликтных строк дала 25 маршрутов / 34 единицы, баланс 44933→44933; это проверка программы, не рекомендация для полного исходного отчёта. Реальный grouped-тест менял одну строку только в экспортированной QA-копии, без исправления исходных данных.

## Промежуточные результаты

Первый unit-прогон новых тестов выявил ошибки harness: чтение формулы без кэша, неверные аргументы Service, затем неверный контракт excelSave. Исправлен тестовый вызов excelExportBook; финальные 29/29 проходят. Первый полный unit-прогон получил 1108 PASS / 1 FAIL: старый тест требовал строки «36»/«40», то есть прежний дефект EX07. Ожидание обновлено до чисел 36/40; финальный полный прогон 1109/1109.

Первая нативная проверка обнаружила узкий столбец с ### при корректном числовом timestamp. Ширина исправлена; итоговая проверка требует совпадения и Value2, и отображаемого текста и проходит 24/24. Первый A02 использовал локальное String(Date), поэтому после появления настоящей даты он проверял время локального часового пояса; проверка заменена на ISO. Исходные результаты сохранены в probes-first.json. A12 адаптирован под явно описанный контракт CSV.

Первая обёртка полного source-UI была запущена PowerShell 5.1 и остановилась до UI на stderr инструмента сборки. Повтор с PowerShell 7 прошёл полностью. Первый дополнительный real-grouped harness ошибочно использовал mode вместо op в группе условий, что задавало OR; исправлен test-only harness. При первом COM-чтении его JSON PowerShell 5.1 прочитал UTF-8 как ANSI; добавлено явное UTF-8. В скрипте профилей обнаружено вложение массива после ConvertFrom-Json в PowerShell 5.1; исправлено присваивание массива, добавлена проверка ровно 7 результатов. Финальная проверка профилей выполнена PowerShell 7: 7/7 PASS. Исправления harness не меняли продукт и не касались исходника. Промежуточные логи сохранены.

## Артефакты и границы

Сборки находятся в release/audit-fixes-0.4.2-20261018: StoreFlow-Setup-0.4.2.exe и StoreFlow-Portable-0.4.2.exe. Контрольные суммы — package-verification.json. MSI 0.4.2 не создавался. Исполняемые файлы NotSigned. Чистая установка, обновление/удаление установленной программы, другие ОС, запуск Excel 2010–2021 и вход в OreateAI/Kooko не проверялись. Пользовательская база и активная установленная программа не изменялись. Коммиты, push и публикация не выполнялись.

Инструкция включена в поставку: docs/EXCEL_AUDIT_FIXES.md. Проверка формул и ручной порядок работы с OreateAI/Kooko сохранены. Передача данных сайтам через API не добавлялась.
`;
await fs.writeFile(path.join(root, "CHANGE_REPORT.md"), report);
console.log(JSON.stringify({ version: summary.version, unitTests: summary.unitTests, sourceUI: source.stats.expected, packagedUI: packaged.stats.expected, originalsUnchanged: unchanged.length, closed: summary.closed }, null, 2));
