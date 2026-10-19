# Журнал прогресса (рабочий файл, обновляется по ходу работы)

Задание от 19.10.2026: «ПОЛНОЕ ИСПРАВЛЕНИЕ ПРОГРАММЫ ПО ДВУМ АУДИТАМ» (папки `audit-evidence/20261016-readiness`, `audit-evidence/20261018-claude-audit`).
Жёсткие ограничения: без коммитов и push, рабочая БД не трогается (SHA-256 561badf6…1f519), ничего не откатывать у Codex, тесты не ослаблять.

## Этап A — диагностика
- [x] Прочитаны: AUDIT_READINESS_REPORT.md, AUDIT_REPORT.md (все разделы), audit-evidence/20261018-claude-audit/REPORT.md, audit-remediation/*.
- [x] Перезапущены пробы readiness на текущей сборке dist (18.10 16:43): independent-probes 11/11 PASS (были 7/11), helper-probes 72/72 PASS. Вывод: AUD-01 (split), AUD-02 (XML) закрыты в рабочем дереве (Codex R01/R05).

## Этап B/C — исправления (19.10.2026), нумерация D-n — новые подтверждённые дефекты этого прохода

> Это рабочий журнал, писавшийся по ходу работы: номера D-n в нём временные и местами не совпадают с итоговыми. **Окончательная нумерация и описания — в `01-ISSUES-MATRIX.md` и `02-FIXES.md`.**
- [x] D-1 условия «=», «≠», «из списка», «изменилось» считали «7», «007», «7.0», «07» одним значением -> перемещение/перенос по артикулу захватывало чужие товары. Правка `src/core/table/rules.ts` (`codeLike`, `exact`). Проба `evidence/probes/rules-leading-zero.mts`.
- [x] D-2 числа Excel с «шумом» двойной точности (0.1+0.2, 10.000000000000002) блокировали расчёт торговых таблиц ошибкой «более 3 знаков». Правка `src/core/trading/planner.ts` (`excelPrecision`, 15 значащих цифр как у Excel) и `src/core/trading/rules.ts` (`cellText`). Проба `float-noise-probe.mts`.
- [x] D-3 (O3) FORMATDATE/`toDate`: шаблон Excel `dd.mm.yyyy` давал «dd.00.yyyy». Правка `src/core/table/dates.ts` (токены, mm = минуты рядом с часами/секундами, иначе месяц). Тест `test/format-date.test.ts`.
- [x] D-4 точку с грузом «в пути» можно было отключить -> получение отказывало «Выберите активный магазин». Правка `src/core/ledger.ts` (`saveStore` отказывает, `receiveTransfer` объясняет). Тесты `test/transfers-ledger.test.ts`.
- [x] D-5 список перемещений «в пути» в снимке резался на 500 (та же ошибка, что F1, на большем масштабе): теперь до 5 000, самые давние первыми. `src/core/service.ts`.
- Фаззинг фильтров и планировщика (`evidence/probes/trading-filters-fuzz.mts`): 4 000 итераций, 92 030 сверок условий с независимым вычислителем, 2 278 планов с перемещениями — 0 нарушений.
- Пробы ledger-перемещений: `ledger-transfers-probe.mts` (до правок: 1 нарушение D-4; после — 0).
- Unit после D-1/D-2: 1225/1225 (74 файла). Новые файлы тестов: format-date (6), transfers-ledger (12).
- [x] D-6 (O2) даты Excel в редакторе книги превращались в ISO-текст даже без правок (срок годности и т.п.). Теперь неизменённая дата пишется датой в своём формате (XLSX, ODS, экспорт листа/книги, формулы; CSV/JSON/XML — ISO-текстом). Правки: `src/core/table/cell-values.ts`, `xlsx-stream.ts`, `legacy.ts`, `formats.ts`, `excel.ts`, `modules/table.ts`, `modules/formulas.ts`, `trading/workbook.ts`. Тест `test/excel-dates-roundtrip.test.ts` (12). Проба `excel-dates-probe.mts`.
- [x] D-7 (O5) отчёт «Перемещения»: нет точки-получателя; при выборе точки пропадали входящие перемещения. `src/core/analytics.ts` (столбец «Получатель» только у этого отчёта, фильтр `store OR target`). Тест в `test/transfers-ledger.test.ts`.
- Unit после D-6: 1255/1255 (77 файлов).
- [x] O1 главный экран: кэш `Analytics.metrics` (ключ = `total_changes()` + период + день) — повторные снимки без записи (поиск по товарам) не пересчитывают показатели. Тест `test/metrics-cache.test.ts` (5). Оговорка: первый расчёт после записи не ускорен (на 100 тыс. продаж «за всё время» ~2 с).
- [x] Подтверждено кодом/замером (исправлено ранее, не мной сегодня): 4.1 XLSX-обрыв (270 тыс. уникальных строк: 8,5 с вместо 165 с, `xlsx-unique-bench.mts`), 4.7a aria-pressed у периода, 4.7b проверка Windows 10+ (NSIS/MSI), 4.7e переводы значений по умолчанию, F077–F079 ODS-запись/диапазоны/листы, AUD-04 стенд bench (предел keyed), N6 (ошибки показывает act()).
- [x] Тесты перемещений по условиям: `test/trading-filters.test.ts` (5: 800 случайных деревьев И/ИЛИ/НЕ против независимого вычислителя + 300 случайных планов), `test/transfer-conditions.test.ts` (4: конструктор, 120+60 случайных наборов), `test/helpers/rule-oracle.ts`. Мутационная проверка: без правки D-1 три теста падают.
- [x] E2E `test/ui/stock.spec.ts` «a store with goods on the way cannot be switched off…» — прошёл в настоящем Electron (4,1 с).
- Масштаб планировщика: 100 000 строк (50 магазинов × 2000 артикулов), 56 576 маршрутов — 0,94 с, баланс сохранён (`trading-scale-probe.mts`).
- [x] Регрессия после D-1…D-7 + кэш: typecheck и lint чисты; unit 1255+ (см. ниже); **E2E обычная сборка 106 из 106 (4,9 мин)** — `evidence/e2e-dev-run1.log` (было 105, добавлен тест «точка с грузом в пути»).
- [x] Ledger-фаззинг 9 000 операций на текущем дереве: 0 проблем (`evidence/fuzz-ledger-19-10.log`).
- [x] Документы: docs/EXCEL_MODULE.md (форматы XLS/XLSB/ODS, даты, FORMATDATE), docs/TRADING.md (коды с ведущим нулём, 15 цифр Excel), docs/USER_GUIDE_RU.md (перемещения).
- [x] D-8 экспорт «Торговых таблиц» в CSV не следовал настройкам CSV (разделитель/кодировка/десятичный знак: русский Excel читал «12.5» как дату) и превращал числа в текст. `ExcelEngine.textWriteOptions` + `exportTables(..., write)` + числа остаются числами. Тест `test/trading-csv-export.test.ts` (4).
- [x] Тесты свойств заказа поставщикам `test/reorder-properties.test.ts` (4: 2000+1000 товаров, 200 бюджетов): нарушений нет, дефектов не найдено.
- [x] docs/USER_GUIDE_RU.md: убрано устаревшее «XLS и XLSB не читаются».
- [x] Сборка (промежуточная, до последних мелких правок): NSIS+portable+MSI 0.4.2 собраны без ошибок в `%LOCALAPPDATA%\Temp\storeflow-remediation-20261019` (`evidence/electron-builder-1.log`); все NotSigned; `verify-package.mjs` ok (145 файлов, 23 документа); `--smoke` упакованного EXE ok:true. SHA-256: Setup 0D7005C2…C675, Portable 88B58B7E…98E7, MSI 2FA25C37…1430.
- [ ] Промежуточный упакованный UI-набор — запущен (`evidence/e2e-packaged-run1.log`).
- [x] Мелкие правки после сборки: `excelSerial` (даты до 01.03.1900), названия «дата не раньше/не позже» в журнале правил. Нужна ИТОГОВАЯ пересборка и итоговый прогон на ней.
- План дальше: unit -> build -> обход кнопок (`evidence/button-crawl-19-10.mjs`) -> итоговая сборка+упакованный UI-набор -> проверка установщика с тестовой идентичностью (`evidence/electron-builder.install-test.cjs`, `install-test.ps1`) -> матрица (`node evidence/make-matrix.mjs`) -> 03/05.
- [x] D-6 текст -> число склеивал цифры: прайс «100-120» -> 100120, «12 шт 45,00» -> 1245, «45,00 за 12 шт» -> 45,0012; то же в очистке «Текст -> число» (по умолчанию stripSymbols=true) и в столбцах конструктора типа «число». Правки: `src/core/pricelist.ts` (parsePrice6), `src/core/table/decimal.ts` (`Decimal.parseLoose`), `clean.ts`, `transfer.ts`. Тесты `test/price-parse.test.ts` (22), `test/number-loose.test.ts` (26). Проба `price-parse-probe.mts`.
- [x] D-7 (часть O14) столбцы конструктора переноса с типом «число» не следовали десятичному знаку настройки: `WriteOptions.decimalColumns`, `formats.ts`, `transfer.ts`. Артикулы/текст не меняются. Тест в `test/number-loose.test.ts`.
- [x] Мелкие: `excelSerial` до 01.03.1900 (тест), «дата не раньше/не позже» в журнале правил, тест-хук буфера обмена `excel-formulas.spec.ts` (один первый прогон упакованного набора упал в afterEach из-за пустого элемента буфера обмена; повтор 3/3).
- [x] `npm run licenses` выполнен: docs/THIRD_PARTY_* без изменений.

## 19.10 (после сброса лимита) — продолжение
- [x] Обход кнопок на сборке из исходников: 754 нажатия, 18 разделов; технических текстов 0, ошибок консоли/страницы 0 (идентично 18.10); «Продажи» прошли без зависания (`evidence/button-crawl-19-10.json`, `crawl-summary.mjs`).
- [x] D-8: ошибки доступа к файлам (книга открыта в Excel / файла нет): `humanizeFileError` в `src/core/errors.ts`, `read-errors.ts`, журнал переноса; `test/file-errors.test.ts` (19), проба с настоящей блокировкой `locked-file-probe.mts`.
- [x] Проверка 18.10-проб на текущем дереве: numeric-oracle 233/233, formula-compat 58/58, trade-export-fidelity 27/27, trade-multifile 16/16, new-actions 26/26, transit-visibility 9/9, sort/search/assistant — ок (`evidence/probe-suite-19-10.txt`, `numeric-oracle-19-10.log`).
- [x] Предварительные gates: typecheck 0, lint 0, unit 85 файлов / 1351 тест (126 новых).
- [x] Итоговый прогон `evidence/final-run.ps1` (06:20–06:38): typecheck 0, lint 0, unit 1351/1351 (85 файлов), build 0, UI на обычной сборке 106/106 (5,4 мин), electron-builder NSIS+portable+MSI 0 (449 с), verify-package ok, smoke ok, UI на упакованном EXE 106/106 (4,0 мин); итог — `evidence/final-run-summary.json`.
- [x] Проверка установщиков на проверочной идентичности (`install-test.ps1`, `install-test-msi.ps1`): NSIS 49/49 (обычная установка + обновление поверх + удаление; вариант без ярлыка рабочего стола), MSI для текущего пользователя 25/25, portable запускается; рабочая база не изменилась. Первые два запуска NSIS показали 4 и 2 ложных отказа из-за ошибок моего скрипта (имя записи реестра, `InstallLocation`), портативная проверка — из-за вывода в `stdout`; всё описано в 03, раздел 4.
- [x] Заполнены плейсхолдеры в 03 и 05, матрица пересобрана (132 строки), ссылки проверены (`check-links.mjs`).
- [x] Заморозка на время итогового прогона соблюдена: `src/`, `test/`, `docs/`, `README.md`, `package*.json` после его начала не менялись.
- Осталось только то, что вне моих возможностей или требует решения владельца (04).
