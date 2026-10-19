import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
const root=path.dirname(fileURLToPath(import.meta.url));
const read=async(file)=>JSON.parse((await fs.readFile(path.join(root,file),"utf8")).replace(/^\uFEFF/,""));
const hash=(bytes)=>createHash("sha256").update(bytes).digest("hex");
const packaged=await read("ui-packaged-results.json"), source=await read("ui-source-results.json"), followup=await read("ui-formulas-final.json"), rest=await read("ui-connections-repeat.json");
const pack=await read("package-verification.json"), native=await read("native-formula-results.json"), regressions=await read("regressions/probes.json"), nativeRegression=await read("regressions/native-excel.json"), real=await read("real-files.json");
const originals=[];
for(const input of real){const file=path.join("C:/Users/artik/Downloads",input.file),sha256=hash(await fs.readFile(file));originals.push({file,expected:input.sha256,sha256,unchanged:sha256===input.sha256});}
const screenshots=[];
for(const scope of ["source","packaged"])for(const entry of await read(`screenshots-preserved-${scope}.json`)){const sha256=hash(await fs.readFile(entry.source));screenshots.push({scope,file:entry.source,unchanged:sha256===entry.before.toLowerCase()});}
const summary={version:"0.4.1",checkedAt:new Date().toISOString(),requestedMode:"browser + clipboard + manual formula review",buildWin:"PASS",unit:{passed:1080,failed:0,files:60,evidence:"build-win.log"},sourceFull:source.stats,sourceFormulaFollowup:followup.stats,sourceConnectionsFollowup:rest.stats,packagedFull:packaged.stats,nativeFormulas:native,nativeRegressions:nativeRegression,closedAuditIds:["EX04","EX05"],remainingAuditIds:["EX01","EX02","EX03","EX06","EX07","EX08","EX09","EX10"],profiles:["2007","2010","2013","2016","2019","2021"],nativeExcelVersionsActuallyRun:["12.0 / Excel 2007"],package:pack,signatures:await read("signatures.json"),originals,screenshots,allOriginalsUnchanged:originals.every(i=>i.unchanged),allScreenshotsRestored:screenshots.every(i=>i.unchanged)};
await fs.writeFile(path.join(root,"qa-summary.json"),JSON.stringify(summary,null,2));
const fixed=regressions.filter(r=>["A05","A06"].includes(r.id));
if(!summary.allOriginalsUnchanged||!summary.allScreenshotsRestored||!native.every(r=>r.passed)||!fixed.every(r=>r.status==="PASS"))throw new Error("Final integrity or compatibility verification failed");
const content=`# StoreFlow 0.4.1 — совместимость Excel и формулы через OreateAI / Kooko

Дата: 17.10.2026. Изменения внесены в рабочий проект; версия package.json, lockfile, brand и готового приложения согласована: **0.4.1**. Установщик и Portable созданы в release/compatibility-0.4.1-20261017. Установка на пользовательскую рабочую базу не выполнялась.

## Что добавлено

- Профили Excel 2007 / 2010 / 2013 / 2016 / 2019 / 2021 с основными номерами 12.0 / 14.0 / 15.0 / 16.0 / 16.0 / 16.0.
- Окно «Excel → Формулы и совместимость Excel»: задача, выбранная версия, подготовка запроса, копирование, открытие конкретного сайта, вставка ответа, проверка и экспорт формулы в выбранную ячейку отдельной XLSX-копии.
- OreateAI и Kooko подключены в согласованном пользователем режиме через браузер и буфер обмена. Открываются только два фиксированных адреса. Нет автоматической отправки запроса, файлов, строк или скрытых запросов к закрытым API.
- Запрос включает названия столбцов только по отдельному выбору пользователя; строки таблицы не включаются.
- Проверяется поддерживаемая структура формулы, часть правил количества аргументов, кавычки/скобки, границы адресов и известные функции по версиям. Русский синтаксис переводится в английскую запись XLSX без изменения текста в кавычках. Непроверенные функции, именованные диапазоны, внешние ссылки и DDE не проходят новый экспорт формулы.
- Для XLSX исходный пакет, стили и прежние формулы сохраняются. Выбранная обычная ячейка меняется только в копии; существующие формулы защищены. Несохранённые изменения обычного редактора в этот режим не включаются. Для остальных форматов экспортируется нормализованная рабочая таблица.
- В торговых таблицах добавлены выбор версии и отчёт несовместимых функций с координатами. Известная более новая функция блокирует экспорт исходной книги для старого профиля; неизвестная показывается для ручной проверки.
- Копирование работает через ограниченный IPC и системный буфер в main. Запрет браузерных разрешений в приложении сохранён. После завершения записи буфера показывается подтверждение.

Формулы не вычисляются внутри StoreFlow: результат пересчитывает Excel. Если книга использует ручной режим вычислений, потребуется пересчёт в Excel. Проверка не удостоверяет бизнес-логику и все возможные ссылки. Справочник консервативный и не покрывает все функции Excel.

## Проверки

| Проверка | Результат |
|---|---|
| Финальный build:win: типы, lint, тесты, сборка, лицензии, NSIS + Portable | PASS |
| Финальный полный набор Vitest | 1080 PASS / 0 FAIL, 60 файлов |
| Дополнительные тесты совместимости | 53 сценария входят в эти 1080 |
| Новые интерфейсные сценарии из исходников после исправления тестового восстановления буфера | ${followup.stats.expected} PASS / ${followup.stats.unexpected} FAIL |
| Полный GUI-прогон готовой программы | ${packaged.stats.expected} PASS / ${packaged.stats.unexpected} FAIL / ${packaged.stats.skipped} skipped |
| Реальное открытие и пересчёт 6 общих примеров + копии из UI | ${native.filter(r=>r.passed).length} PASS, фактический Excel 12.0; результат 7 |
| Настройки вычислений и порядок XML книги | A05/A06 PASS; оба экспорта открылись в Excel 2007 |
| Совпадение пакета с текущей компиляцией | ${pack.compiledFilesMatch} файлов; версия ${pack.version} |
| Документы пакета | ${pack.documentsMatch} совпадают с внешними документами выпуска; ${pack.sourceDocumentsMatch} совпадают с текущими исходниками; COMMERCIAL_PLAN проверяется как предусмотренный снимок выпуска |
| Четыре пользовательских XLSX | Открыты, формулы заказа сохранены, оригиналы не изменились |
| Исходные скриншоты документации после UI-проверок | Побайтово восстановлены |

Подробные JSON/логи лежат рядом. Финальный результат Vitest взят из build-win.log; unit-results.json относится к промежуточному успешному прогону перед окончательной упаковкой. package-verification.json содержит хэши и размеры выпуска.

Первый полный GUI-прогон исходников дал **${source.stats.expected} PASS / ${source.stats.unexpected} FAIL**. Один сбой относился к восстановлению тестом буфера обмена после успешного выполнения нового сценария: тестовый помощник исправлен для нового API ClipboardItem, повтор трёх сценариев успешен. Второй сбой — существующий REST download/upload сценарий; отдельный повтор дал ${rest.stats.expected} PASS / ${rest.stats.unexpected} FAIL. Первоначальный лог и traces сохранены в source-first-failures, исходный FAIL не удалён. В одном запуске build:win одновременно с GUI не прошёл относительный тест скорости shared strings (282 мс против 268 мс); отдельный финальный build:win прошёл все 1080 тестов без изменения этого теста. Лог попытки сохранён в build-win-load-attempt.log.

## Какие версии Excel действительно запускались

| Профиль | Проверка правил и XLSX | Непосредственный запуск соответствующего Office |
|---|---|---|
| Excel 2007 / 12.0 | PASS в выполненных сценариях | PASS, установлен Excel 2007 |
| Excel 2010 / 14.0 | PASS в выполненных сценариях | NOT TESTED |
| Excel 2013 / 15.0 | PASS в выполненных сценариях | NOT TESTED |
| Excel 2016 / 16.0 | PASS в выполненных сценариях | NOT TESTED |
| Excel 2019 / 16.0 | PASS в выполненных сценариях | NOT TESTED |
| Excel 2021 / 16.0 | PASS в выполненных сценариях | NOT TESTED |

Все шесть файлов с общим примером проверены именно одним фактически установленным Excel 2007. Имя профиля в файле не означает запуска другой версии Office. Новые функции старому Excel не добавляются. Макросы, подключение к аккаунтам сайтов, отправка реальных данных, чистая установка, обновление пользовательской базы и проверка других ОС не выполнялись. Готовые EXE имеют статус NotSigned; цифровая подпись не заявляется.

## Связь с предыдущим аудитом

Закрыты **EX04** (потеря настроек вычислений) и **EX05** (неверный порядок calcPr/extLst). Дополнительно исправлено сохранение устаревшей цепочки вычислений: удаляются сама часть, связь и запись Content Types, а не создаётся пустая цепочка. Тесты охватывают обычный и парный calcPr, нестандартное имя части цепочки, сохранение формул/стилей и расширение dimension при вставке нового столбца.

Открыты EX01, EX02, EX03, EX06, EX07, EX08, EX09, EX10 и ограничение CSV L01. Эта работа не объявляет весь Excel-модуль свободным от ранее найденных ошибок. Исторический аудит excel-audit/20261017-200935 сохранён без переписывания.

Инструкция для пользователя находится в docs/EXCEL_COMPATIBILITY.md и включена в выпуск.
`;
await fs.writeFile(path.join(root,"CHANGE_REPORT.md"),content);
console.log(JSON.stringify({version:summary.version,packaged:packaged.stats,native:native.filter(r=>r.passed).length,originalsUnchanged:summary.allOriginalsUnchanged,screenshotsRestored:summary.allScreenshotsRestored},null,2));
