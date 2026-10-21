# Независимый технический аудит StoreFlow Business Manager 0.3.0

<!-- AUDIT-2026-10-21-PASS5 -->
> **Продолжение аудита StoreFlow 0.4.2, 21.10.2026:** исходное дерево чистое, ветка
> `feature/storeflow-expansion`, HEAD `87d844c` (`patch 0.4.2 PASS4`). Сведения ниже о более ранних версиях — история.
> В проходе 5 воспроизведены и исправлены пять случаев применения устаревшего ответа в окне, потеря результата/причины
> синхронизации при сбое записи истории, наложение длинных реквизитов в печатной форме и остаточный EXE после удаления NSIS.
> Подробные результаты текущих
> запусков, артефакты и границы проверки находятся в `audit-evidence/20261021-pass5-audit/REPORT.md`.
<!-- /AUDIT-2026-10-21-PASS5 -->

Проверяется текущее рабочее дерево `Excel-Business-Installer_Windows`, ветка `feature/storeflow-expansion`, HEAD `5164b312b04da47feb11d66475235c291c87afb4`, на момент начала аудита исходники соответствовали HEAD; исходный status сохранён в git-baseline.txt. Дата проверки: 15 октября 2026 года, Europe/Kiev. Предыдущие отчёты не использовались как доказательство успешной проверки.

**Вывод: приложение содержит значительный работающий функционал, но к широкому коммерческому распространению пока не готово.** В штатном наборе 837 тестов и 81 UI-сценарий прошли, однако девять новых регрессий воспроизвели восемь семейств недостатков. Среди них — доверие файловым полномочиям из восстановленной БД, зависание regex, тихая потеря столбцов API, неполная проверка партийной целостности и гонка при смене базы.

Оценка готовности и подсчёты ниже относятся к проверенным сценариям и явно перечисленным ограничениям. Это не вероятность безотказности и не доказательство отсутствия других ошибок.

## Методика, окружение и доказательства

- Локальная ОС: Windows 11 Home x64, build 26300. Чистые Windows 10/11 VM не использовались.
- Изучены архитектура main/preload/worker/renderer и основные модули учёта, закупок, прайсов, аналитики, документов, таблиц, автоматизации, авторизации, интеграций и установки. Составлены контрактная карта и ссылки на обработчики 168 IPC-действий. Для безопасности проведены независимый статический проход и отдельная проверка архитектуры; кандидаты проверены родительским анализом и безопасными воспроизведениями.
- [Статическая карта UI](audit-evidence/20261015-technical/UI_MAP.md): **546 JSX-мест элементов управления, 228 кнопок**. Одно место может создавать множество кнопок/строк. Все восемь кнопок без собственного `onClick` находятся в формах с `onSubmit`; само отсутствие onClick не означает заглушку.
- [Карта IPC](audit-evidence/20261015-technical/IPC_MAP.md): **168 контрактных действий**, включая внутренние и служебные. Статические совпадения строк не считаются покрытием тестами.
- [Фактическая карта экранов](audit-evidence/20261015-technical/ui-map/runtime-ui.json): **18 основных экранов, 643 отображённых элемента, 0 pageerror**. Вложенные состояния, каждый вариант данных и каждый контрол отдельно не исчерпываются этим обходом. Подробные проверки действий выполнены в 81 существующем UI-сценарии; пробелы обозначены отдельно.
- Использовались только синтетические временные БД/таблицы/файлы. Исходные бизнес-файлы и рабочая БД пользователя не использовались для операций. Исходная бизнес-логика не исправлялась. Добавлены диагностические скрипты и намеренно неуспешные регрессии, чтобы обнаруженные ошибки не скрывались.
- Журналы находятся в [audit-evidence/20261015-technical](audit-evidence/20261015-technical). Автоматические результаты: [unit baseline](audit-evidence/20261015-technical/unit-results.json), [финальные unit](audit-evidence/20261015-technical/final-unit-results.json), [новые регрессии](audit-evidence/20261015-technical/adversarial-results.json), [UI](audit-evidence/20261015-technical/ui-packaged.log).

## Запуски и границы результата

| Команда/проверка | Фактический результат | Доказательство |
|---|---|---|
| `npm run typecheck` | Успешно, в том числе после добавления диагностик | typecheck.log, typecheck-final.log |
| `npm run lint` | Успешно, в том числе после добавления диагностик | lint.log, lint-final.log |
| `npm test` до новых регрессий | 837 passed, 0 failed | unit-results.json |
| `npm test` после новых регрессий | **837 passed, 9 failed, 846 total** | final-unit-results.json, unit-final.log |
| `npx --no-install vitest run test/audit-independent.test.ts ...` | 9 воспроизведённых отрицательных результатов; это сохранённые дефекты/недостающие гарантии | adversarial-results.json |
| `npm run build:win` с новым каталогом на C: | NSIS и Portable собраны, код 0; запуск был до добавления намеренно красных регрессий | build-win.log |
| `STOREFLOW_PACKAGED_EXE=<новый EXE>; npx --no-install playwright test --reporter=list,json` | 81 passed, 0 failed, 0 skipped | ui-packaged.log |
| `node scripts/audit-ui.mjs <новый EXE>` | 18 экранов, 643 элемента, 0 pageerror | ui-navigation.log, ui-map/ |
| `npm run test:load` | 50 000 товаров, 20 000 продаж, отчёт 50 000 строк — успешно | load.log, load-results.json |
| `npx --no-install tsx scripts/bench-xlsx.ts 1000000` | 1 000 000 строк, 45.39 с, RSS 87 → 147 МиБ | xlsx-million.log |
| `npm audit --json` | 0 известных advisory на момент запуска; не является доказательством отсутствия уязвимостей | npm-audit.json |
| Отдельная стандартная MSI-сборка | **Ошибка LGHT1105: ICE не может выполняться из-за системной политики** | build-msi.log |
| WiX `smoke.exe` для существующего MSI 0.2.0 | SMOK1105: validation could not run due to system policy; код 0 не принят как успешная валидация | msi-ice-old.log |
| Диагностическая MSI-сборка через `scripts/audit-msi.cjs` | Создан MSI 0.3.0 с явным `-sval`; **ICE не пройдена** | build-msi-diagnostic-r2.log |
| `scripts/verify-release.ps1 ...` | Остановлен защитой: уже существует пользовательская установка; её удаление не выполнялось | installer.log |
| `gh run view 38795542179 ...` | Реальный CI завершился failure на `npm test`; сборка и upload пропущены | ci-current.json, ci-failure-summary.log |

Повторные запуски одного теста не суммируются как новые уникальные успешные тесты. Локальные результаты не выдаются за результаты CI. Сборка исходного приложения до добавления тестов и последующая красная регрессионная база — разные контрольные точки; повторный `build:win` теперь остановится на обнаруженных регрессиях до их исправления.

## Полная функциональная матрица

Единица подсчёта — именованный пользовательский/эксплуатационный сценарий в следующей таблице, а не каждый JSX-элемент или каждая внутренняя функция TypeScript. Полный перечень 168 команд и всех контролов вынесен в связанные карты. «Да, локально» означает реальное исполнение локальной реализации, но не live-подключение к провайдеру. Статусы: ✅ проверено в указанном объёме; ◐ частично; ❌ отсутствует/не работает в указанном сценарии; ⚪ реализовано, но необходимая проверка не выполнена.

<!-- FUNCTION_MATRIX -->

| Функция | Реализована | Протестирована | Результат | Доказательства |
|---|---|---|---|---|
| **Справочники и склад** | | | | |
| F001: Товары: создание/редактирование/архив/поиск | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/ledger.ts; src/renderer/Forms.tsx; test/ledger.test.ts; final-unit-results.json |
| F002: Магазины/склады и поставщики | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/ledger.ts; src/renderer/Forms.tsx; test/ledger.test.ts; final-unit-results.json |
| F003: Остатки по товарам и точкам | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/ledger.ts; src/renderer/Stock.tsx; test/stock.test.ts; final-unit-results.json |
| F004: Поступления и закупочная себестоимость | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/ledger.ts; test/ledger.test.ts; final-unit-results.json |
| F005: Продажи и запрет отрицательного остатка | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/ledger.ts; test/ledger.test.ts; final-unit-results.json |
| F006: Возврат продажи с исходной себестоимостью | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/ledger.ts; src/core/lots.ts; test/lots.test.ts; final-unit-results.json |
| F007: Возврат поставщику | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/ledger.ts; test/ledger.test.ts; final-unit-results.json |
| F008: Списания | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/ledger.ts; test/stock.test.ts; final-unit-results.json |
| F009: Инвентаризация и корректирующие движения | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/ledger.ts; test/stock.test.ts; final-unit-results.json |
| F010: Перемещения между точками/транзит/приёмка | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/ledger.ts; test/stock.test.ts; final-unit-results.json |
| F011: Входящий транзит в доступности точки | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/ledger.ts; test/stock.test.ts; final-unit-results.json |
| F012: История движения и фильтры документов | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/modules/stock.ts; src/renderer/Stock.tsx; test/stock.test.ts; final-unit-results.json |
| F013: Резервирование и освобождение остатков | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/availability.ts; src/renderer/Stock.tsx; test/stock.test.ts; final-unit-results.json |
| F014: Атомарность многопозиционных проводок | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/ledger.ts; src/core/lots.ts; test/lots.test.ts; final-unit-results.json |
| F015: Идемпотентность проведения | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/ledger.ts; test/ledger.test.ts; final-unit-results.json |
| F016: Неизменяемость проведённых документов | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/ledger.ts; test/ledger.test.ts; final-unit-results.json |
| F017: Целые копейки/тысячные количества | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/numbers.ts; src/core/database.ts; test/ledger.test.ts; final-unit-results.json |
| F018: Средневзвешенная финансовая себестоимость | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/ledger.ts; src/core/lots.ts; test/lots.test.ts; final-unit-results.json |
| F019: Учёт партий и остатки партий | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/lots.ts; src/renderer/Lots.tsx; test/lots.test.ts; final-unit-results.json |
| F020: Серии: уникальность, транзит, возврат | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/lots.ts; test/lots.test.ts; final-unit-results.json |
| F021: Срок годности/запрет продажи просроченного | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/lots.ts; test/lots.test.ts; final-unit-results.json |
| F022: FEFO и FIFO физического отбора | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/lots.ts; test/lots.test.ts; final-unit-results.json |
| F023: Возврат в исходные партии | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/lots.ts; test/lots.test.ts; final-unit-results.json |
| F024: Предупреждения по срокам/история партий | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/lots.ts; src/renderer/Lots.tsx; test/lots.test.ts; final-unit-results.json |
| F025: Прослеживаемость серии в GUI | Частично | Да, в указанном объёме | ◐ Реализовано частично. Движения есть; нет общей карточки серии и сквозного поиска | src/renderer/Lots.tsx; src/core/lots.ts; ui-packaged.log; test/ui |
| F026: Поиск по номеру партии/серии | Нет | Нет, анализ кода | ❌ Отсутствует или не работает. Есть store/product, нет фильтра по строке кода/серии | src/shared/lots.ts; src/core/lots.ts; src/renderer/Lots.tsx; Анализ реализации/реестра |
| F027: Большие списки партий/движений | Частично | Да, в указанном объёме | ◐ Реализовано частично. Лимиты списка 1000 и истории 200 без полной GUI-пагинации | src/core/lots.ts; src/renderer/Lots.tsx; test/lots.test.ts; final-unit-results.json |
| **Закупки и прайсы** | | | | |
| F028: Предложения поставщиков и подбор | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/purchasing.ts; src/renderer/Purchasing.tsx; test/purchasing.test.ts; final-unit-results.json |
| F029: Заказ поставщику: жизненный цикл | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/purchasing.ts; test/purchasing.test.ts; final-unit-results.json |
| F030: Частичная приёмка заказа | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/purchasing.ts; test/purchasing.test.ts; final-unit-results.json |
| F031: Сверка накладной и заказа | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/purchasing.ts; test/purchasing.test.ts; final-unit-results.json |
| F032: Расчёт пополнения/минимум/бюджет | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/reorder.ts; test/reorder.test.ts; final-unit-results.json |
| F033: Прайс: предпросмотр/сопоставление/импорт | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/pricelist.ts; src/renderer/Pricelists.tsx; test/pricelist.test.ts; final-unit-results.json |
| F034: Прайс: история и откат | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/pricelist.ts; test/pricelist.test.ts; final-unit-results.json |
| F035: Валюта и правила наценки/округления | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/markup.ts; test/markup.test.ts; final-unit-results.json |
| **Аналитика и документы** | | | | |
| F036: KPI и сравнение периодов | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/analysis.ts; src/renderer/Analytics.tsx; test/analysis.test.ts; final-unit-results.json |
| F037: ABC/XYZ | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/analysis.ts; test/analysis.test.ts; final-unit-results.json |
| F038: Оборачиваемость | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/analysis.ts; test/analysis.test.ts; final-unit-results.json |
| F039: Неликвиды и низкая маржа | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/analysis.ts; test/analysis.test.ts; final-unit-results.json |
| F040: Финансовая сводка | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/analysis.ts; test/analysis.test.ts; final-unit-results.json |
| F041: Тепловые карты | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/analysis.ts; test/analysis.test.ts; final-unit-results.json |
| F042: Математика графиков/границы выборки | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/renderer/chartmath.ts; test/chartmath.test.ts; final-unit-results.json |
| F043: Конструктор отчёта: поля/фильтры/группировки | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/reportbuilder.ts; test/reportbuilder.test.ts; final-unit-results.json |
| F044: Сохранённые представления отчёта | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/reportbuilder.ts; test/reportbuilder.test.ts; final-unit-results.json |
| F045: Отчёты XLSX/CSV из бизнес-модели | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/excel.ts; src/core/reportbuilder.ts; test/reportbuilder.test.ts; final-unit-results.json |
| F046: Документы: immutable snapshot/журнал | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/modules/documents.ts; test/documents.test.ts; final-unit-results.json |
| F047: Генерация PDF и предпросмотр | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/main.ts; src/renderer/Documents.tsx; ui-packaged.log; test/ui |
| F048: Шаблоны документов/реквизиты/логотип | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/modules/documents.ts; test/documents.test.ts; final-unit-results.json |
| F049: Штрихкоды и QR на этикетках | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/documents/barcode.ts; test/barcode.test.ts; final-unit-results.json |
| F050: Печать/сохранение PDF через GUI | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Проверено создание файлов; физический принтер не использовался | src/renderer/Documents.tsx; src/main.ts; ui-packaged.log; test/ui |
| **Excel и табличные файлы** | | | | |
| F051: Чтение XLS (BIFF, включая Windows-1251) | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/table/legacy.ts; test/excel-commercial.test.ts; final-unit-results.json |
| F052: Чтение XLSB | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/table/legacy.ts; test/excel-commercial.test.ts; final-unit-results.json |
| F053: Чтение XLSX | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/table/xlsx-stream.ts; test/excel-commercial.test.ts; final-unit-results.json |
| F054: Чтение значений XLSM | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/table/formats.ts; test/table-formats.test.ts; final-unit-results.json |
| F055: Чтение ODS | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/table/ods.ts; test/table-formats.test.ts; final-unit-results.json |
| F056: CSV/TSV/TXT: разделители/кавычки | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/table/csv.ts; test/table-csv.test.ts; final-unit-results.json |
| F057: Кодировки UTF-8/UTF-16/1251 и выбор | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/table/encoding.ts; test/table-csv.test.ts; final-unit-results.json |
| F058: JSON: таблицы и объекты | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/table/json.ts; test/table-formats.test.ts; final-unit-results.json |
| F059: XML: ограниченный табличный формат | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/table/xml.ts; test/table-formats.test.ts; final-unit-results.json |
| F060: HTML: таблицы без исполнения script | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/table/html.ts; test/table-formats.test.ts; final-unit-results.json |
| F061: SQL: табличный import без исполнения SQL | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/table/sql.ts; test/table-formats.test.ts; final-unit-results.json |
| F062: Экспорт XLSX/CSV/TSV/TXT/JSON/XML/HTML/SQL | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/table/formats.ts; test/table-formats.test.ts; final-unit-results.json |
| F063: Потоковый XLSX/shared strings через диск | Да | Да, в указанном объёме | ✅ Реализовано и проверено. 1 млн строк, peak RSS 147 МиБ; не полная книга в RAM | src/core/table/xlsx-stream.ts; xlsx-million.log; test/excel-commercial.test.ts |
| F064: Прогресс и отмена чтения/переноса | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/table/xlsx-stream.ts; src/core/modules/transfer.ts; test/excel-commercial.test.ts; final-unit-results.json |
| F065: Очень большие книги в обычном редакторе | Частично | Да, в указанном объёме | ◐ Реализовано частично. Редактор ограничен 50 000 строк; streaming доступен переносу | src/core/table/sheet.ts; src/renderer/Workbook.tsx; test/table-engine.test.ts; final-unit-results.json |
| F066: Пустые/повреждённые/обрезанные файлы | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/table/formats.ts; src/core/table/xlsx-stream.ts; test/excel-commercial.test.ts; final-unit-results.json |
| F067: Лимиты ZIP/XML/DTD/размеров | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/table/xlsx-stream.ts; src/core/table/xml.ts; test/excel-commercial.test.ts; final-unit-results.json |
| F068: Разреженные строки/пустые ячейки/rich text | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/table/xlsx-stream.ts; test/excel-commercial.test.ts; final-unit-results.json |
| F069: Чтение Excel-формул | Частично | Да, в указанном объёме | ◐ Реализовано частично. Только cached values; uncached отклоняются | src/core/table/xlsx-stream.ts; src/core/table/legacy.ts; test/excel-commercial.test.ts; final-unit-results.json |
| F070: Пересчёт формул Excel | Нет | Нет, анализ кода | ❌ Отсутствует или не работает. Движка пересчёта нет | src/core/table/formats.ts; src/core/table/xlsx-stream.ts; Анализ реализации/реестра |
| F071: Сохранение формул/макросов/оформления Excel | Нет | Нет, анализ кода | ❌ Отсутствует или не работает. Табличная модель значений, не редактирование полной книги | src/shared/contracts.ts; src/core/table/formats.ts; Анализ реализации/реестра |
| F072: Сохранение типов ячеек при roundtrip | Частично | Да, в указанном объёме | ◐ Реализовано частично. AUDIT-XLSX-01: числа/boolean становятся строками | src/shared/contracts.ts; src/core/table/formats.ts; test/audit-independent.test.ts; final-unit-results.json |
| F073: Даты Excel 1900/1904 | Частично | Да, в указанном объёме | ◐ Реализовано частично. Современные/1904 проходят; serial1 неверен, AUDIT-XLSX-02 | src/core/table/xlsx-stream.ts; test/excel-commercial.test.ts; final-unit-results.json; test/audit-independent.test.ts; final-unit-results.json |
| F074: Неверные числа/даты и обязательные столбцы импорта | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/excel.ts; test/excel.test.ts; final-unit-results.json |
| F075: Импорт товаров/прайсов с предпросмотром | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/excel.ts; src/renderer/Excel.tsx; test/excel.test.ts; final-unit-results.json; ui-packaged.log; test/ui |
| F076: Редактор: ячейки/строки/столбцы/Undo | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/renderer/Workbook.tsx; src/core/modules/table.ts; test/table-engine.test.ts; final-unit-results.json; ui-packaged.log; test/ui |
| F077: Очистка: текст/числа/даты/пустые/дубли | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/table/clean.ts; test/table-clean.test.ts; final-unit-results.json |
| F078: Выражения и вычисляемые столбцы | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/table/expr.ts; test/table-expr.test.ts; final-unit-results.json |
| F079: Правила фильтров и групп условий | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/table/rules.ts; test/table-rules.test.ts; final-unit-results.json |
| F080: Безопасность произвольных regex | Частично | Да, в указанном объёме | ◐ Реализовано частично. AUDIT-REGEX-01: принятый шаблон превышает watchdog | src/core/table/safe-regex.ts; src/core/table/expr.ts; test/audit-independent.test.ts; final-unit-results.json |
| F081: Сопоставление заголовков/нормализация | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/table/matching.ts; test/table-matching.test.ts; final-unit-results.json |
| F082: Разделение и объединение столбцов | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/modules/table.ts; src/core/table/clean.ts; test/table-clean.test.ts; final-unit-results.json |
| F083: Конструктор переноса: план/preview/run | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/modules/transfer.ts; src/renderer/Transfer.tsx; test/transfer-module.test.ts; final-unit-results.json; ui-packaged.log; test/ui |
| F084: Режимы append/update/merge и конфликты | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/table/transfer.ts; test/table-transfer.test.ts; final-unit-results.json |
| F085: Атомарная запись результата/backup/отмена | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/table/transfer.ts; src/core/modules/transfer.ts; test/transfer-module.test.ts; final-unit-results.json |
| F086: Потоковость всех алгоритмов переноса | Частично | Да, в указанном объёме | ◐ Реализовано частично. Чтение потоковое; сортировки/merge/dedup хранят состояние | src/core/table/transfer.ts; test/table-transfer.test.ts; final-unit-results.json |
| F087: Откат переноса после restore | Частично | Да, в указанном объёме | ◐ Реализовано частично. Локальный штатный откат есть; восстановленный manifest не доверенный, AUDIT-RESTORE-01 | src/core/modules/transfer.ts; test/audit-independent.test.ts; final-unit-results.json |
| **Подключения и AI** | | | | |
| F088: Google Sheets API: чтение/запись матриц | Частично | Да, в указанном объёме | ◐ Реализовано частично. API реален, локальный транспорт; AUDIT-DATA-01 обрезает широкую строку | src/core/connections/providers.ts; test/connections.test.ts; final-unit-results.json; test/audit-independent.test.ts; final-unit-results.json |
| F089: OAuth: PKCE/state/loopback/refresh/revoke | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Локальные протокольные сценарии; не реальный consent | src/core/connections/oauth.ts; test/connections.test.ts; final-unit-results.json |
| F090: Google: живой consent/read/write/refresh | Да | Нет | ⚪ Реализовано, но не удалось протестировать. Тестовый Google аккаунт/ресурс не авторизован | src/core/connections/providers.ts; src/core/connections/oauth.ts; Проверка не выполнена |
| F091: OneDrive: Graph browse/download/upload | Частично | Да, в указанном объёме | ◐ Реализовано частично. Локальные HTTP fixtures; первая страница, буфер до 200 МБ | src/core/connections/providers.ts; test/connections.test.ts; final-unit-results.json |
| F092: Graph pagination/delta/resumable upload | Нет | Нет, анализ кода | ❌ Отсутствует или не работает. Нет обхода @odata.nextLink/upload sessions/delta | src/core/connections/providers.ts; Анализ реализации/реестра |
| F093: OneDrive: живой tenant/account/consent | Да | Нет | ⚪ Реализовано, но не удалось протестировать. Тестовый Microsoft аккаунт/ресурс не авторизован | src/core/connections/providers.ts; src/core/connections/oauth.ts; Проверка не выполнена |
| F094: Общий REST: JSON matrix/objects и upload | Частично | Да, в указанном объёме | ◐ Реализовано частично. Локальный HTTP работает; матрица теряет хвостовые колонки | src/core/connections/providers.ts; test/connections.test.ts; final-unit-results.json; test/audit-independent.test.ts; final-unit-results.json; ui-packaged.log; test/ui |
| F095: Реестр подключаемых адаптеров | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/connections/providers.ts; test/connections.test.ts; final-unit-results.json |
| F096: Готовые именованные CRM-провайдеры | Нет | Нет, анализ кода | ❌ Отсутствует или не работает. Поставляются Google/OneDrive/REST, не адаптер конкретной CRM | src/core/connections/providers.ts; Анализ реализации/реестра |
| F097: Готовые именованные POS-провайдеры | Нет | Нет, анализ кода | ❌ Отсутствует или не работает. Общий REST не равен бизнес-интеграции POS | src/core/connections/providers.ts; Анализ реализации/реестра |
| F098: Настройки подключений/локальный обмен GUI | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/renderer/Connections.tsx; ui-packaged.log; test/ui |
| F099: Сетевые тайм-ауты/429/retry/ограничение redirect | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/connections/http.ts; test/connections.test.ts; final-unit-results.json |
| F100: Системное шифрование OAuth/API секретов | Да | Да, в указанном объёме | ✅ Реализовано и проверено. safeStorage/DPAPI на текущей ОС; raw tokens не возвращаются renderer | src/main.ts; src/core/integrations/store.ts; test/connections.test.ts; final-unit-results.json; ui-packaged.log; test/ui |
| F101: Исходящий webhook POST | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Локальный сервер, заголовок секрета, ошибки/лимиты | src/core/integrations/http.ts; test/integrations.test.ts; final-unit-results.json |
| F102: Входящий публичный REST/webhook server | Нет | Нет, анализ кода | ❌ Отсутствует или не работает. Нет входящего business API/listener | src/core/integrations; src/core/connections; Анализ реализации/реестра |
| F103: Telegram: sendMessage/уведомления | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Локальный HTTP/ошибки, 10 с, 20 сообщений/мин | src/core/integrations/http.ts; test/integrations.test.ts; final-unit-results.json |
| F104: Telegram: входящие команды/update handlers | Нет | Нет, анализ кода | ❌ Отсутствует или не работает. Нет polling/getUpdates/Telegram webhook/команд | src/core/integrations; Анализ реализации/реестра |
| F105: Telegram: фактическая доставка в чат | Да | Нет | ⚪ Реализовано, но не удалось протестировать. Нет отдельного разрешённого тестового чата/token для live-приёмки | src/core/integrations/http.ts; Проверка не выполнена |
| F106: AI: OpenAI-compatible HTTP и ошибки | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Локальный сервер; timeout30s/max_tokens300 | src/core/integrations/providers.ts; test/integrations-model.test.ts; final-unit-results.json |
| F107: AI: строгий разбор Intent и разрешённые действия | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/modules/assistant.ts; src/core/assistant; test/assistant-parser.test.ts; final-unit-results.json |
| F108: Локальный помощник без внешней модели | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/modules/assistant.ts; test/assistant.test.ts; final-unit-results.json |
| F109: Внешняя платная AI-модель | Да | Нет | ⚪ Реализовано, но не удалось протестировать. Разрешение на платные запросы не запрашивалось/не получено; запросов не было | src/core/integrations/providers.ts; Проверка не выполнена |
| F110: Exactly-once внешних уведомлений | Частично | Да, в указанном объёме | ◐ Реализовано частично. Локальная очередь защищена; неопределённый сетевой исход может дать повтор внешней доставки | src/core/workflow/engine.ts; src/core/integrations/http.ts; test/workflow.test.ts; final-unit-results.json |
| **Автоматизация** | | | | |
| F111: Workflow: редактор/шаги/manual run | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/workflow/engine.ts; src/renderer/Automation.tsx; test/workflow.test.ts; final-unit-results.json; ui-packaged.log; test/ui |
| F112: Расписания interval/daily/weekly | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/workflow/schedule.ts; test/workflow-schedule.test.ts; final-unit-results.json |
| F113: Триггеры файлов/событий и журнал | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/workflow/engine.ts; test/workflow.test.ts; final-unit-results.json |
| F114: Отчёт/backup/import/sync шаги | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/workflow/steps.ts; test/workflow.test.ts; final-unit-results.json |
| F115: Повтор шага/backoff/отмена/очередь | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/workflow/engine.ts; test/workflow.test.ts; final-unit-results.json |
| F116: Single-instance и защита параллельного запуска | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/main.ts; src/core/background.ts; test/background.test.ts; final-unit-results.json; ui-packaged.log; test/ui |
| F117: Безопасная смена БД при workflow | Частично | Да, в указанном объёме | ◐ Реализовано частично. AUDIT-RACE-01: callback старого engine использует новую DB | src/core/service.ts; src/core/workflow/engine.ts; test/audit-independent.test.ts; final-unit-results.json |
| F118: Безопасность автоматически восстановленных заданий | Частично | Да, в указанном объёме | ◐ Реализовано частично. AUDIT-RESTORE-02: сохранённые enabled workflow/папки запускаются без rebinding | src/core/service.ts; src/core/workflow/engine.ts; test/audit-independent.test.ts; final-unit-results.json |
| F119: Работа при закрытом окне/живом процессе | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/main.ts; ui-packaged.log; test/ui; installed-background.json |
| F120: Регистрация/удаление Task Scheduler из GUI | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Реальная задача зарегистрирована/прочитана/удалена; installed EXE с временной DB | src/core/background.ts; src/main.ts; installed-background.json; installed-task.xml |
| F121: Старт после перезагрузки и входа Windows | Да | Нет | ⚪ Реализовано, но не удалось протестировать. LogonTrigger создан, реальная перезагрузка/вход не выполнялись | src/core/background.ts; Проверка не выполнена |
| F122: Работа после полного штатного завершения процесса | Нет | Нет, анализ кода | ❌ Отсутствует или не работает. Scheduler — LogonTrigger, постоянно работающего Service/таймерного запуска нет | src/main.ts; src/core/background.ts; Анализ реализации/реестра |
| F123: Работа после выхода пользователя Windows | Нет | Нет, анализ кода | ❌ Отсутствует или не работает. InteractiveToken требует интерактивной сессии | src/core/background.ts; Анализ реализации/реестра |
| F124: Работа до первого входа Windows | Нет | Нет, анализ кода | ❌ Отсутствует или не работает. Windows Service/неинтерактивная учётная запись не реализованы | src/core/background.ts; Анализ реализации/реестра |
| **Доступ, база и настройки** | | | | |
| F125: PIN/scrypt, роли и capability checks | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/auth/users.ts; src/shared/permissions.ts; test/users.test.ts; final-unit-results.json; test/permissions.test.ts; final-unit-results.json |
| F126: Блокировка/idle/rate limit входа/recovery | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/auth/users.ts; src/renderer/Auth.tsx; test/users.test.ts; final-unit-results.json; ui-packaged.log; test/ui |
| F127: Ограниченный preload IPC/запрет renderer SQL/FS | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/preload.ts; src/main.ts; test/permissions.test.ts; final-unit-results.json; ui-packaged.log; test/ui |
| F128: Параметризованные SQL/транзакции/foreign keys | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/database.ts; src/core/ledger.ts; test/ledger.test.ts; final-unit-results.json |
| F129: Миграции и перенос старой БД | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Локальная synthetic v1 fixture; отсутствует в Git/CI | src/core/migrations.ts; src/core/database.ts; test/migrations.test.ts; final-unit-results.json |
| F130: Live snapshot/backup и восстановление валидной БД | Да | Да, в указанном объёме | ✅ Реализовано и проверено. На временных БД; файловые capabilities учитываются отдельно | src/core/database.ts; src/core/service.ts; test/migrations.test.ts; final-unit-results.json |
| F131: Полная диагностика целостности партий | Частично | Да, в указанном объёме | ◐ Реализовано частично. AUDIT-DB-01: несовпадение lot_balances не обнаружено | src/core/database.ts; test/audit-independent.test.ts; final-unit-results.json |
| F132: Раздельные demo/working database | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/service.ts; test/extended.test.ts; final-unit-results.json |
| F133: Журнал операций/диагностический экспорт | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/core/modules/system.ts; src/renderer/SystemPanel.tsx; test/audit.test.ts; final-unit-results.json; ui-packaged.log; test/ui |
| F134: Настройки/тема/локализация RU/UK/EN интерфейса | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/renderer/i18n.ts; src/renderer/App.tsx; test/locales.test.ts; final-unit-results.json; ui-packaged.log; test/ui |
| F135: Показ ошибок всех UI-запросов | Частично | Нет, анализ кода | ◐ Реализовано частично. Некоторые catch пусты; ошибка чтения может выглядеть пустым списком | src/renderer/useQuery.ts; src/renderer/Automation.tsx; Анализ catch/обход экранов |
| **Поставка и CI** | | | | |
| F136: NSIS x64: сборка текущего кода | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | electron-builder.cjs; build/installer.nsh; build-win.log; package.json (evidence) |
| F137: Portable x64: сборка и запуск | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | electron-builder.cjs; build-win.log; launch-minimal-path.json |
| F138: Целостность пакета/ASAR/размеры/SHA256 | Да | Да, в указанном объёме | ✅ Реализовано и проверено. 120 compiled файлов, 19 bundled docs и README совпадают | scripts/verify-package.mjs; package.json (evidence); artifacts-final.json |
| F139: Запуск нового unpacked EXE | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | src/main.ts; launch-minimal-path.json; ui-packaged.log |
| F140: Запуск существующей установленной версии | Да | Да, в указанном объёме | ✅ Реализовано и проверено. С --verify и отдельной временной DB | src/main.ts; launch-minimal-path.json; installed-background.json |
| F141: Запуск без внешних Node/Python в PATH | Да | Да, в указанном объёме | ✅ Реализовано и проверено. 3 реальных EXE запущены; не чистая ОС без devtools | src/main.ts; launch-minimal-path.json |
| F142: NSIS: повторная установка/обновление/удаление | Да | Нет | ⚪ Реализовано, но не удалось протестировать. Сохранена обнаруженная пользовательская установка; guard остановил приёмку | scripts/verify-release.ps1; build/installer.nsh; Проверка не выполнена |
| F143: NSIS: desktop checkbox on/off и Start Menu | Да | Нет | ⚪ Реализовано, но не удалось протестировать. Отдельный checkbox и логика в коде есть; оба выбора в текущем аудите не установлены | build/installer.nsh; electron-builder.cjs; Проверка не выполнена |
| F144: NSIS: три языка мастера | Да | Нет | ⚪ Реализовано, но не удалось протестировать. RU/UK/EN ресурсы есть; три интерактивных варианта не пройдены | electron-builder.cjs; build/installer.nsh; Проверка не выполнена |
| F145: MSI: сборка и валидация | Частично | Да, в указанном объёме | ◐ Реализовано частично. Стандартная сборка LGHT1105; diagnostic -sval создан, не ICE validated | electron-builder.cjs; scripts/audit-msi.cjs; build-msi.log; build-msi-diagnostic-r2.log; msi-tables.json |
| F146: MSI: установка/обновление/удаление | Да | Нет | ⚪ Реализовано, но не удалось протестировать. Диагностический пакет не устанавливался поверх пользовательской NSIS-установки | scripts/verify-release.ps1; Проверка не выполнена |
| F147: MSI: отдельный desktop checkbox/три языка | Нет | Нет, анализ кода | ❌ Отсутствует или не работает. Сгенерированный MSI — ProductLanguage1033, общий ProductFeature; NSIS custom page к MSI не применяется | audit-evidence/20261015-technical/msi-tables.json; Анализ реализации/реестра |
| F148: Конфигурация настоящей подписи с fail-closed | Да | Да, в указанном объёме | ✅ Реализовано и проверено. Положительные локальные сценарии пройдены | scripts/signing.cjs; test/signing.test.ts; final-unit-results.json |
| F149: Действительная Authenticode-подпись EXE/MSI | Нет | Нет, анализ кода | ❌ Отсутствует или не работает. artifacts-final.json: NotSigned; signer/timestamp отсутствуют | scripts/signing.cjs; Анализ реализации/реестра |
| F150: Чистая Windows 10 x64 | Да | Нет | ⚪ Реализовано, но не удалось протестировать. Нет проверенной VM/сессии Windows10; vm-tools.json | electron-builder.cjs; Проверка не выполнена |
| F151: Чистая Windows 11 x64 без devtools | Да | Нет | ⚪ Реализовано, но не удалось протестировать. Использована текущая Windows11 с devtools, не чистая VM | electron-builder.cjs; Проверка не выполнена |
| F152: GitHub Actions: green build/release pipeline | Частично | Да, в указанном объёме | ◐ Реализовано частично. Реальный run38795542179: failure/23 tests; build/upload skipped | .github/workflows/build-windows.yml; ci-current.json; ci-failure-summary.log |
| F153: UI/MSI/ICE/install/signing jobs в CI | Нет | Нет, анализ кода | ❌ Отсутствует или не работает. Workflow содержит type/lint/unit/audit/NSIS/Portable | .github/workflows/build-windows.yml; Анализ реализации/реестра |
| F154: Артефакты и диагностика CI | Частично | Да, в указанном объёме | ◐ Реализовано частично. Upload EXE/blockmap предусмотрен, фактически skipped; нет always() logs/latest.yml | .github/workflows/build-windows.yml; ci-current.json |
| F155: Проверка advisories зависимостей | Да | Да, в указанном объёме | ✅ Реализовано и проверено. На момент проверки0 известных advisories; не доказательство отсутствия уязвимостей | package-lock.json; npm-audit.json |

<!-- /FUNCTION_MATRIX -->

## A. Критические ошибки и блокирующие риски

Подтверждённых ошибок класса P0/critical с непосредственно достижимым тяжёлым компрометированием не установлено. Это не означает отсутствия таких ошибок. Следующие P1-проблемы блокируют рекомендацию широкого распространения.

### AUDIT-RESTORE-01/02: восстановленные данные становятся файловыми полномочиями

`Service.restore()` проверяет схему/числа/базовые бухгалтерские связи, но сохраняет `transfer_runs.outputs/backup`, `workflow_folders.path`, включённые workflows и очередь. Эти пути после восстановления используются как локально разрешённые.

- В `src/core/modules/transfer.ts:264` JSON приводится к TypeScript-типу без проверки происхождения. При отсутствующем выходном файле проверка хеша пропускается (`:270`), затем произвольный `backup.copy` копируется в `backup.original` (`:291`). Тест восстановил синтетическую БД и скопировал тестовый маркер в никогда не выбранный в целевой установке файл.
- `src/core/workflow/engine.ts:654` запускает восстановленное расписание; `folderPath` проверяет существование пути, но не локальное подтверждение (`:302`). Шаг backup в `src/core/workflow/steps.ts:146` записывает БД в этот путь. Второй тест подтвердил автоматическое создание резервной копии в никогда не выбранной целевой папке.
- Предпосылки: владелец должен восстановить подготовленную злоумышленником БД; для rollback дополнительно требуется действие отката. В UI есть общие подтверждения восстановления и отката. Существующие выходные файлы проверяются по записанному хешу. Эти ограничения снижают вероятность, но не привязывают восстановленные пути к местному согласию.
- Подтверждено только копирование синтетического маркера и запись синтетической БД в собственных временных папках. Доступ к реальным секретам, сетевым шарам, автозапуску Windows или выполнение внедрённого кода не проверялись. Возможность произвольных чтения/записи в пределах прав процесса установлена по потоку данных; удаление подтверждено кодом, не выполнялось на чужих файлах.
- Security: CWE-73/CWE-20, medium при высокой потенциальной тяжести и условии импорта чужой копии; приоритет исправления **P1**.
- Доказательства: `test/audit-independent.test.ts` AUDIT-RESTORE-01/02, adversarial-results.json; `src/core/service.ts:399`, `src/core/database.ts:218`, `src/core/modules/transfer.ts:256`, `src/core/workflow/engine.ts`, `src/core/workflow/steps.ts`.

### AUDIT-REGEX-01: один шаблон блокирует общий worker

`compileSafeRegex()` запрещает обратные ссылки и вложенные квантификаторы, но пропускает неоднозначное повторение `(a|aa)+$`. На 40 символах `a` и завершающем несовпадении операция не завершилась за 1500 мс. Аудит остановил **отдельный дочерний процесс**; основной worker и пользовательские данные не подвергались такому зависанию.

В приложении regex исполняется синхронно в единственном worker, обслуживающем БД/автоматизацию. Отмена тоже поступает через его event loop. `REGEXMATCH([subject],[pattern])` допускает оба аргумента из импортированных столбцов, а regex replacement не применяет ограничение safeTest на длину строки. Код не доказывает RCE; подтверждён риск отказа в обслуживании. CWE-1333, medium; **P1**. Файлы: `src/core/table/safe-regex.ts:52`, `expr.ts:230`, `clean.ts:540`, `rules.ts:197`, `src/core/worker.ts:16`.

### AUDIT-DATA-01: молчаливая потеря столбцов облачной/REST-таблицы

`src/core/connections/providers.ts:65–95` берёт ширину первой строки и сокращает последующие через `Array.from({length: headers.length})`. Для `[["SKU"],["007","Tea"]]` возвращается только `["007"]`, без ошибки и предупреждения. Воспроизведено отдельно для Google Sheets values и матричного REST. Объектный REST объединяет ключи и не является этой веткой. Это потеря **данных результата обмена**; исходная внешняя таблица тестом не менялась. **P1**: дополнять заголовки или отклонять несогласованную ширину до записи.

### AUDIT-RACE-01: отложенный workflow обращается к другой БД

`WorkflowEngine.dispose()` выставляет флаг, но `env.exec` передаёт замыкания, читающие изменяемый `svc.db`. При смене Service на demo уже поставленный backup callback выполняется после `dispose()` и пишет копию новой БД в папку старого workflow. Проверка disposed после await runStep происходит слишком поздно. Детерминированный тест задержал callback в собственной очереди, переключил синтетический Service на demo, затем выпустил callback — файл появился. Это надёжность/жизненный цикл данных; независимая атакующая граница для отдельной security-уязвимости не установлена. **P1**. Файлы: `src/core/workflow/engine.ts:120,889`, `src/core/workflow/steps.ts:156`, `src/core/service.ts:65,367`.

### AUDIT-DB-01: «целостность OK» при неверных партийных остатках

После обычного синтетического поступления тест изменил только `lot_balances.qty`. `Database.diagnose(..., true)` вернула пустой список ошибок, несмотря на расхождение с aggregate balances и lot_movements. Числовые типы проверяются, но бухгалтерские связи новой партийной подсистемы не сверяются. Нормальные проводки в штатных тестах атомарны; самопроизвольное повреждение штатной операцией не доказано. Подтверждена неполная диагностика и принятие такой копии. **P1**. Файл: `src/core/database.ts:250–293`; таблицы — `src/core/lots.ts:10`.

## B. Неработающие функции

- Сохранение типов Excel при общем чтении/редактировании/записи: `ExcelSheet.rows` хранит строки, поэтому исходное число становится XLSX-ячейкой типа `s`, boolean также не сохраняет исходный тип. Специализированные числовые отчёты из бизнес-модели используют числовые значения и не объявляются сломанными этим тестом. AUDIT-XLSX-01, `src/shared/contracts.ts` ExcelSheet, `src/core/table/formats.ts`, `xlsx-stream.ts`.
- Ранние даты Excel 1900: serial 1 читается как 1899-12-31 вместо 1900-01-01. Для современных дат и системы 1904 существующие положительные тесты прошли. AUDIT-XLSX-02, `src/core/table/xlsx-stream.ts:351–366`.
- Общая regex-защита, целостность партий, восстановление файловых полномочий и изоляция старого workflow имеют ограничения из раздела A.
- **Не обнаружено подтверждённых кнопок-заглушек без механизма выполнения.** Это ограниченный вывод по статической карте и выполненным UI-сценариям, не доказательство работоспособности каждой комбинации 546 мест контролов. Формы submit и native summary не требуют собственного onClick.
- Обработчики отмены нативного выбора файла нередко возвращают `null`: это штатная отмена, а не фиктивный успех операции. `localHost` без PDF/сети — тестовая/безоконная реализация; production worker получает реальный Host из main.

## C. Незавершённые функции

- Excel — табличная модель значений, не полнофункциональный Excel: cached formulas без пересчёта, без сохранения формул/макросов/оформления и полной типизации. XLS/XLSB читаются в память с пределом 30 МБ/50 000 строк/100 столбцов. Редактор XLSX также ограничен 50 000 строками. Потоковый XLSX реально работает в конструкторе переноса; sort/merge/dedup некоторых режимов могут хранить состояние в памяти.
- Партии/серии/сроки реализованы, но GUI не имеет поиска по коду партии/серии, общей карточки прослеживаемости серии или полноценной пагинации списка партий: предел 1000 видимых записей; история — 200. API фильтрует по store/product, не по строке партии/серии. FEFO/FIFO физические, финансовая оценка средневзвешенная.
- Google Sheets/OneDrive имеют API/OAuth-реализации и локальные протокольные тесты, но не live-приёмку. Graph просмотр ограничен первой выдачей; `@odata.nextLink` не обходится. OneDrive обмен буферизует файл до 200 МБ; нет upload sessions/delta/site drives.
- CRM/POS — общий REST и реестр адаптеров, а не готовые подключения к конкретным коммерческим CRM/POS. Поставляемый реестр регистрирует googleSheets, oneDrive и rest; тестовый CRM-адаптер не является установленным провайдером продукта.
- Telegram — исходящий sendMessage/уведомления. Входящих update-handlers, команд бота, polling/webhook Telegram нет. Внешний AI — ограниченный преобразователь запроса в проверяемый Intent; это не произвольный агент с исполнением команд модели.
- Фон — current-user Task Scheduler/процесс Electron, не Windows Service. Обработка после выхода пользователя или до первого входа не реализована.
- UI-чтение в `useQuery`/`useLive` местами подавляет ошибки, оставляя пустой список вместо ясной диагностики (`src/renderer/useQuery.ts`, `Automation.tsx:39`). Это не доказательство успешного пустого результата.

## D. Отсутствующие возможности

Подтверждённо отсутствуют: пересчёт Excel-формул; сохранение исходных формул/стилей/макросов и полной типовой модели общего редактора; готовые именованные CRM/POS-коннекторы; входящие команды Telegram; публичный входящий REST/webhook-сервер; Windows Service и выполнение до входа/после выхода пользователя; реальная цифровая подпись текущих EXE/MSI; MSI/UI/установочная приёмка в существующем CI. Некоторые из этих возможностей не были обещаны текущим GUI — они отделены от сломанного существующего поведения и не выдаются за найденные кнопки-заглушки.

## E. Установщики, подпись, Windows

- Новые NSIS/Portable собраны на C: из текущего исполняемого кода. Архивы/EXE ненулевые. Authenticode у проверенных EXE, Portable и имеющегося MSI 0.2.0 — **NotSigned**; signer и timestamp отсутствуют. Цепочка сертификатов отсутствует, поэтому её корректность подтвердить нельзя. `CompanyName=StoreFlow` в ресурсе EXE не является цифровой подписью.
- Для подписания нужен доверенный Code Signing сертификат издателя и доступ к приватному ключу (Windows store/HSM или разрешённый процесс PFX/подписывающий сервис), защищённое предоставление секрета сборке, `STOREFLOW_SIGN=required`, timestamping, затем проверка `Get-AuthenticodeSignature`/цепочки/издателя/timestamp и повторная приёмка подписанных файлов. Фиктивные сертификаты не создавались.
- Даже валидная подпись не гарантирует отсутствие SmartScreen-предупреждений: [Microsoft о репутации SmartScreen](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation). Smart App Control — отдельная защита исполнения: [Microsoft SAC](https://learn.microsoft.com/windows/apps/develop/smart-app-control/overview). Защитные политики ОС не отключались. Состояние реестра VerifiedAndReputablePolicyState=1 записано как наблюдение; оно не заменяет испытания скачанного файла с Mark-of-the-Web на чистой ОС.
- Обычная MSI-сборка **не прошла** ICE на этой ОС: LGHT1105. Отдельный smoke-validator выдал ту же причину даже при exit 0. Диагностический пакет с `-sval` не является валидированным коммерческим MSI.
- Мастер содержит RU/UK/EN-строки и языковые ресурсы, но интерактивный selector не включён в стандартной конфигурации. Три языковых варианта не объявляются фактически пройденными на основании исходников.
- На момент текущей приёмки обнаружена пользовательская NSIS-установка 0.3.0 в `D:\Program Files (x86)\StoreFlow Business Manager`; точные install/update/uninstall-проверки остановлены до отдельного разрешения. Их результаты из прошлого запуска не перенесены в этот аудит.
- Electron включает собственные Chromium/Node runtime: [официальное описание Electron](https://www.electronjs.org/docs/latest/). Проверка запуска с PATH без внешних Node/Python — отдельная локальная проверка, не чистая VM. Windows 10/11 x64 поддерживаются архитектурой Electron, но работа StoreFlow на двух чистых системах здесь не подтверждена.

## F. Интеграции и неподтверждённые сценарии

| Подключение | Что проверено сейчас | Что не подтверждено |
|---|---|---|
| Google Sheets | OAuth PKCE/state/refresh и запросы API на транспортных фикстурах; обнаружена обрезка широких строк | Настоящий Google consent/account/resource, реальные scopes и refresh |
| OneDrive | Graph-контракт, download без передачи Bearer на временный URL, ошибки и сохранение файлов | Реальный tenant/account, consent, все варианты CDN/OneDrive; пагинация отсутствует |
| REST/CRM/POS | Локальный HTTP-сервер и GUI download/upload, DPAPI, реестр адаптеров; обнаружен дефект матричных данных | Готовая интеграция с конкретной CRM/POS и её бизнес-контракт |
| Telegram | Настоящая реализация sendMessage, локальный сервер/ошибки/token vault, лимит 20 сообщений/мин, timeout 10 с | Фактическая доставка в ваш Telegram-чат; входящие команды отсутствуют |
| Webhook | Настоящий исходящий POST, секретный заголовок, запрет redirect, локальная доставка и ошибки | Ваш production endpoint; входящего сервера нет |
| AI | OpenAI-compatible `/chat/completions`, timeout 30 с, max_tokens=300, строгий Intent parser, локальные ответы/ошибки | Платная/реальная модель, сетевой биллинг и service-specific лимиты |

Платные API не вызывались. Не использовались найденные/пользовательские секреты для тестов. В отчёт не помещаются токены. Для живой проверки нужны отдельные разрешённые тестовые аккаунты/ресурсы и, для платной модели, разрешение на расход. Ограничение max_tokens не является денежным бюджетом.

POST уведомлений/LLM не имеет транспортного автоматического повтора; ошибки возвращаются явно. Повторы workflow задаются отдельно и могут дублировать внешнюю доставку при неопределённом результате сети: гарантия exactly-once для стороннего API не заявляется. ConnectionHttp повторяет GET/PUT ограниченное число раз при 429/502/503/504; общий автоматический REST POST запрещён без объявленного идемпотентного адаптера.

## Фоновая автоматизация по состояниям Windows

| Состояние | Реализация и граница проверки |
|---|---|
| Окно закрыто, процесс жив | Поддержано при включённом фоне; готовый EXE проверен сценарием background.spec.ts на временной БД |
| Процесс штатно полностью завершён | Задания не выполняются; следующий обычный запуск/вход Windows нужен для продолжения |
| Пользователь вышел из Windows | InteractiveToken/current-user процесс не обеспечивает работу после выхода; Service отсутствует |
| Перезагрузка, пользователь затем вошёл | Настроен LogonTrigger; реальная перезагрузка/вход здесь не выполнялись |
| Windows загружена, пользователь ещё не вошёл | Не поддержано текущим механизмом |
| Сон/выключение | Работа не выполняется; фактическое пробуждение и обработка пропущенного расписания на ОС не проверены |

Есть журналы, повторы шагов, последовательная очередь, single-instance lock и IgnoreNew. Эти механизмы не исправляют воспроизведённый lifecycle-дефект старого callback при замене БД.

## GitHub Actions и воспроизводимость

Workflow `.github/workflows/build-windows.yml` существует: windows-latest, Node 24, npm ci, typecheck/lint/unit, runtime audit, NSIS/Portable, SHA-256, upload-artifact с if-no-files-found:error. MSI, UI-тесты, установочные тесты, подпись, ICE и сохранение диагностических логов при failure не включены. Ошибка шага останавливает последующие шаги; это реально произошло.

Реальная история прочитана через `gh`, workflow не запускался/не менялся агентом:

- [Текущий CI 38795542179](https://github.com/Artik-HP/Excel-Business-Installer_Windows/actions/runs/38795542179): **failure**, 23 failed tests; сборка/upload skipped.
- [Предыдущий CI 38510302267](https://github.com/Artik-HP/Excel-Business-Installer_Windows/actions/runs/38510302267): failure на npm test.
- `test/fixtures/v1-demo.sqlite` существует локально, но **не отслеживается Git** и попадает под `.gitignore:6 (*.sqlite*)`. Поэтому 21 CI-проверка в нескольких модулях получают ENOENT. Локально 837 green не доказывают воспроизводимость checkout.
- Ещё две CI-проверки сравнивают строковые пути `RUNNER~1` и `runneradmin`, хотя Windows realpath вернул канонический длинный путь (`test/connections.test.ts`, `test/table-paths.test.ts`). Это ошибки переносимости тестов, не доказанный отказ соответствующих runtime-операций.
- Скрытые секреты GitHub/фактические permissions репозитория не выгружались. В проверенном текущем коде не обнаружено подтверждённых действительных встроенных секретов; фиктивные test values классифицированы по использованию, а не только имени файла. История Git не сканировалась на секреты и не объявляется проверенной.

## G. Приоритетный план исправлений

| Приоритет | Проблема и конкретные файлы | Решение | Проверка при исправлении |
|---|---|---|---|
| P0 | Подтверждённых critical/P0 не установлено | Не интерпретировать как гарантию безопасности | Повторная независимая проверка после исправлений |
| P1 | Восстановление файловых полномочий: service.ts, database.ts, modules/transfer.ts, workflow/engine.ts | При восстановлении обезвреживать очередь/расписания/папки и rollback capabilities; сохранять историю как данные; требовать повторного локального выбора/подтверждения; проверять структуру, canonical paths, hashes и происхождение rollback manifest | AUDIT-RESTORE-01/02 должны стать green; проверить легитимную restore без запуска чужих путей |
| P1 | Lifecycle старого workflow: workflow/engine.ts, steps.ts, service.ts, worker.ts | Привязать callbacks к поколению/экземпляру БД; проверять актуальность внутри queued exec; безопасно drain/cancel до demo/restore | AUDIT-RACE-01; конкурентные demo/restore/export/import/backup на временных БД |
| P1 | Regex: table/safe-regex.ts, expr.ts, clean.ts, rules.ts | Линейный regex engine с определённым синтаксисом либо отдельный уничтожаемый worker с deadline; единые ограничения replacement | AUDIT-REGEX-01 плюс перекрывающиеся альтернативы/повторы/длинные replacements с внешним watchdog |
| P1 | Потеря столбцов API: connections/providers.ts | Определять фактическую ширину; добавлять явные заголовки либо отклонять данные без частичной записи | Два AUDIT-DATA-01; пустые/рваные заголовки, хвостовые ячейки, существующий destination не повреждается |
| P1 | Партийная целостность: database.ts, lots.ts | Сверять lot_balances ↔ lot_movements ↔ balances с учётом transit и миграционного opening; проверять series invariants | AUDIT-DB-01; корректные продажи/возвраты/перемещения/старые копии не отвергаются |
| P1 | Невоспроизводимый CI: .gitignore, test/fixtures, connections.test.ts, table-paths.test.ts | Добавить исключение и намеренно отслеживать синтетическую SQLite-фикстуру либо генерировать её детерминированно; сравнивать канонические пути | npm ci/typecheck/lint/test из нового checkout; успешный реальный workflow после отдельного разрешения на push |
| P1 release gate | Подпись и упаковка: scripts/signing.cjs, electron-builder.cjs, CI | Подключить настоящий сертификат/защищённый signer; не считать диагностический MSI выпуском | Valid/chain/publisher/timestamp; полный install/update/uninstall на подписанных EXE/MSI |
| P2 | Типы Excel: shared/contracts.ts, table/formats.ts, xlsx-stream.ts, legacy.ts, renderer/Workbook.tsx | Типизированная модель ячеек/экспорт с сохранением типов либо явное продуктовое ограничение; не угадывать SKU как число | AUDIT-XLSX-01; числа/boolean/даты/текстовые ведущие нули/formula cached roundtrip |
| P2 | Даты до марта 1900: table/xlsx-stream.ts | Корректная ветка календарной модели 1900/фиктивного serial60; 1904 отдельно | AUDIT-XLSX-02; serial0/1/59/60/61, дробная часть, 1904, современные даты |
| P2 | Полнота Google/Graph/CRM/POS: connections/providers.ts, oauth.ts, renderer/Connections.tsx | Graph pagination, точный контракт типов/пустых таблиц, нужные именованные адаптеры; live acceptance на тестовых аккаунтах | Локальные multi-page/error тесты + отдельно live read/write/refresh/revoke |
| P2 | Поиск/прослеживаемость серий: shared/lots.ts, core/lots.ts, renderer/Lots.tsx | Фильтры code/serial/store/product и пагинация, переход к движениям/документам | UI-поиск серии в нескольких точках, >1000 партий, >200 движений |
| P2 | CI coverage: .github/workflows/build-windows.yml | UI/installer jobs, MSI/ICE на подходящем runner, logs always(), контроль подписи; публикацию только по разрешённому release flow | Реальные статусы jobs и скачиваемые логи/артефакты, не локальная имитация CI |
| P2 conditional | Фон до входа/после выхода: core/background.ts, main.ts, build/installer.nsh | Если это требование коммерческого продукта — отдельная service architecture с корректной учётной записью/секретами, не маскировать текущий LogonTrigger как Service | Windows VM: reboot/login/logout/no-login/sleep, drain/recovery, uninstall active background |
| P3 | UI ошибки: useQuery.ts, Automation.tsx, Lots.tsx | Отображать ошибку чтения и retry, отличать пустой список от неуспеха | Сбой IPC/БД/API виден в UI, retry восстанавливает данные |
| P3 | Документация/размер поставки: README, CHANGELOG, docs, Vite | Убрать смешение исторических 0.2.0 и текущих инструкций, уточнить Portable/shared userData, рассмотреть chunk splitting без удаления функций | Актуальные пути/версии, UI smoke/performance, проверка пакета |

## Структура и границы модулей

| Область | Основные файлы | Реальная роль/граница |
|---|---|---|
| Electron main | src/main.ts, src/preload.ts, src/shared/contracts.ts | Окна, нативные диалоги, constrained IPC, safeStorage, PDF, Task Scheduler; renderer не получает произвольный SQL/FS |
| Worker/Service | src/core/worker.ts, service.ts, modules/* | Очередь бизнес-действий и разделение working/demo; lifecycle callback имеет найденный дефект |
| Хранение | src/core/database.ts, migrations.ts, auth/users.ts | SQLite/foreign keys/транзакции, numbered migrations, scrypt; PIN не шифрует целиком SQLite от владельца ОС |
| Учёт | ledger.ts, lots.ts, availability.ts, modules/stock.ts | Проводки, резервы, партии/серии, физический FEFO/FIFO; проверка новых партийных связей неполна |
| Закупки/цены | purchasing.ts, reorder.ts, pricelist.ts, markup.ts | Заказы/сверка/пополнение/сопоставление прайса и ценообразование |
| Таблицы | excel.ts, table/*, modules/table.ts, modules/transfer.ts | Файловые парсеры/streaming/преобразования/перенос/rollback; исходный Excel runtime внешнего агента не импортируется |
| Аналитика/документы | analysis.ts, analytics.ts, reportbuilder.ts, documents/* | SQL-аналитика, отчётные выборки, immutable journal, HTML/PDF/XLSX/этикетки |
| Подключения | connections/*, integrations/*, assistant/* | OAuth/Graph/Sheets/REST, outbound Telegram/webhook, строго ограниченный AI Intent |
| Автоматизация | workflow/*, background.ts | Расписания/шаги/очередь/журнал и current-user LogonTrigger; Windows Service нет |
| Renderer | src/renderer/*.tsx, locales/*, styles.css | 18 разделов, формы и специализированные редакторы; полная AST-карта и runtime-снимки приложены |
| Сборка/CI | package.json, electron-builder.cjs, scripts/*, build/*, .github/workflows/* | NSIS/Portable штатные; MSI отдельный; optional signing config, CI сейчас красный |
| Тесты/документация | test/*, test/ui/*, docs/*, README.md | 42 unit-файла после добавления аудита, 15 UI spec-файлов; исходная v1 SQLite-фикстура не попала в Git |

В проверенном исходном коде поиск TODO/FIXME/HACK/stub обнаружил `TODO(human)` в `src/core/table/matching.ts:457`: это настройка консервативных порогов fuzzy matching (0.93/0.78), а не пустая реализация. HTML/JSX `placeholder` — подсказки полей, не доказательство заглушек. Тестовые HTTP/Host подстановки отделены от production-адаптеров; их успешные результаты не объявляются live-интеграциями.

Зависимости фактически установлены без ошибок верхнего уровня (`npm ls --depth=0`, dependencies.log). Runtime включает exceljs, SheetJS0.20.3 из указанного CDN, React, XML/ZIP-парсеры и zod; Node/Chromium поставляются Electron44.7.0. `npm audit` проверяет доступные advisory, но не доказывает полноту охвата вне реестра npm/CDN и собственных алгоритмов. В сборке выполнен `licenses`, документы сторонних лицензий входят в пакет. Юридическая экспертиза коммерческой лицензии/торговых знаков не выполнялась.

Дополнительно запущен `npm run bench:transfer -- 10000,100000`: восемь операций benchmark завершились. На 100000 строк CSV→CSV с вычислениями заняло0.80с, CSV→XLSX2.15с, update по ключу0.63с; измеренный peak RSS в одном повторно используемом процессе до559МиБ. Эти накопительные замеры нельзя приравнивать к независимому million-XLSX reader (147МиБ); они подтверждают ограничения stateful/буферизованных операций. Доказательства: bench-transfer.log, bench-results.json. Размеры500000/1000000 этого CSV benchmark не запускались; отдельный XLSX benchmark на1000000 выполнен.

## Оценка коммерческой готовности

<!-- READINESS -->

**53/100 — условная инженерная оценка готовности к массовому коммерческому распространению.** Баллы определены по следующей явной шкале; это не процент успешно протестированных строк кода.

| Критерий | Вес | Баллы | Основание |
|---|---:|---:|---|
| Основные пользовательские операции | 25 | 22 | Большой положительный unit/UI-набор, обычный учёт работает; типы/даты Excel и прослеживаемость ограничены |
| Сохранность, безопасность и восстановление | 25 | 12 | Атомарность/идемпотентность и роли подтверждены; restore, regex, lifecycle, integrity требуют исправлений |
| Доставка и совместимость | 20 | 6 | EXE/Portable собраны и запускаются локально; нет подписи, чистых ОС и новой установочной приёмки, ICE заблокирована |
| Интеграции и фон | 15 | 8 | Реальные технические реализации и локальные протокольные тесты; есть обрезка данных, нет live-приёмки и service-сценариев |
| Воспроизводимость и release CI | 15 | 5 | Рабочая YAML-цепочка существует; текущий реальный run красный, release acceptance отсутствует |
| **Итого** | **100** | **53** | Рекомендация массового выпуска заблокирована независимо от суммы |

<!-- /READINESS -->

Оценка не отменяет блокеры: до исправления P1, повторной зелёной регрессии, подписи и приёмки на чистых ОС рекомендована только контролируемая пилотная эксплуатация на копиях данных. Закрытая локальная демонстрация и ограниченный пилот — другой уровень готовности, чем массовая установка клиентам.

## Непроверенные сценарии, сохранность и итоговые числа

<!-- FINAL_SUMMARY -->

По каталогу обнаружено **155 функциональных сценариев**: ✅ **110** проверены в описанном объёме, ◐ **20** частичные, ❌ **14** отсутствуют/не работают в указанном сценарии, ⚪ **11** реализованы, но необходимая приёмка не выполнена. Эти числа не равны 168 IPC-командам или 546 JSX-местам и не складываются с ними.

**Тесты:** 837 unit passed, 9 unit failed; 81 packaged UI passed; 1 обход18экранов passed; 3 отдельных запуска EXE passed; 1 installed-background lifecycle passed. Итого **923 успешных локальных автоматических сценария и 9 неуспешных** без повторного счёта одного и того же unit. Typecheck/lint/build/load/benchmark считаются командами проверок, а не дополнительными unit-тестами. Отдельно: реальный CI —23failed, не прибавляются к локальным9. Стандартная MSI-команда завершилась ошибкой; ICE и установочная приёмка не считаются пройденными.

**Подтверждённых P0/critical:0.** Восемь семейств недостатков воспроизведены девятью новыми regression cases. Два из этих семейств восстановления имеют общий security root cause; итоговый security-отчёт содержит2уязвимости medium (restore и ReDoS). Отдельно установлен дефект воспроизводимости CI с двумя причинами. Отсутствие найденных critical не доказывает отсутствие critical в непроверенной области.

**24 именованных приёмочных проверок не выполнены/заблокированы** (включая ICE, которая была запущена инструментом, но не исполнила проверки). Это отдельный реестр причин, не количество отсутствующих функций:

| Проверка | Причина |
|---|---|
| 1. Чистая Windows10 x64 | Нет Windows10 тестового окружения |
| 2. Чистая Windows11 x64 без devtools | Текущая ОС не чистая; найденные инструменты VM не доступны через PATH |
| 3. NSIS установка с desktop checkbox ON | Есть пользовательская установка; не удалялась |
| 4. NSIS установка с desktop checkbox OFF | То же ограничение |
| 5. NSIS обновление и сохранность данных | Не переустанавливалась пользовательская версия |
| 6. NSIS удаление и ярлыки/данные | Пользовательская установка сохранена |
| 7. NSIS русский мастер установки | Текущий аудит не выполнял установку |
| 8. NSIS украинский мастер установки | Нет отдельного переключения/установочной сессии |
| 9. NSIS английский мастер установки | Нет отдельной установочной сессии |
| 10. MSI установка/ярлыки | Пакет diagnostic -sval; пользовательская NSIS-установка сохранена |
| 11. MSI обновление/данные | Не выполнялось |
| 12. MSI удаление | Не устанавливался |
| 13. Полная ICE validation | LGHT1105/SMOK1105: system policy, проверки не исполнились |
| 14. Подписанный EXE/MSI: chain/publisher/timestamp | Реальной подписи нет; unsigned статус фактически проверен |
| 15. SmartScreen/SAC после скачивания на чистой ОС | MOTW/reputation сценарий не воспроизводился |
| 16. Google live OAuth/read/write/refresh/revoke | Нет разрешённого тестового аккаунта/ресурса |
| 17. OneDrive live OAuth/read/write/refresh/revoke | Нет разрешённого тестового tenant/account/resource |
| 18. Telegram live delivery | Нет разрешённого тестового чата/token |
| 19. AI live billing/model/API quotas | Нет разрешения на платные вызовы |
| 20. Производственный CRM/POS endpoint | Именованный провайдер не поставляется; производственных ресурсов не трогали |
| 21. Перезагрузка Windows → вход → фоновое выполнение | Реальная перезагрузка/вход не проводились |
| 22. Сон/пробуждение/пропущенные задания | Реальный power transition не выполнялся |
| 23. Удаление с активной фоновой задачей | Не удалялась пользовательская установка |
| 24. Физический принтер/сканер | PDF/barcode проверены локально; оборудование не использовалось |

Сводка машинно сохранена в `summary.json`, полный каталог — в `features.json`. Конкретные неизменённые файлы/хеши — `protected-final.json`; пакет/артефакты — `package.json` и `artifacts-final.json` в каталоге доказательств. Все исходные незакоммиченные изменения сохранены; коммитов, push, deploy и изменения реальных бизнес-данных аудит не выполнял.

<!-- /FINAL_SUMMARY -->

Отдельный security-отчёт и его модель/coverage сформированы через codex-security: [report.md](C:/Users/artik/.codex/state/plugins/codex-security/scans/Excel-Business-Installer_Windows/5164b312b04da47feb11d66475235c291c87afb4_20261015T194049Z_tloif8op/report.md). Покрытие security-анализа частичное: разобраны границы и основные рискованные пути, а не доказана безопасность каждой строки/комбинации UI. Этот общий технический отчёт охватывает также функциональные дефекты, которые не являются отдельными security-уязвимостями.

Финализация security-процедуры завершилась успешно: 2 уязвимости уровня medium. Инструмент вернул предупреждение об изменении рабочего дерева во время сканирования: добавлялись разрешённые диагностические файлы/отчёт/тесты и генерировались UI-снимки; исходный исполняемый код не изменён (`git diff` tracked исходников пуст). Результаты security сохранены относительно исходного snapshot. По возвращённому учёту `codex_rollout`, 3 потока: input 26 240 400, в том числе cached input 25 517 312; output 121 475; total 26 361 875 токенов, coverage измерения complete. Этот агрегированный счёт включает повторно прочитанный/кэшированный контекст и не является денежной стоимостью аудита или числом уникальных токенов исходников.

## Артефакты текущей проверки

Основной NSIS: `C:\Users\artik\AppData\Local\Temp\storeflow-audit-20261015\build\StoreFlow-Setup-0.3.0.exe` (121147231 байт). Portable: `C:\Users\artik\AppData\Local\Temp\storeflow-audit-20261015\build\StoreFlow-Portable-0.3.0.exe` (121009883 байт). Diagnostic MSI: `C:\Users\artik\AppData\Local\Temp\storeflow-audit-20261015\msi-diagnostic\StoreFlow Business Manager 0.3.0.msi` (135213056 байт). Не публиковались; это неподписанные артефакты аудита, с известными недостатками. Полные SHA256 — [artifacts-final.json](audit-evidence/20261015-technical/artifacts-final.json). Каталог находится в Temp: для долговременного хранения его нужно перенести после решения о выпуске.

MSI прочитан через Windows Installer COM в режиме0: ProductVersion0.3.0.0, Manufacturer StoreFlow, ProductLanguage1033, ярлыки Start Menu/Desktop в общем ProductFeature. Таблиц Control/Dialog нет; отдельного флажка Desktop и трёхъязычного мастера у этого MSI нет. Это отличается от custom page NSIS. Структурное чтение таблиц не заменяет ICE и установку: [msi-tables.json](audit-evidence/20261015-technical/msi-tables.json), [msi-controls.json](audit-evidence/20261015-technical/msi-controls.json).

Фактические команды, результаты и ссылки на логи: [commands.json](audit-evidence/20261015-technical/commands.json). Побочный результат UI-тестов — три PNG документации: новые изображения сохранены в ui-regenerated, первоначальные байты восстановлены только для этих трёх файлов (baseline был чистым), без reset/checkout: [screenshot-side-effects.json](audit-evidence/20261015-technical/screenshot-side-effects.json). AGENTS.md, рабочая БД и установленный EXE имеют те же SHA256, что до проверок: [protected-final.json](audit-evidence/20261015-technical/protected-final.json).

<!-- FIXES -->
## Исправления после аудита (16.10.2026)

Журнал того, что исправлено после этого отчёта. Каждое исправление — отдельный коммит с тестом; текст отчёта выше описывает состояние на момент аудита и не переписывался. Красные регрессии `test/audit-independent.test.ts` не менялись: исправление проверяется тем, что соответствующий тест становится зелёным.

| Находка | Состояние | Коммит | Проверка |
|---|---|---|---|
| AUDIT-DATA-01: потеря столбцов Google Sheets / REST-матрицы | **Исправлено**: ширина берётся по самой широкой строке, недостающие заголовки называются «Столбец N» | `adfec6b` | оба теста AUDIT-DATA-01 зелёные; `connections.test.ts` 18/18 |
| CI: фикстура `v1-demo.sqlite` вне Git, сравнение коротких путей `RUNNER~1` | **Исправлено**: фикстура отслеживается (исключение в `.gitignore`), тесты сравнивают канонические пути | `adfec6b` | локально. **Поправка 16.10:** реальный CI на GitHub запускался 4 раза и каждый раз падал на `npm test` (причины в точности эти: фикстура и пути `RUNNER~1`, затем красный AUDIT-XLSX-01); моих исправлений в удалённой ветке нет (последний отправленный коммит `ee5728e`), поэтому зелёный CI на текущем коде не подтверждён |
| AUDIT-RESTORE-02: восстановленные сценарии и папки | **Исправлено**: после восстановления все сценарии выключаются, очередь отменяется, пользователь получает уведомление; папкам доверяют только после выбора в системном диалоге на этом компьютере (файл `workflow-folders.json` рядом с базой), включение с неподтверждённой папкой отклоняется | `51c0312` | тест AUDIT-RESTORE-02 зелёный; 3 новых теста `workflow-restore.test.ts` (выключение и отмена, повторный выбор папки, собственная копия сохраняет доверие) |
| AUDIT-RACE-01: старый workflow после смены БД | **Исправлено**: шаг, уже стоящий в очереди worker, проверяет внутри вызова, что его движок не выключен, и останавливается | `51c0312` | тест AUDIT-RACE-01 зелёный; `workflow*.test.ts` и миграции без регрессий |
| AUDIT-DB-01: целостность партий | **Исправлено**: проверка целостности (схема v10+) сверяет остаток партии с суммой её движений и сумму партий товара с остатком товара в точке, в обе стороны | `13491c0` | тест AUDIT-DB-01 зелёный; 4 новых теста `lots-integrity.test.ts`; обычные приход, продажа и открытое перемещение проходят; 845 тестов без ложных срабатываний |
| AUDIT-RESTORE-01: журнал отката переноса | **Исправлено**: перенос регистрируется в `transfer-runs.json` рядом с базой (вне неё), откат запуска, которого нет в этом списке, отклоняется; у существующих установок журнал собственной базы регистрируется при первом запуске | `51ab3cf` | тест AUDIT-RESTORE-01 зелёный; тесты переноса (63 вместе с миграциями и сценариями) без регрессий. **Поправка 16.10 (вечер): исправление было неполным** — копия БД с тем же ID и подменёнными путями позволяла откатом удалить файл (AUD-S01); закрыто правкой Codex в рабочем дереве, см. раздел «Независимая перепроверка» в конце файла |
| AUDIT-REGEX-01: регулярное выражение вешает worker | **Исправлено**: экспоненциальные шаблоны отвергаются (пересекающиеся ветки под неограниченным повтором, вложенные повторы); полиномиальные (два и больше неограниченных повтора, например a*a*a*b) выполняются под таймером 250 мс через vm и завершаются понятной ошибкой; обычные шаблоны идут прямым путём (таймер стоит ~85 мкс на вызов, поэтому не применяется ко всем); замена по regex в REGEXREPLACE и очистке проходит через ту же защиту и не трогает ячейки длиннее лимита. **Остаточное**: линейный движок не писался; защита опирается на прерывание движка V8 в том же потоке | `44e1695`, `0ad3a7b` | тест AUDIT-REGEX-01 зелёный; 23 теста `safe-regex.test.ts` (в том числе прерывание a*a*a*b на 2 000 символах и скорость обычных шаблонов); весь набор 912 из 912
| AUDIT-XLSX-02: даты до марта 1900 | **Исправлено**: номера 1–59 системы 1900 сдвигаются на день (Excel считает несуществующий 29.02.1900), номер 60 отклоняется понятной ошибкой, система 1904 и время без даты не менялись | `4f511d5` | тест AUDIT-XLSX-02 зелёный; 5 новых тестов `excel-dates.test.ts`; тесты форматов без регрессий |
| AUDIT-XLSX-01: типы ячеек при чтении и записи | **Исправлено частично, осознанно**: при записи в XLSX возвращаются тип «логическое» (true/false) и точные десятичные числа (12.5, но не 12.50 и не 1.2.3). Целые числа остаются текстом, чтобы артикулы, штрихкоды и коды вроде 007 не превращались в числа. Полная типизированная модель ячеек не делалась | `349516d` | тест AUDIT-XLSX-01 зелёный; 21 новая проверка `xlsx-types.test.ts`; весь набор 900 из 900. **Поправка 16.10 (вечер): охват был уже заявленного** — типизация подключена только к `writeTableFile`, а экспорт модуля «Excel» (`ExcelService.write`) писал всё строками; текст `12.5`/`true` превращался в число/логическое. Закрыто правкой Codex в рабочем дереве |
| N1 (повторный аудит): нельзя выключить автозапуск, если задачу удалили вручную | **Исправлено**: выключение спрашивает планировщик, есть ли задача (запрос /Query не зависит от языка Windows) и удаляет её только тогда; настоящий сбой удаления по-прежнему сообщается и оставляет настройку; потерянный файл настроек не мешает снять задачу | `2bafa46` | 4 новых теста `background-disable.test.ts`; прежние тесты фона без регрессий |
| N5: `.vscode/sessions.json` с автозапуском команд | **Исправлено**: файл удалён из Git и добавлен в `.gitignore` | `2bafa46` | — |
| N7: `whoami.exe` и `schtasks.exe` по имени | **Исправлено**: запуск по полному пути из System32 | `2bafa46` | typecheck; тесты фона |
| N8: быстрый опрос включался одними переменными окружения | **Исправлено**: в рабочий поток они передаются только в режиме проверки, как и подмена каталога данных | `2bafa46` | UI-набор использует этот режим и прошёл |
| N6 / F135: сбой чтения выглядит пустым списком | **Исправлено для раздела «Автоматизация»**: ошибка загрузки списков показывается с кнопкой «Повторить» (3 языка), редактор сообщает о сбое списка папок. Уточнение к аудиту: помощник `act()` уже показывает ошибку в общем баннере, поэтому остальные `.catch(() => {})` после `act(...)` прячут только необработанный отказ, а не саму ошибку | `fa53933` | typecheck, lint, тест полноты переводов; автоматического теста на сбой чтения нет (в UI-наборе нельзя подменить ответ главного процесса) |
| N11: менеджер запускал обмен через сценарий без права на подключения | **Исправлено**: создание и изменение сценария с шагом синхронизации требует права `integrations` | `2a9cb9e` | новый тест в `permissions.test.ts`; запуск уже созданного владельцем сценария не менялся. **Поправка 16.10 (вечер): исправление было неполным** — импорт сценария (`workflowImport`) обходил проверку: менеджер мог внести шаг `cloudSync` из файла (AUD-S02); закрыто правкой Codex в рабочем дереве |
| N10: вход Microsoft через `localhost` при разрешении в `::1` | **Исправлено**: тот же порт слушается и на IPv6-петле (только петля, лучшая попытка) | `75bb911` | новый тест проверяет ответ по `[::1]`; 9 тестов подключений зелёные; живой tenant не проверялся |
| N3: версии и ограничение автоматизации в документах | **Исправлено**: README называет 0.3.0, ограничение автоматизации описывает автозапуск, отчёт 0.2.0 помечен как описывающий 0.2.0 | `2108a1d` | — |
| N4: несколько поколений сборок в `release/` | **Описано**: `release/README.txt` объясняет, что лежит в каждом каталоге и какие суммы к чему относятся (чужие сборки не удалялись) | — | каталог вне Git |
| F092: Graph не обходит страницы (@odata.nextLink) | **Исправлено**: просмотр OneDrive идёт по страницам, не более 20 (по 100 записей); ссылка на следующую страницу принимается только на https://graph.microsoft.com (запрос несёт токен), иначе отказ | `7e9c268` | 3 новых теста в `connections.test.ts`; загрузка по частям (upload sessions) и delta по-прежнему не реализованы |
| F025–F027: поиск по партии/серии и большие списки партий | **Исправлено**: поиск по номеру партии или серии, артикулу и названию (без учёта регистра, % и _ — обычные символы), кнопка «Показать ещё» для остатков (500 до 5 000) и истории движений (200 до 1 000); история партии показывает движения по всем точкам. Полноценная отдельная карточка серии не делалась | `53f7d45` | 4 новых теста `lots-search.test.ts`; автоматического UI-теста на кнопку «Показать ещё» нет |
| N2: чтение XLSX в 4–6 раз медленнее | **Исправлено**: причина — запрос в SQLite на каждую ячейку с общей строкой (~28 мкс). Таблицы до 500 000 строк и 16 млн символов теперь держатся в памяти (50 000 строк: 3 270 → 320 мс, в 10 раз), большие уходят на диск как раньше | `ce2513e` | 2 новых теста `xlsx-shared-strings.test.ts` (одинаковый результат в памяти, на диске и при переходе; память быстрее диска) |
| F153–F154: в CI нет UI-тестов, проверки пакета и диагностики при сбое | **Изменено, не проверено в деле**: добавлены шаги UI-тестов, проверки пакета (`verify-package.mjs`) и выгрузка результатов тестов и логов сборки с `if: always()`. Структура YAML проверена разбором; **изменённый** workflow на GitHub не запускался (мои коммиты не отправлялись; прежняя версия workflow запускалась 4 раза и падала на `npm test`). Не добавлены: MSI и ICE, установочные проверки, подпись — им нужны сертификат и чистая среда | `c5793ac` | разбор YAML (13 шагов, шаг диагностики с always()); реальный запуск CI — после вашего разрешения на отправку в репозиторий |
| Сквозной проход: пользователь видел «UNIQUE constraint failed: products.sku», «FOREIGN KEY constraint failed» и подобное | **Исправлено**: `humanizeDbError` (ядро) переводит ограничения SQLite — уникальность (артикул, штрихкод и другие поля), внешний ключ, обязательное поле, CHECK, «база занята» — в понятный русский текст; применяется к ответам главного процесса и к журналу запусков сценариев; при сохранении товара с несуществующим поставщиком выдаётся «Поставщик не найден» до вставки. Найдено схемным фаззингом всех действий IPC (19 680 вызовов) | `64b4d0e` | `test/errors.test.ts`; UI-сценарий `app.spec.ts` проверяет, что повтор артикула показывает «уже существует»; фаззер `audit-evidence/20261016-independent/fuzz-actions.mts` (19 680 вызовов; ошибки проходят через тот же `humanizeDbError`, что и в главном процессе: подозрительных групп 0. Слой `Service` сам по-прежнему отдаёт сырой текст — без перевода остаются 2 группы, UNIQUE по артикулу и штрихкоду; перевод стоит в `main.ts` и в журнале сценариев) |
| Сквозной проход: повреждённый файл таблицы давал текст стороннего читателя («Cannot read properties of undefined» и т. п.); два дефекта читателей | **Исправлено**: любая не русская ошибка чтения подаётся как «файл повреждён или не соответствует формату» с технической причиной в конце (общий слой чтения `readTableFile`/`openRowStream`); XLSX с битой ссылкой листа (`Target`) и XLS без запрошенного листа больше не падают с внутренней ошибкой | `613f621` | `test/read-errors.test.ts`; мутационный фаззинг форматов (`fuzz-formats.mts`): 3 600 повреждённых вариантов 12 образцов — 1 582 прочитаны, 2 018 отвергнуты понятной ошибкой, проблем 0 |
| Сквозной проход: ошибки регулярных выражений внутри формул (`REGEXMATCH`, `REGEXEXTRACT`, `REGEXREPLACE`) выходили сырыми | **Исправлено**: недопустимый, слишком сложный или слишком долгий шаблон даёт обычную ошибку выражения (`ExprError`) с пояснением, как у остальных функций | `7b7305c` | расширен `safe-regex.test.ts`; фаззинг выражений (`fuzz-expressions.mts`): 40 000 случайных формул — 9 169 скомпилированы (8 377 вычислены), 31 623 отвергнуты как `ExprError`, проблем 0 |
| Сквозной проход: автоматические копии базы и `errors.log` росли без предела | **Исправлено**: хранятся 30 последних автоматических копий (`storeflow-<время>.sqlite`); ручные копии, копии перед восстановлением и миграцией, копии демо и чужие файлы не затрагиваются; `errors.log` при 1 000 000 байт переименовывается в `errors.log.1` | `d09de2a` | `test/backup-retention.test.ts` (2 теста: оставляет новейшие и не трогает прочие; ничего не делает ниже лимита) |
| Сквозной проход: у собранного EXE были включены режимы, позволяющие запустить своё под именем программы | **Исправлено**: через предохранители Electron (`electronFuses`) выключены `runAsNode` и `NODE_OPTIONS`, включены загрузка только из `app.asar` и проверка его целостности; `--inspect` оставлен включённым ради UI-тестов Playwright (это осознанный компромисс, записан в `docs/BUILD_WINDOWS.md`) | `d09de2a` | `@electron/fuses read` на новом EXE; `ELECTRON_RUN_AS_NODE=1 … -e "…"`: прежняя сборка выполнила скрипт, новая запустила программу; на **копии** собранного приложения изменён один байт в `app.asar` — программа отказалась запускаться (код -36861), без изменения запускается |
| Сквозной проход: доступность интерфейса (клавиатура/программы чтения экрана — часть) | **Проверено и исправлено**: сканер `a11y-scan.mjs` обошёл все 18 разделов меню на демо-данных: 1 131 элемент управления, **без доступного имени — 0**, картинок без `alt` — 0, повторных `id` — 0, таблиц без заголовка — 0, в каждом разделе один `h1`. Найдено два пропуска уровня заголовка (Excel: пустое состояние; AI-помощник: «Примеры» и «История» шли сразу после `h1` как `h3`) — теперь `h2` с прежним видом; заголовки экспорта ошибок проверки Excel переводятся (`#` и «Ошибки»), а не вшиты по-русски. **Остаётся (P4)**: вшитые русские значения по умолчанию в конструкторе операций («Часть 1», «Объединённый», «Новый столбец») и в примере заголовков листа Excel. Проверка программой чтения экрана и навигации с клавиатуры вручную не выполнялась | `f3f696e` | повторный скан: пропусков заголовков 0; UI-набор 81/81 |
| Сквозной проход: `npm run lint` красный на HEAD | **Исправлено**: закоммиченный мной фаззер `fuzz-actions.mts` содержал `any` (8 ошибок ESLint при заявленном в отчёте «`any` — 0»); типизирован, дополнительно прогоняет ошибки через тот же `humanizeDbError`, что и главный процесс | `f3f696e` | `npm run lint` — 0 ошибок; фаззер: 19 680 вызовов, подозрительных групп 0 |

**Итоги сквозного прохода (16.10.2026, коммит f3f696e).** `npm run typecheck` и `npm run lint` без ошибок; `npm test`: 930 из 930; UI-сценарии на сборке из исходников: 81 из 81 (после правки заголовков); `npm audit` на этом проходе не повторялся (последний раз — 0 уязвимостей). Фаззинг на текущем коде: складской учёт — 9 000 операций, нарушений инвариантов нет; действия IPC — 19 680 вызовов, подозрительных групп 0; форматы файлов — 3 600 повреждённых вариантов, проблем 0; формулы — 40 000, проблем 0. Установщики пересобраны из `f3f696e` (`release/fixes2-0.3.0-20261016/`, суммы в `SHA256SUMS.txt`, **не подписаны**): `verify-package.mjs` пройден, предохранители Electron прочитаны из EXE, дымовой запуск Portable пройден. **Ограничение проверки**: распакованный EXE именно этой сборки блокирует Windows («An Application Control policy has blocked this file», Smart App Control; копия в другой папке блокируется так же), настройки Windows я не менял. Поэтому UI-набор на упакованном EXE (81 из 81), проверка отказа при подмене `app.asar` и репетиции миграции (демо-база 0.1.0 v1→v10: 36 товаров, 53 документа сохранены, копия перед миграцией создана, целостность OK; копия настоящей базы уже v10) выполнены на предыдущей сборке из `d09de2a`; она отличается от финальной тремя файлами интерфейса. Хеш рабочей базы пользователя `C6EFA571…` не менялся. **Оговорка о процессе**: один раз я запустил собранный EXE без изолированной папки данных (проверка `ELECTRON_RUN_AS_NODE`) — он открыл рабочий каталог данных (создались `storeflow.sqlite-wal/-shm`, два пустых файла-реестра `[]`), основной файл базы и список копий не изменились; после этого все запуски шли только через `--smoke` или `STOREFLOW_TEST_DATA`. Командами остановки процессов по имени `StoreFlow` я мог закрыть и вашу запущенную копию программы, если она была открыта (данные хранятся в базе и не теряются).

**Итоги проверки после исправлений (16.10.2026, коммит c5793ac) — предыдущий промежуточный итог.** `npm run typecheck` и `npm run lint` без ошибок; `npm test`: 914 из 914 (все 9 регрессий `test/audit-independent.test.ts` зелёные); UI-сценарии: 81 из 81 и на сборке из исходников, и на **пересобранном** приложении; `npm audit` — 0 уязвимостей. Пересобраны NSIS и Portable (`release/fixes-0.3.0-20261016/`, суммы в `SHA256SUMS.txt`, не подписаны): проверка пакета `scripts/verify-package.mjs` прошла, дымовой запуск Portable прошёл, репетиции миграции на копиях прошли.

**Что остаётся и почему (из этой среды исправить нельзя или это отдельная разработка):**

- **Цифровая подпись EXE/MSI** (F149) — нужен настоящий сертификат; конфигурация подписи готова и закрывается при ошибке.
- **MSI и ICE** (F145–F147) — *поправка 16.10 (вечер): утверждение «ICE недоступна по политике системы» неверно — WiX `smoke.exe` работает, ICE проходит с одним предупреждением ICE61; установка MSI по-прежнему не проверена*; в MSI нет флажка ярлыка и выбора языка (это особенность формата, у NSIS они есть).
- **Приёмка установщика на чистых Windows 10/11, три языка мастера, обновление и удаление** (F142–F144, F146, F150–F151) — на этой машине стоит ваша установка 0.3.0, а `scripts/verify-release.ps1` по замыслу её не трогает; запускать нужно в виртуальной машине или на чистом компьютере.
- **Живые Google, OneDrive, Telegram, платная модель, CRM и POS** (F090, F093, F096–F097, F105, F109) — нужны отдельные тестовые учётные записи; именные адаптеры CRM и POS не поставляются.
- **Фон до входа и после выхода пользователя** (F122–F124) — нужна служба Windows (отдельная архитектура), текущее решение — задание Планировщика при входе.
- **Формулы Excel и оформление книги** (F070–F071), **редактор больших книг** (F065), **потоковость всех режимов переноса** (F086), **загрузка OneDrive по частям и delta** (F092, остаток), **входящие команды Telegram и входящий сервер** (F102, F104) — отдельные функции, не дефекты.
- **Ровно однократная внешняя доставка уведомлений** (F110) — не гарантируется протоколами Telegram и веб-хуков при неопределённом исходе сети.
- **Защита данных PIN-кодом** (N9) — осознанное ограничение: PIN защищает окно, а не файл базы; для защиты данных нужно шифрование базы.
- **Реальный CI.** Поправка 16.10 к моим прежним записям «CI не запускался»: на GitHub (`Artik-HP/Excel-Business-Installer_Windows`) workflow `build-windows` запускался **4 раза** — по `gh run list` это были push ветки (не мои: автор коммитов «Artem», я ничего не отправлял) — и все 4 завершились `failure` на шаге `npm test`: `1d60831` (main, 14.10) и `5164b31` — тесты миграции из-за отсутствия фикстуры базы 0.1.0 в Git, у `5164b31` ещё тест путей `RUNNER~1`; `61b978f` и `ee5728e` — только регрессионный AUDIT-XLSX-01. Все три причины исправлены локально (`adfec6b`, `349516d`), но удалённая ветка остановилась на `ee5728e`, а мои коммиты (и изменённый workflow с UI-тестами, проверкой пакета и диагностикой) на GitHub не отправлялись. Зелёный CI на текущем коде **не подтверждён** — для этого нужен push, который по вашему правилу я не делаю.
- **Нет автоматических тестов**: на показ ошибки загрузки в «Автоматизации» (нельзя подменить ответ главного процесса в UI-наборе) и на кнопку «Показать ещё» в партиях.
- **Финальная сборка не прогонялась целиком на упакованном EXE.** Распакованный EXE из `f3f696e` блокирует политика Windows (Smart App Control); это свойство машины, а не программы, и обходить его без смены настроек безопасности нельзя. Нужен повтор UI-набора (`STOREFLOW_PACKAGED_EXE`) на машине без этой политики или на подписанной сборке.
- **Подпись и предохранитель `--inspect`.** `enableNodeCliInspectArguments` оставлен включённым, потому что на нём держатся Playwright-тесты упакованного приложения; его можно выключить только вместе с переходом приёмки на другой способ подключения. Подмена `app.asar` проверена на копии (отказ запуска), но целостность не защищает от замены самого EXE — для этого нужна подпись.
- **Слой `Service` по-прежнему отдаёт сырые тексты SQLite** (понятный текст получают интерфейс через `main.ts` и журнал сценариев). Любой новый потребитель ядра в обход этих двух мест увидит «UNIQUE constraint failed…»; перенос перевода в `Service` — отдельная правка с проверкой всех путей вызова.
- **Вшитые русские значения по умолчанию (P4)**: имена столбцов в конструкторе операций («Часть 1», «Объединённый», «Новый столбец») и пример заголовков листа Excel; они лежат в константах модуля, от которых зависят имена создаваемых столбцов, поэтому переводить их нужно вместе с тестами.
- **Доступность проверена автоматически, не вручную**: структура, имена и заголовки — да; работа с программой чтения экрана, порядок Tab, контраст и масштабирование — нет.
- **Не повторялись на этом проходе**: `npm audit`, нагрузочный тест `npm run test:load`, `verify-release.ps1` (требует чистую машину).

<!-- /FIXES -->

<!-- REVIEW-2026-10-16 -->
## Замечания повторного аудита после исправлений (16.10.2026)

Раздел добавлен по результатам отдельной проверки состояния после исправлений из журнала выше. Нумерация подразделов (1–7) и ссылки «раздел N» ниже относятся к этому разделу.

Дата: 16 октября 2026. Ветка `feature/storeflow-expansion`, HEAD `e0e814f` (дерево чистое по отслеживаемым файлам; неотслеживаемыми остаются файлы аудита от 15.10). Аудит выполнен на этой машине (Windows 11 Home x64, build 26300) по исходному коду и запущенным проверкам. Рабочая база пользователя не открывалась: все эксперименты шли на временных базах. Исходный код в ходе этого аудита **не менялся**.

Основной отчёт выше не принимался на веру: его выводы по исправленным находкам перепроверены, а сам аудит дополнен областями, которых там не было (фаззинг учёта, SQL, поверхность Electron, OAuth, фон, установочные скрипты, утечки секретов, приватность, документация).

### 1. Вывод

**Новых блокирующих (P0/P1) дефектов в проверенной области не найдено.** Найдено 1 дефект уровня P2, 5 уровня P3 и несколько наблюдений P4 (раздел 4). Из девяти красных регрессий прежнего аудита закрыты восемь; остаётся XLSX-01 (типы ячеек) и частично REGEX-01 (раздел 3).

Для **контролируемого пилота на копиях данных** программа пригодна. Для **массового распространения** по-прежнему блокируют: нет цифровой подписи, нет приёмки на чистых Windows 10/11, не подтверждена зелёная сборка в реальном CI, и **установщики не пересобраны с исправлениями** — установленная у вас 0.3.0 их ещё не содержит.

Это экспертная оценка по выполненным проверкам, а не гарантия отсутствия ошибок; числовой балл я не ставлю, потому что любая шкала здесь условна.

### 2. Что запускалось и результат

| Проверка | Результат |
|---|---|
| `npm run typecheck`, `npm run lint` | без ошибок |
| `npm test` (юнит) | 875 из 876; красный один — известный AUDIT-XLSX-01 |
| UI-сценарии Playwright на сборке из исходников | 81 из 81 (2.7 мин), код с тех пор менялся только в документах |
| `npm audit` | 0 уязвимостей (рабочие и инструментальные зависимости) |
| Фаззинг складского учёта (`audit-evidence/20261016-independent/fuzz-ledger.mts`) | 9 000 случайных операций (приход, продажа, списание, возврат поставщику, инвентаризация, перемещение, приёмка перемещения, возврат продажи; с партиями и сроками годности, FIFO/FEFO) в шести базах: **нарушений инвариантов нет**, отрицательных остатков нет, проверка целостности (включая новую сверку партий) чиста после каждых 10 операций, внутренних ошибок (SQLite, TypeError, нарушение ограничений) нет; успешно 7 952, остальные — ожидаемые отказы («недостаточно товара», «другой срок годности партии», «возврат больше проданного») |
| Воспроизведение дефекта фона (`bg-repro.mts`) | дефект подтверждён (N1) |
| Поиск секретов в отслеживаемых файлах (ключи API, токены GitHub/Slack/OpenAI/Google, приватные ключи, `client_secret`) | совпадений нет; файлов `.env`, `.pfx`, `.pem` в Git нет; отслеживаемых бинарников больше 1 МБ нет |
| Нагрузочный тест `npm run test:load` | см. таблицу ниже |

Нагрузка на этой машине (мс), сравнение с замером после ускорения базы 15.10:

| Операция | 15.10 (0.2.0) | сейчас (0.3.0) | Изменение |
|---|---|---|---|
| чтение XLSX 10 000 / 50 000 строк | 156 / 538 | 635 / 3 199 | **в 4–6 раз медленнее** |
| импорт каталога 10 000 / 50 000 | 410 / 2 888 | 324 / 3 373 | −21 % / +17 % |
| 20 000 продаж по одной | 21 674 | 23 076 | +6 % (цена партий) |
| отчёт «Каталог» 50 000 строк + XLSX | 3 068 | 2 922 | −5 % |
| пик памяти процесса, МБ | 1 581 | 1 184 | −25 % |

### 3. Состояние находок прежнего аудита

| Находка | Состояние сейчас | Как проверено |
|---|---|---|
| DATA-01 (потеря столбцов API) | исправлено (`adfec6b`) | тест зелёный |
| RESTORE-01 (журнал отката переноса) | исправлено (`51ab3cf`) | тест зелёный |
| RESTORE-02 (сценарии и папки после восстановления) | исправлено (`51c0312`) | тест зелёный + 3 новых |
| RACE-01 (старый workflow после смены базы) | исправлено (`51c0312`) | тест зелёный |
| DB-01 (целостность партий) | исправлено (`13491c0`) | тест зелёный; фаззинг не дал ложных срабатываний |
| REGEX-01 (зависание) | **частично** (`0ad3a7b`): отвергнуты пересекающиеся ветки под повтором; линейного движка нет | тест зелёный; другие катастрофические шаблоны (например, цепочка `a*a*a*b` на 2 000 символах) не исключены |
| XLSX-02 (даты до марта 1900) | исправлено (`4f511d5`) | тест зелёный |
| XLSX-01 (типы ячеек) | **не исправлено сознательно** | тест красный; нужна типизированная модель ячеек |
| CI: фикстура и короткие пути | исправлено (`adfec6b`) | локально; реальный CI на ветке падал (поправка 16.10: см. «Реальный CI» в конце журнала исправлений); моих исправлений в удалённой ветке нет |

### 4. Новые находки

**Состояние после исправлений (16.10.2026):** N1, N2, N3, N4, N5, N6, N7, N8, N10 и N11 исправлены или описаны (см. журнал исправлений выше, у каждой есть коммит); N9 принято как документированное ограничение. Текст находок ниже оставлен как запись того, что было найдено.

Шкала: P2 — исправить до выпуска; P3 — желательно; P4 — наблюдение, не дефект.

#### N1 (P2). Нельзя выключить фоновый автозапуск, если задачи в «Планировщике» уже нет

`BackgroundSettings.set(false)` вызывает `schtasks /Delete`; если задачу удалили вручную (или она исчезла после переустановки), команда возвращает ошибку «не найден файл», метод бросает исключение, а в `background.json` остаётся `enabled: true`. Воспроизведено с подставным планировщиком: после `set(true)`, удаления задачи и `set(false)` результат — `ERROR: The system cannot find the file specified.`, `status.enabled === true`. Пользователь видит ошибку при каждой попытке; обход — включить и снова выключить. Тот же метод вызывает деинсталлятор (`--remove-background-task`): там сбой безвреден (код выхода 1 игнорируется), но настройка остаётся включённой.
Файл: `src/core/background.ts` (метод `set`, ветка выключения).
Рекомендация: при выключении считать «задача не найдена» успехом и всё равно записать `enabled:false`; добавить тест с подставной командой. Побочный сценарий: если `background.json` потерян, а задача есть, `set(false)` возвращается рано и задача остаётся — выключение стоит выполнять, когда задача существует, независимо от файла.
Доказательство: `audit-evidence/20261016-independent/bg-repro.mts`.

#### N2 (P3). Чтение XLSX стало в 4–6 раз медленнее

Новый потоковый читатель (`src/core/table/xlsx-stream.ts`) экономит память (по прежнему аудиту — 147 МиБ на 1 млн строк), но 50 000 строк по 4 столбца читает за 3.2 с против 0.5 с у прежнего. Для разового импорта прайса это терпимо, для рабочих сценариев с несколькими файлами заметно. Рекомендация: профилировать разбор XML (`node --cpu-prof`), цель — не хуже 1.5 с на 50 000 строк.

#### N3 (P3). Документация отстаёт от кода

- `README.md` называет версию 0.2.0, а `package.json` и `brand.ts` — 0.3.0.
- `docs/KNOWN_LIMITATIONS.md`: «Сценарии работают, только пока программа запущена: она не служба Windows и не стартует сама». С 0.3.0 есть автозапуск при входе в Windows (`docs/BACKGROUND.md`); верно лишь то, что это не служба и не работает после выхода пользователя.
- `docs/FINAL_REPORT.md` описывает 0.2.0 (для своей даты верен), но читается как итог текущей версии.
Рекомендация: один раздел «Что изменилось в 0.3.0» и приведение номеров версий.

#### N4 (P3). В `release/` лежат несколько поколений сборок

Рядом лежат: мои 0.2.0 с `SHA256SUMS-0.2.0.txt`, каталог `verified-20261015-115138` (тоже 0.2.0, но другие размеры и хеши) и `commercial-0.3.0-20261015-174830` (0.3.0). Легко раздать не тот файл или сверить сумму не с тем списком. Рекомендация: один каталог «текущий выпуск» с суммами и описанием, остальное убрать или перенести в архив.

#### N5 (P3). `.vscode/sessions.json` в репозитории выполняет команды при открытии папки

Файл — шаблон расширения Terminal Keeper с `activateOnStartup: true` и `autoExecuteCommands: true`. Сейчас единственная команда — `echo hello`, но это канал, по которому изменение файла в репозитории запускает команды у каждого, кто открыл проект с этим расширением. Рекомендация: удалить из Git и добавить в `.gitignore`.

#### N6 (P3). Ошибки чтения в интерфейсе гасятся (подтверждает F135 прежнего аудита)

В `src` 25 вызовов `.catch(() => {})`: `Excel.tsx` — 7, `Transfer.tsx` — 6, `App.tsx` и `main.ts` — по 2, по одному в `Automation.tsx`, `WorkflowEditor.tsx`, `CompanyForm.tsx` и нескольких модулях ядра. В `Automation.tsx:42` сбой чтения списка сценариев выглядит как пустой список. Рекомендация: общий хук чтения с состоянием «ошибка + повтор».

#### N7 (P4). Системные программы запускаются по имени

`background.ts` вызывает `whoami.exe` и `schtasks.exe` без абсолютного пути; порядок поиска `CreateProcess` начинает с каталога приложения. Для пользовательской установки (`%LOCALAPPDATA%\Programs`) тот, кто может писать туда, и так может подменить сам EXE, поэтому риск минимальный; жёсткий путь `%SystemRoot%\System32\…` — дешёвое усиление.

#### N8 (P4). «Быстрый» режим опроса включается только переменными окружения

`src/core/workflow/timing.ts` ускоряет опрос (0.5 с вместо 15 с) при `STOREFLOW_TEST_DATA` + `STOREFLOW_TEST_FAST_POLL=1`, не проверяя, что программа запущена в режиме проверки; а подмена каталога данных в `main.ts` дополнительно требует `--verify` или неупакованной сборки. Влияние малое (нужен контроль над средой запуска), но правила стоит выровнять.

#### N9 (P4). PIN защищает окно, а не данные

PIN 4–12 цифр хранится как scrypt (N=16384, r=8, p=1, ≈40 мс). При доступе к `users.json` четырёхзначный PIN подбирается за секунды, а база не шифруется; программа сама это оговаривает («защита окна, не файлов»). Если защита данных нужна, нужны шифрование базы и более длинный PIN или парольная фраза.

#### N10 (P4). Совместимость входа Microsoft (не проверялось вживую)

Для Microsoft адрес возврата `http://localhost:<порт>/callback`, а сервер слушает только `127.0.0.1`. На машинах, где `localhost` сначала разрешается в `::1`, возможна задержка или отказ. Проверять на живом tenant; запасной вариант — слушать оба адреса.

#### N11 (P4). Права на запуск синхронизации через сценарий

Шаг сценария `cloudSync` запускает профиль синхронизации, настроенный владельцем (право `integrations`), а сценарии доступны менеджеру (право `automation`). Секреты менеджер не получает, но может запускать обмен, на который сам права не имеет. Если это нежелательно, шаг нужно ограничить правом `integrations`.

### 5. Подтверждённо хорошие стороны

- **Окна Electron:** `sandbox`, `contextIsolation`, без `nodeIntegration`, `webSecurity`, DevTools только в разработке, запрос любых разрешений отклоняется, новые окна и переходы запрещены, `webview` запрещён; окно печати PDF без JavaScript и без сети (кроме собственной страницы).
- **Политика содержимого** страницы: `default-src 'self'`, `connect-src 'none'`, `object-src 'none'`, `frame-src 'none'`, `base-uri 'none'`.
- **IPC:** проверяется отправитель (окно, кадр, адрес), права проверяются **до** разбора ввода, затем строгая схема; тест требует отнести каждое действие ровно к одному праву.
- **SQL:** запросы параметризованы; всего 12 мест с подстановкой текста в SQL, и везде подставляются константные фрагменты или значения из перечислений (например, `sort` — `z.enum(["name","price","sku"])`); путей внедрения не найдено.
- **Документы:** весь текст экранируется, логотип проверяется регулярным выражением при построении страницы (а не только при сохранении), поэтому вставка разметки в окно предпросмотра безопасна и подкреплена тестами.
- **Читатель XLSX:** объявленные размеры записей архива обеспечиваются самой библиотекой чтения, суммарное расширение ограничено 4 ГиБ, метаданные 4 МБ, записей не больше 10 000, зашифрованные книги отвергаются.
- **Секреты:** токены только в зашифрованном виде (DPAPI), OAuth на loopback с PKCE (S256), случайным `state` и сравнением за постоянное время, таймаутом 3 минуты и закрытием сервера; сетевой слой без перенаправлений, с лимитом ответа и таймаутом.
- **Приватность:** во всём коде жёстко заданы только адреса Google, Microsoft, Telegram и OpenAI (по настройкам пользователя); телеметрии, отчётов о сбоях и автообновления нет.
- **Подпись:** конфигурация `scripts/signing.cjs` «закрывается при ошибке»: в режиме `required` без сертификата сборка падает; допускается ровно один источник сертификата; хеш — SHA-256, отметка времени проверяется.
- **Гигиена кода:** `any` — 0, `@ts-ignore` — 0, `eslint-disable` — 0, `TODO` — 1 (осознанная настройка порогов).
- **Установка и удаление:** деинсталлятор сначала снимает собственную задачу планировщика, обработчик флага стоит до блокировки единственного экземпляра, поэтому не зависит от запущенной копии.

### 6. Что не проверялось

- Живые Google, OneDrive, Telegram и платная модель; промышленные CRM и POS.
- Чистые Windows 10 и 11 в виртуальной машине; три языка мастера; установка для всех пользователей; поведение SmartScreen и Smart App Control на скачанных файлах.
- Установщики текущего HEAD: **не пересобирались**, поэтому установка, обновление и удаление с исправлениями и скрипт `verify-release.ps1` на них не выполнялись (на этой машине стоит ваша установка 0.3.0, скрипт её не удаляет).
- Сон, выключение, перезагрузка и вход в Windows для фоновых заданий; работа без входа пользователя (не реализована).
- Доступность интерфейса (клавиатура, программы чтения экрана), качество украинского и английского текстов, длительная эксплуатация.
- Физические принтеры и сканеры.
- Реальный CI на GitHub: запуски были и все падали (см. поправку в журнале исправлений); исправления в репозиторий не отправлялись, поэтому утверждение «клон проходит тесты» подтверждено только локально.

### 7. Рекомендуемый порядок

1. Исправить N1 (небольшое изменение с тестом) и убрать N5.
2. Пересобрать установщики из текущего HEAD и пройти `scripts/verify-release.ps1` на чистой машине или в виртуальной машине (не на машине с вашей установкой).
3. С вашего разрешения отправить исправления в репозиторий и убедиться, что CI зелёный.
4. Решить вопрос подписи (сертификат) — главный барьер распространения.
5. Типизированная модель ячеек Excel (XLSX-01) и линейный движок или отдельный процесс для регулярных выражений.
6. Профилирование чтения XLSX (N2), приведение документации (N3) и каталога `release/` (N4) в порядок.

<!-- /REVIEW-2026-10-16 -->

<!-- CROSSCHECK-2026-10-16 -->
## Независимая перепроверка отчётов Codex и повторный аудит (16.10.2026, вечер)

**Важно прочитать первым.** В рабочей папке одновременно работали два агента. Состояние дерева на момент этой проверки:
зафиксированный `HEAD` = `27fc2d2` **плюс 31 незакоммиченный изменённый файл Codex** (ядро таблиц, `users.ts`, `excel.ts`, `main.ts`,
тесты, `package.json`, `scripts/verify-release.ps1` и др.), плюс его новые файлы (`test/audit-session.test.ts`, `test/audit-20261016.test.ts`,
`test/ui/audit-permissions.spec.ts`, `src/core/table/cell-values.ts`, `scripts/full-audit-report.mjs` …) и три его отчёта в корне
(`FINAL_QA_REPORT.md`, `FULL_AUDIT_REPORT.md`, `FUNCTION_TEST_MATRIX.md`). Я ничего из этого не коммитил, не откатывал и не удалял.
Мои материалы — только `audit-evidence/20261016-claude-verify/` и этот раздел. Каждый результат ниже помечен деревом:
**«чистый HEAD»** (экспорт `git archive HEAD` во временную папку, репозиторий не изменялся) или **«текущее»** (HEAD + правки Codex).
Выбранный вами режим: дождаться отчётов Codex и независимо перепроверить их утверждения на коде, а не по тексту.

### 1. Вывод

- **Контролируемый пилот на копиях данных — да. Массовая установка клиентам — нет.** Оценка по той же шкале, что в исходном аудите: **64/100** (было 53; раздел 8).
- **Исправления, без которых нельзя выпускать, есть только в рабочем дереве, а не в Git.** Чистый `HEAD` и удалённая ветка (`origin/feature/storeflow-expansion` = `ee5728e`) содержат все дефекты раздела 3. Сборка Codex (`C:\Users\artik\AppData\Local\Temp\StoreFlow-audit-final-20261016-3515e4d7`) сделана из рабочего дерева и исправления содержит.
- Из подтверждённых мной дефектов раздела 3 пять — потеря данных или обход прав; **два из них — недоработки моих собственных прежних исправлений** (`51ab3cf` RESTORE-01 и `2a9cb9e` N11), найденные только независимым проходом. Это главный довод в пользу независимого ревью каждого следующего исправления.
- Блокирующие проблемы (раздел 8): нет цифровой подписи; нет приёмки мастера установки, обновления и удаления на чистых Windows 10/11; исправления не в Git и CI на текущем коде не запускался (4 из 4 прежних запусков красные); живые интеграции не проверялись; на этой машине состояние установки несогласованно (раздел 4.3).
- Это экспертная оценка по выполненным проверкам. Отсутствие найденных ошибок не доказывает их отсутствия.

### 2. Проверка утверждений Codex

| # | Утверждение Codex (источник) | Мой вердикт | Как проверено (дерево) |
|---|---|---|---|
| 1 | Unit/integration 945 из 945 | **Подтверждено** | `vitest run` (текущее): 945/945. На чистом HEAD: 930 собственных тестов проходят + 9 тестов Codex (8 красных, 1 зелёный) — `unit.log`, `vitest.json` |
| 2 | typecheck и lint чисты | **Подтверждено** | `npm run typecheck`, `npm run lint` — exit 0 на HEAD+его файлах и на текущем |
| 3 | Electron E2E 83 из 83 на упакованном приложении | **Подтверждено** | Я сам запустил `npx playwright test` с `STOREFLOW_PACKAGED_EXE` на его `win-unpacked` EXE: 83 passed (2,9 мин), включая его `audit-permissions.spec.ts` — `ui-packaged-codex-build.log` (текущее) |
| 4 | SHA-256 Setup, Portable, unpacked EXE, MSI | **Подтверждено** | `Get-FileHash` совпал для всех четырёх (в том числе MSI `520BFD6A…`) |
| 5 | EXE/MSI не подписаны | **Подтверждено** | `Get-AuthenticodeSignature`: NotSigned у 7 артефактов (мои и его) — `signatures.json` |
| 6 | WiX smoke/ICE: exit 0, предупреждение ICE61 | **Подтверждено** | Повторил `smoke.exe` на копии его MSI: код 0, единственное предупреждение SMOK1076 (ICE61) — `msi-ice.log` |
| 7 | `npm audit`: 0 уязвимостей | **Подтверждено** | 0 из 592 пакетов (110 prod, 483 dev) — `npm-audit.log` |
| 8 | 7 семейств дефектов исправлены (в том числе S01 HIGH, S02 и S03 MEDIUM) | **Подтверждено для S01, S02; S03 — частично** | Свой скрипт `security-repro.mts` на чистом HEAD и на текущем: S01 и S02 воспроизводятся и закрыты; S03 даёт лишь скачок памяти, зависания нет (раздел 3). D01 и U01 я отдельно не воспроизводил — опираюсь на его зелёные тесты |
| 9 | Восемь красных регрессий `AUD16-*` — реальные дефекты | **Подтверждено** | Те же 8 красных у меня на чистом HEAD; собственные сценарии показали эффект **хуже описанного** (раздел 3). На текущем дереве все закрыты (`repros-current.log`, `users-failopen`) |
| 10 | Исполнялось 1725 из 3501 функций (49,27 %), statements 65,79 % | **Частично перепроверено** | Мой замер v8 по `src/core` + `src/shared`: statements 90,35 %, branches 82,88 %, functions 90,99 %, lines 92,22 % (`coverage.log`). Общий показатель по всему `src` с интерфейсом я не пересчитывал; низкий общий процент объясняется интерфейсом, который проверяется только E2E |
| 11 | XLSX 1 000 000 строк: 102 с, пик 314 МиБ | **Верно только для данных с повторами** | Мои замеры в отдельных процессах (раздел 4.1): 1 млн строк с повторами — 15,5 с, пик 130 МиБ; **270 тыс. уникальных строк — 165 с** (≈100 раз медленнее, чем 240 тыс. за 1,6 с) |
| 12 | Установка/обновление/удаление не тестировались | **Подтверждено, я тоже не выполнял** | Причины и факты о состоянии установки — раздел 4.3 |
| 13 | Удалённый CI после изменений не запускался | **Подтверждено** | `gh run list`: 4 запуска, все `failure`; последний отправленный коммит `ee5728e` |
| 14 | Нет подтверждённых незакрытых Critical/High | **Согласен в проверенном объёме** | С оговорками: исправления не в Git; остаются ограничения раздела 6 |
| 15 | Нагрузка (50 тыс. товаров, 20 тыс. продаж) | **Не подтверждено как сравнение скорости** | Мои 2 запуска дали 16–17 с на импорт 50 тыс. и 42 с на 20 тыс. продаж, **чистый HEAD в тех же условиях — те же 17,7 с и 42 с**: это нагрузка на машину (свободно 4,4 из 15,7 ГБ ОЗУ), а не регрессия кода. Цифры Codex (4,5 с и 27,7 с) получены в других условиях — сравнивать их нельзя |

### 3. Дефекты, подтверждённые мной на чистом HEAD (до правок Codex)

Оценка серьёзности — моя; в скобках — оценка Codex, если отличается. «Закрыт» значит: в текущем дереве воспроизведение больше не срабатывает (дерево не закоммичено).

| ID | Серьёзность | Что происходит на чистом HEAD | Моё воспроизведение | В текущем дереве |
|---|---|---|---|---|
| Разбиение переноса: коллизия имён групп | **P1** | Группы `Alpha`/`alpha`, `A/B`/`A\B`/`A_B` и значения с одинаковыми первыми 60 символами пишутся в один файл. **Отчёт переноса при этом показывает все выходы и все строки**, а на диске остаётся меньше: из 4 строк — 2, из 3 строк — 1 | `repros.mts` (сценарии 1 и 2) | Закрыт: отдельные файлы `… (2).csv`, 4 из 4 и 3 из 3 строк |
| Разбиение: производный путь = источнику | **P1** | Источник `result - A.csv` с столбцом «Заметка» перезаписывается новым результатом без ошибки и без копии; столбец и данные утеряны | `repros.mts` (сценарий 3) | Закрыт: ошибка «Нельзя перезаписать исходную таблицу», источник цел |
| Разбиение: существующие файлы | **P2** | Ранее созданный `result - A.csv` заменяется без резервной копии (копия делалась только без разбиения) | `repros.mts` (сценарий 4) | Закрыт: копия создаётся, откат читает список копий; пробный прогон (`dryRun`) по-прежнему ничего не создаёт (`dryrun-sideeffects.mts`) |
| AUD-S01 восстановление + локальный ID переноса | **P2** (Codex: HIGH) | Копия БД со строкой переноса с подменёнными путями и тем же ID, что у локального запуска, позволяет откатом **удалить файл** с известным содержимым. Пробел в моём исправлении RESTORE-01 (`51ab3cf`): проверялся ID, а пути брались из восстановленной строки | `security-repro.mts`: «откат ВЫПОЛНЕН», файл-жертва удалён | Закрыт: после `restore` реестр локальных переносов обнуляется |
| AUD-S02 импорт сценария в обход права `integrations` | **P2** | Менеджер (нет права `integrations`) импортирует сценарий с шагом `cloudSync`: проверялся только пустой ввод `workflowImport`. Пробел в моём исправлении N11 (`2a9cb9e`) | `security-repro.mts`: «импорт ВЫПОЛНЕН», сценарий в базе | Закрыт: права проверяются по содержимому разобранного файла; доверенные права передаются из main в worker; `authorize` повторяется после системного диалога |
| AUD-S03 XLSB с гигантским объединением | **P3** (Codex: MEDIUM) | Объединение на 2 млн строк разворачивается в миллионы записей: +127 МБ памяти за 228 мс. **Зависание или нехватку памяти я не воспроизвёл**: объединение на весь лист (1 048 575 × 16 383) отклоняется за 135 мс | `security-repro.mts`, `xlsb-worst.mts` | Закрыт: лимит 50 000 строк и 100 столбцов, отказ за 61–70 мс |
| Авторизация: нечитаемый `users.json` | **P3** | Только повреждённое содержимое закрывало вход; **любая ошибка чтения** (`EISDIR`, `EACCES`, временный `EBUSY`) трактовалась как «пользователей нет», защита выключалась | `users-failopen.mts` (4 состояния файла) | Закрыт: только `ENOENT` означает первый запуск |
| Заголовки: дубли после переименования | **P2** | `['Price','Price','Price (2)']` → `['Price','Price (2)','Price (2)']`: два столбца с одним именем, данные по имени теряются | `repros.mts` | Закрыт: `['Price','Price (3)','Price (2)']` |
| Типы XLSX: экспорт модуля «Excel» | **P3** | У `ExcelService.write` собственный писатель: всё пишется строкой; моя типизация (`typedXlsxCell`, коммит `349516d`) подключена только к `writeTableFile`. Формулировка «AUDIT-XLSX-01 исправлено частично» в журнале была шире фактического охвата | тест `AUD16-TYPES-UI` красный на HEAD | Закрыт: «родные» значения хранятся рядом со строкой и используются, пока текст ячейки не изменён |
| Типы XLSX: текст, похожий на число | **P3** | Текст `12.5` превращался в число, `true` — в логическое `TRUE` (меняется регистр) | `repros.mts` (сценарий 6) | Закрыт: текст остаётся текстом |
| AUD-D01 (потеря типа при очистке) и AUD-U01 (устаревший `journalId`) | P3 | Описаны Codex | **Не воспроизводились мной отдельно** | Его тесты зелёные; E2E зелёный |

### 4. Что я нашёл сверх отчётов Codex

**4.1. Обрыв производительности чтения XLSX (P2).** Общие строки книги до 500 тыс. держатся в памяти, больше — переходят на дисковый индекс SQLite (моя доработка N2). Чистый замер в отдельных процессах:

| Файл | Время чтения | Скорость | Пик ОЗУ |
|---|---:|---:|---:|
| 100 тыс. строк, уникальные SKU и названия | 0,7 с | 141 тыс. строк/с | 170 МиБ |
| 240 тыс. строк, уникальные (480 тыс. строк текста) | 1,6 с | 150 тыс. строк/с | 242 МиБ |
| **270 тыс. строк, уникальные (540 тыс. строк текста)** | **165 с** | **1,6 тыс. строк/с** | 280 МиБ |
| 600 тыс. строк, уникальные (замер в одном процессе с генератором, память не показательна) | 402 с | 1,5 тыс. строк/с | — |
| 1 млн строк, 1 000 разных значений | 15,5 с | 65 тыс. строк/с | 130 МиБ |

Память остаётся ограниченной, но на каталоге с уникальными артикулами и названиями (уже около 250 тыс. товаров) чтение становится в 100 раз медленнее — порядка 300 мкс на ячейку вместо расчётных 28. Для типичного магазина (десятки тысяч позиций) это не проявляется. Файлы: `src/core/table/xlsx-stream.ts` (память/диск), измерения — `xlsx-bench.log`.

**4.2. Мои прежние записи, которые оказались неверными.** (а) «CI ни разу не запускался» — неверно, он запускался 4 раза и падал (исправлено коммитом `27fc2d2`). (б) «Проверка ICE недоступна по политике системы» — неверно: WiX `smoke.exe` работает, ICE проходит. (в) RESTORE-01 и N11 помечены «исправлено» при реальных пробелах (раздел 3). (г) «Типы XLSX исправлены частично» — охват уже, чем сказано.

**4.3. Несогласованное состояние установки на этой машине (P2, причина не установлена).** Каталог `D:\Program Files (x86)\StoreFlow Business Manager\` (NSIS-установка 0.3.0 от 15.10 18:39, есть `Uninstall StoreFlow Business Manager.exe`, ярлыки «Пуск» и «Рабочий стол» указывают на него) существует, но **записи в «Установка и удаление» нет ни в `HKCU`, ни в `HKLM` (в том числе `WOW6432Node`)**; Windows Installer продукта с таким именем тоже не показывает. В журнале `MsiInstaller` есть установка MSI 0.3.0.0 сегодня в 02:32:24 (след проверок Codex) без записанного удаления. Кто и когда удалил запись, установить не удалось: приложение сейчас нельзя удалить штатно через «Приложения». Поэтому мастер установки я не запускал (`verify-release.ps1` перезаписал бы ваши ярлыки с теми же именами).

**4.4. Smart App Control блокирует отдельные сборки, а не папки.** Мой `win-unpacked` EXE (SHA-256 `0DFA67BD…`) и его копия в другой папке заблокированы («An Application Control policy has blocked this file»), а EXE сборки Codex (`D91D564A…`) запускается. Настройки Windows не менялись. Для пользователей это означает: любая новая неподписанная сборка может не запуститься на машине с включённым SAC; решение — подпись.

**4.5. Воспроизводимость сборки.** Распакованный EXE из одного и того же `dist` в двух независимых сборках (моей в 02:12 и Codex в 02:30) имеет **одинаковый SHA-256** `0DFA67BD…`. Setup и Portable различаются (штампы NSIS) — как и ожидалось.

**4.6. Обход всех кнопок интерфейса (чистое дерево, до правок Codex; `button-crawl.mjs`).** 18 разделов, демо-данные в одноразовой папке, системные диалоги подменены. **674 нажатия** (503 на странице и 171 внутри открывшихся окон): 285 вызвали действия ядра, 190 изменили только интерфейс, 7 остановлены встроенной проверкой формы, 0 технических текстов ошибок (`SQLITE`, `TypeError`, `undefined`…), 0 ошибок консоли, 0 сбоев обхода, 0 неуспешных вызовов ядра. 11 «без эффекта»: 6 — уже выбранные вкладки (`aria-selected=true`), 5 — кнопка периода «За всё время» (период по умолчанию). Ещё 181 нажатие не выполнено из-за сдвига строк списка после архивирования первой записи (одинаковые кнопки «Изменить»/«Архивировать» у остальных строк). Обход вызвал 52 из 163 действий, доступных из интерфейса; остальные требуют многошаговых сценариев и покрываются E2E и unit-тестами. После правок Codex обход не повторялся (в интерфейсе изменены только `Documents.tsx` и `DataTools.tsx`; E2E 83/83 зелёный).

**4.7. Мелкие замечания.** (а) Кнопки периода («За всё время», «Сегодня», «30 дней»…) не показывают выбранное состояние ни визуально, ни для программ чтения экрана (`src/renderer/App.tsx`, блок `.period`) — P3. (б) Нет проверки минимальной версии Windows: MSI допускает установку с `VersionNT >= 601` (Windows 7), в NSIS проверки нет, README версии ОС не называет, а Electron 44 по документации Electron Windows 7/8 не поддерживает (на этих системах не проверялось) — P3. (в) У MSI нет окон мастера (таблицы `Dialog`, `Control`, `CheckBox` отсутствуют): ярлык рабочего стола создаётся всегда, выбора языка нет — требование «флажок ярлыка» выполняет только NSIS. (г) `humanizeDbError`: слой `Service` по-прежнему отдаёт сырые тексты SQLite, перевод стоит в `main.ts` и журнале сценариев. (д) Вшитые русские значения по умолчанию в конструкторе операций. (е) В `package.json` Codex добавил только `@vitest/coverage-v8` (devDependency, +148 строк в lock-файле); `npm audit` по-прежнему чист.

### 5. Сводка выполненных проверок (эта перепроверка)

| Проверка | Результат | Дерево |
|---|---|---|
| `npm run typecheck`, `npm run lint` | пройдено | HEAD+файлы Codex; текущее |
| Unit/integration (`vitest run`) | **945 пройдено, 0 провалено** | текущее |
| Unit на чистом HEAD | 930 пройдено; 8 из 9 тестов Codex красные (ожидаемо: они фиксируют дефекты) | чистый HEAD |
| E2E упакованное приложение Codex | **83 пройдено, 0 провалено** | его сборка (текущее) |
| E2E сборка из исходников | 81 пройдено из 81 (до правок Codex) | HEAD `f3f696e` |
| Фаззинг: учёт 9 000 операций; действия IPC 19 680 вызовов; форматы 3 600 вариантов; формулы 40 000 | проблем 0 во всех четырёх | текущее (на HEAD — те же числа) |
| Обход кнопок | 674 нажатия, 0 технических ошибок | чистое дерево |
| Воспроизведение дефектов | 8 красных `AUD16-*` + S01, S02 подтверждены на HEAD; S03 — частично | чистый HEAD / текущее |
| `npm audit` | 0 уязвимостей | текущее |
| Покрытие v8 (`src/core`, `src/shared`) | 90,35 % statements, 92,22 % lines | текущее |
| Подписи Authenticode | NotSigned у всех 7 артефактов | — |
| WiX ICE (`smoke.exe`) | exit 0, предупреждение ICE61 | MSI Codex |
| Smoke (`--smoke`, временная база) | EXE и Portable Codex — успешно; мой Portable — успешно; мой unpacked EXE — **заблокирован Windows** | — |
| Нагрузка (2 запуска + A/B с HEAD) | сравнение невозможно из-за нагрузки машины (раздел 2, п. 15) | текущее / HEAD |
| Рабочая БД пользователя | SHA-256 `C6EFA571…` не менялся на протяжении проверок | — |

**Не выполнено или невозможно здесь:** установка, обновление и удаление мастером NSIS и MSI; три языка мастера; чистые Windows 10/11 (виртуальных машин нет); поведение после выхода из Windows, перезагрузки и сна; запуск фонового задания до входа пользователя; живые Google Sheets, OneDrive, Telegram, платная AI-модель, CRM, POS; физические принтеры и сканеры; проверка программой чтения экрана; зелёный запуск CI на текущем коде (нужен `push`, который запрещён правилами проекта).

### 6. Матрица функций (155 функций исходного аудита, с поправками на 16.10)

Исходная матрица (15.10): ✅ 110, 🟡 20, ❌ 14, ⚪ 11. Изменения с тех пор, подтверждённые тестами: ❌→✅ F026 (поиск по партии/серии); 🟡→✅ F073 (даты Excel), F087 (откат после restore — с S01), F117, F118 (workflow и восстановление), F131 (целостность партий); ❌→🟡 F092 (пагинация Graph; delta и загрузка по частям остаются), F153 (CI: добавлены шаги, не запускались).

| Статус | Было | Стало |
|---|---:|---:|
| ✅ Реализовано и проверено | 110 | **116** |
| 🟡 Реализовано частично | 20 | **17** |
| ❌ Отсутствует или не работает | 14 | **11** |
| ⚪ Реализовано, не удалось протестировать | 11 | **11** |

Оставшиеся ❌: формулы Excel (F070, F071), готовые CRM и POS (F096, F097), входящий сервер и входящие команды Telegram (F102, F104), работа после завершения процесса, после выхода из Windows и до входа (F122–F124), MSI без флажка и языков (F147), подпись (F149). Это счёт по матрице, а не проверка каждой строки заново: статусы строк, которые я не менял, взяты из исходного аудита и перепроверены только в части, покрытой тестами из раздела 5.

### 7. Фоновая работа (раздел 3.4 задания)

| Состояние | Поддерживается? | Основание |
|---|---|---|
| Окно закрыто, процесс продолжает работать | Да | фоновый режим `--background`, UI-сценарии «background», `docs/BACKGROUND.md` |
| Процесс полностью завершён | Нет | отдельной службы нет |
| Пользователь вышел из Windows | Нет | задание «Планировщика» запускается при входе |
| Компьютер перезагружен | Да, после входа пользователя | задание при входе; реальная перезагрузка не проверялась |
| Windows запущена, вход ещё не выполнен | Нет | нужна служба Windows (отдельная архитектура) |

### 8. Оценка готовности (шкала исходного аудита, 100 баллов)

| Критерий | Вес | Было | Стало | Основание |
|---|---:|---:|---:|---|
| Основные пользовательские операции | 25 | 22 | **23** | 945 unit, 83 E2E, 674 нажатия без технических ошибок; найденные дефекты переноса и заголовков закрыты; минус: формулы Excel, редактор больших книг, обрыв чтения XLSX |
| Сохранность, безопасность и восстановление | 25 | 12 | **18** | restore, гонки, regex, целостность партий, S01–S03 закрыты; минус: исправления не в Git, два прежних «исправлено» оказались неполными, PIN защищает окно, а не файл, база не шифруется, перенос нескольких файлов не атомарен |
| Доставка и совместимость | 20 | 6 | **8** | ICE проверена, сборка воспроизводима, 83 E2E на упакованном; минус: нет подписи, ничего не проверено на чистой ОС, мастер/обновление/удаление не проверены, MSI без интерфейса, аномалия регистрации, нет проверки версии ОС |
| Интеграции и фон | 15 | 8 | **9** | пагинация Graph; живые сервисы не проверялись, фон только при входе |
| Воспроизводимость и release CI | 15 | 5 | **6** | локальные сборки воспроизводимы, сильный локальный набор; минус: удалённый CI 4 из 4 красный, на текущем коде не запускался, правки не в Git |
| **Итого** | **100** | **53** | **64** | |

Для контролируемого пилота на копиях данных (с резервными копиями и без установки на чужие компьютеры) программа пригодна. **Блокеры массового распространения:** B1 — нет цифровой подписи; B2 — нет приёмки мастера установки, обновления и удаления на чистых Windows 10/11; B3 — исправления не в Git и нет зелёного CI на текущем коде; B4 — заявленные интеграции не проверены вживую; B5 — несогласованная регистрация установки (раздел 4.3). Важное, но не блокирующее: обрыв чтения XLSX (4.1), база без шифрования.

### 9. План исправлений

| Приоритет | Что сделать | Файлы | Как проверить |
|---|---|---|---|
| **P0** | Просмотреть и закоммитить правки Codex (31 файл + новые тесты и скрипты), чтобы исправления разделов 3 попали в Git; решить вопрос о `push` и получить **зелёный** CI на текущем коде | вся рабочая копия; `.github/workflows/build-windows.yml` | `git status` чисто; `npm test` 945/945; `gh run list` — успех |
| **P0** | Получить сертификат подписи кода, подписать EXE, Setup, Portable, MSI | `scripts/signing.cjs`, `electron-builder.cjs` | `Get-AuthenticodeSignature` — Valid, есть метка времени |
| **P1** | Приёмка на чистых Windows 10 и 11 (ВМ): мастер на RU/UK/EN, флажок ярлыка вкл/выкл, обновление поверх 0.1.0 и 0.2.0, удаление с вопросом о данных, MSI | `scripts/verify-release.ps1`, `scripts/installer-gui-test.ps1`, `build/installer.nsh` | отчёт скрипта по всем пунктам; скриншоты мастера |
| **P1** | Выяснить аномалию регистрации (4.3): воспроизвести установку NSIS в ВМ и проверить ключ «Установка и удаление» до и после запуска тестов установщика/MSI | `build/installer.nsh`, `scripts/installer-gui-test.ps1` | ключ существует после установки и пропадает только после удаления |
| **P1** | Устранить обрыв чтения XLSX: заменить поячеечные запросы к SQLite пакетным/кэшируемым доступом или поднять лимит памяти разумным бюджетом | `src/core/table/xlsx-stream.ts` | тест на 300 тыс. уникальных строк ≤ 5 с (сейчас 165 с); `xlsx-bench.log` |
| **P2** | Живые приёмки: тестовые аккаунты Google, Microsoft, Telegram; реализовать загрузку по частям и delta в OneDrive | `src/core/connections/*` | сценарии с реальными аккаунтами |
| **P2** | MSI: добавить интерфейс с флажком ярлыка и языками или явно описать ограничение; условие запуска `VersionNT >= 1000`; проверка версии ОС в NSIS и строка о поддерживаемых системах в README | `electron-builder.cjs`, `build/installer.nsh`, `README.md` | `Property`/`LaunchCondition` в MSI; установка на Windows 8.1 отклоняется |
| **P2** | Решение по защите данных: шифрование базы или явное предупреждение; перенос нескольких файлов — единая транзакция или подтверждаемое частичное завершение | `src/core/database.ts`, `src/core/table/transfer.ts` | тест на сбой посреди переноса |
| **P3** | Показать выбранный период (`aria-pressed` и стиль); перенос `humanizeDbError` на границу `Service`; перевод значений по умолчанию в конструкторе операций; дальнейшая проверка форм на подмену ответа при сбое чтения | `src/renderer/App.tsx`, `src/core/service.ts`, `src/renderer/OpBuilder.tsx` | сканер доступности, тест `errors.test.ts` |

### 10. Артефакты этой перепроверки

Папка `audit-evidence/20261016-claude-verify/`: `REPORT.md` (этот раздел), скрипты `repros.mts`, `security-repro.mts`, `users-failopen.mts`, `xlsb-worst.mts`, `dryrun-sideeffects.mts`, `button-crawl.mjs`, `noeffect-probe.mjs`, `xlsx-gen.mts`, `xlsx-read.mts` и их журналы (`*.log`, `button-crawl.json`, `vitest.json`, `signatures.json`, `msi-ice.log`, `ui-packaged-codex-build.log`, `coverage.log`, `load*.log`). Экспорт чистого HEAD делался во временную папку и удалён.

<!-- /CROSSCHECK-2026-10-16 -->

<!-- FUNCTIONS-2026-10-18 -->
## Проверка работоспособности всех функций 0.4.2 и исправления (18.10.2026)

Полный отчёт с таблицей причин, файлов, тестов, остающихся проблем и оценкой готовности — `audit-evidence/20261018-claude-audit/REPORT.md`. Здесь — краткое содержание.

**Состояние дерева.** `HEAD` = `1c1edc2` плюс незакоммиченная работа Codex (версия 0.4.2) плюс мои правки ниже: 115 изменённых и 125 новых путей по `git status`. Ничего не коммитилось и не отправлялось; рабочая база пользователя не открывалась (SHA-256 до и после одинаков).

**Результат.** Найдено и исправлено 16 функциональных дефектов. Модульные тесты 1225 из 1225 (0 упало, 0 пропущено); интерфейсные тесты 105 из 105 на обычной сборке и 105 из 105 на упакованном EXE (0 упало, 0 пропущено); типы и линтер чисты; обход 754 нажатий кнопок в 18 разделах без технических ошибок и ошибок консоли; 233 числовые проверки учёта, главного экрана, отчётов и аналитики сошлись с независимой моделью. NSIS-установщик и portable собраны (без подписи); упакованный EXE проходит `--smoke`. **Установщик не устанавливался и не проверялся на чистой системе.**

| № | Сер. | Дефект | Исправление |
|---|---|---|---|
| F1 | P1 | Перемещение «в пути» исчезало из списка получения после 200 новых документов или при выбранном периоде | В снимок включаются все неполученные перемещения (`Service.recentDocuments`) |
| F2 | P2 | Поиск не действовал на «Склады и остатки»; свыше 1000 строк остатков хвост терялся молча | Поиск по названию/артикулу/штрихкоду; предупреждение об обрезке (RU/UK/EN) |
| F3 | P1 | Торговый модуль: после исключения строк нельзя было сохранить исходную книгу с формулами | Сравнение по номерам строк (`exportOriginal`); **меняет задуманное Codex поведение** — тест и `docs/TRADING.md` обновлены |
| F4 | P2 | Язык выражений отвергал более трёх вложенных функций/скобок | Предел 600 уровней грамматики ≈ 65 вложенных уровней |
| F5 | P1 | «Неликвид»: 48 с на 30 000 продаж | Агрегация одним проходом: 0,9 с (3,7 с на 100 000 продаж) |
| F6 | P2 | Закупки в отчётах и «Финансах» группировались по дню/месяцу UTC | Местное время, как у продаж |
| F7 | P2 | `MOD(-7;3)` = −1, в Excel 2 | Остаток со знаком делителя |
| F8 | P2 | Проверка формул Excel: целые столбцы/строки, ИСТИНА/ЛОЖЬ, русские функции | Исправлено, 58 проверок формул |
| F9 | P2 | Один плохой шаблон торговых правил скрывал все | Негодные шаблоны пропускаются |
| F10 | P3 | XML: непостоянные имена столбцов для повторяющегося элемента | Двухпроходное именование |
| F11 | P2 | Списки названий шли в двоичном порядке («Яблоко» раньше «абрикоса», «Ёлка»/«Єнот»/«Ґанок» не на местах, «Товар 10» раньше «Товар 2») | Ключ сортировки `storeflow_sortkey` (`src/core/text-order.ts`): без учёта регистра, латиница → кириллица по единому русско-украинскому алфавиту, числа по значению; применён во всех списках названий |
| F12 | P2 | Поиск различал «е» и «ё», пробелы по краям запроса мешали | Единый `src/shared/search-fold.ts` для каталога, остатков, отчётов, закупок, партий, `/stock` Telegram и фильтров торгового модуля; охранный тест против второго построителя |
| F13 | P2 | Ctrl+F и Ctrl+R не работали на русской/украинской раскладке | Распознавание по положению клавиши (`event.code`); проверено доверенными событиями CDP в настоящем Electron |
| F14 | P1/P2 | CSV с «;» писал дроби с точкой, русский Excel читал их как дату или текст | Настройка `csvDecimal` (авто/запятая/точка), в «Настройках» на RU/UK/EN; **по умолчанию CSV с «;» теперь с запятой**; экспорт и повторный импорт проверены |
| F15 | P2 | `.tsv` из конструктора переноса получал разделитель «;» | TSV всегда с табуляцией |
| F16 | P3 | При испорченной базе — «file is not a database» | Понятное сообщение: причина, число и самая свежая копия в `backups`, файл не изменён и не удалён |

**Замечания без правки (O1–O20 в `REPORT.md`):** обновление главного экрана «за всё время» на 100 000 продаж занимает 2,1 с; даты Excel выгружаются как ISO-строки; шаблон `dd.mm.yyyy` в `FORMATDATE` не поддерживается; отчёт «Перемещения» без магазина-получателя; один случай зависания полного обхода кнопок в разделе «Продажи» (не воспроизведён); открытый `TODO(human)` с порогами нечёткого сопоставления; всё в рабочем дереве без коммита.

**Не проверено и не могло быть проверено здесь:** установка на чистые Windows 10/11, подпись кода, живые Google/OneDrive/Telegram, удалённый CI, окно ошибки запуска в настоящем Electron (родное диалоговое окно; проверен только текст).

Журналы: `audit-evidence/20261018-claude-audit/` (`unit-final.log`, `e2e-after-fixes4.log`, `e2e-packaged.log`, `probe-logs-final2.txt`, `button-crawl3-merged.json`, `electron-builder.log`, пробы `*.mts`).
<!-- /FUNCTIONS-2026-10-18 -->

<!-- REMEDIATION-2026-10-19 -->
## Устранение замечаний двух аудитов (19.10.2026)

Полные материалы — папка `audit-remediation-results/`: `01-ISSUES-MATRIX.md` (единая матрица замечаний обоих аудитов и новых находок), `02-FIXES.md`, `03-TEST-RESULTS.md`, `04-REMAINING-ISSUES.md`, `05-FINAL-READINESS.md`. Здесь — краткое содержание.

**Состояние дерева.** `HEAD` = `1c1edc2` плюс незакоммиченная работа Codex 0.4.x и мои правки 18.10 и 19.10. Ничего не коммитилось и не отправлялось; рабочая база пользователя не открывалась (SHA-256 `561badf6…1f519` до и после).

**Что проверено и что найдено.** Оба аудита сверены с кодом по каждой строке. Все 11 независимых проб аудита готовности теперь проходят (было 7 из 11), 72 проверки выражений и очистки проходят. Найдено и исправлено восемь новых дефектов и закрыты пять пунктов прежних наблюдений:

| № | Что | Исправление |
|---|---|---|
| D-1 | Условие «=», «из списка» на артикулах считало «7», «007», «07», «7.0» одним значением — перемещение и перенос по артикулу захватывали чужие товары | Коды с ведущим нулём сравниваются как текст (`src/core/table/rules.ts`) |
| D-2 | Числа Excel с двоичной погрешностью (10.000000000000002) блокировали расчёт торговых таблиц | 15 значащих цифр, как в Excel |
| D-3 | Точку с грузом «в пути» можно было отключить, груз застревал | Отключение отклоняется, сообщение при получении объясняет причину |
| D-4 | Список перемещений «в пути» резался на 500 | До 5 000, давние первыми |
| D-5 | Выгрузка торговых таблиц в CSV не следовала настройкам CSV | Настройки и числа как числа |
| D-6 | Цена «100-120» из прайса становилась 100120, «12 шт 45,00» — 1245 | Одно число в ячейке, иначе ошибка строки |
| D-7 | Столбцы типа «число» в конструкторе писались с точкой | Следуют десятичному знаку настройки |
| D-8 | Книга, открытая в Excel, и отсутствующий файл назывались «повреждёнными»; при записи — сырой английский текст | Понятные сообщения по кодам ошибок файлов |
| O2 | Даты Excel превращались в ISO-текст после открытия и сохранения | Неизменённая дата пишется датой в своём формате |
| O3 | `FORMATDATE("dd.mm.yyyy")` давал «dd.00.yyyy» | Шаблоны Excel и русские |
| O5 | Отчёт «Перемещения» без получателя | Столбец «Получатель», входящие для выбранной точки |
| O1 | Главный экран пересчитывался при каждом нажатии клавиши в поиске | Кэш показателей, сбрасывается любой записью |

**Проверки.** Модульные тесты 1351 из 1351 (было 1225; 126 новых), типы и линтер чисты; интерфейс — см. `03-TEST-RESULTS.md`; обход 754 кнопок в 18 разделах без технических ошибок и ошибок консоли; независимая числовая модель 233 из 233; фаззинг учёта 9 000 операций и планировщика перемещений 4 000 итераций (92 030 сверок условий) без нарушений.

**Не выполнено и не засчитано:** установка на чистые Windows 10/11, подпись кода, живые Google/OneDrive/Telegram, удалённый CI (push запрещён), установка MSI. Оценка готовности — в `05-FINAL-READINESS.md`.
<!-- /REMEDIATION-2026-10-19 -->

<!-- REMEDIATION-2026-10-19-PASS2 -->
## Устранение замечаний, проход 2 (19.10.2026)

Материалы — папка `audit-evidence/20261019-pass2-remediation/`: `01-MATRIX.md` (рабочая матрица), `02-FIXES.md`, `03-VERIFICATION.md`, `04-OWNER-DECISIONS.md` (десять вопросов владельцу с примерами на малых данных), `05-BLOCKERS-AND-MISSING-FEATURES.md`, `06-READINESS.md`, `PROGRESS.md`, `evidence/` (пробы, журналы, скрипты повторения). Здесь — краткое содержание.

**Состояние дерева.** Версия 0.4.2, `HEAD 43c7e91` («patch 0.4.2», закоммичен и отправлен владельцем) плюс моя незакоммиченная работа: 66 отслеживаемых файлов, 20 новых файлов кода и тестов и папка доказательств. Я ничего не коммитил, не отправлял, не сливал и не откатывал. Рабочая база пользователя не открывалась (SHA-256 `561badf6…f519` до и после; рядом нет WAL/SHM), рабочая установка не затрагивалась.

**Исправлено и проверено (14 пунктов).**

| № | Что было | Исправление |
|---|---|---|
| D-9 | Таблица из облака, сохранённая как `.csv`/`.tsv`, писалась не с настройками CSV (8 расхождений из 13) | Служебное действие, доступное только основному процессу, читает настройки перед записью; `.xlsx` и бинарные файлы не затронуты |
| N-1 | Регулярное выражение по ячейке длиннее 2 000 знаков искало только в первых 2 000, а «НЕ совпадает» включало совпавшие строки | Значение не обрезается; длинное идёт под таймер 250 мс |
| N-4…N-7 | Продажи, журнал операций, резервы, журнал документов, заказы, журналы запусков молча скрывали записи сверх предела; давний резерв нельзя было снять | Итоги в снимке, «Показаны последние N из M», «Показать ещё», называется предел |
| N-8 | Печатные документы молча резались на 20 000 строках | Подпись об обрезке на языке документа |
| N-9 | При повреждённой базе после окна ошибки программа оставалась открытой, потом 30 с невидимый процесс | Выход с кодом 1 после окна ошибки (проверено и в настоящем окне Windows) |
| N-10 | В каждом сообщении об ошибке — «Error invoking remote method…» | Очистка в `preload`, общая `errorText` |
| N-11 | Сообщения Telegram (4 000) и уведомления (200/1 000) обрезались молча | Пометка «сообщение сокращено» |
| N-3, N-12 | Английские заголовки не сопоставлялись; в 6 видах уровень заголовка прыгал с h1 на h3 | Английские синонимы; h3 → h2 |
| O1, F092 | Первый расчёт на 100 000 продаж 4,4 с; скачивание файла OneDrive больше 8 МБ не работало | 0,93 с (одна свёртка позиций); предел 200 МиБ с понятным отказом |

Без изменения кода закреплены тестами O8 (формулы `LET`, `LAMBDA`, `INDIRECT`… не объявляются «совместимыми») и O12 (три кнопки, которых обход не мог нажать); не воспроизведены O13 (зависание обхода в «Продажах», 6 попыток) и AUDIT-REGEX-01 (таймер действительно прерывает выполнение); AUD-04 (стенд на 1 000 000 строк) выполнен на текущем коде. Моя собственная ошибка в N-4 (подпись «Продажи» считала документы всех видов) найдена при просмотре diff и исправлена с тестом на смешанных данных.

**Проверки на итоговом коде.** `typecheck` и `lint` чисты; модульные тесты 1 489 из 1 489 (96 файлов, было 1 351); сквозные тесты в настоящем Electron 122 из 122 (обычная сборка) и 120 + 2 пропуска по причине (упакованный EXE); новые тесты подтверждены мутациями (временная поломка → красный тест → возврат → сверка SHA-256 файла); пробы на настоящих классах и в настоящем окне Windows; жёсткое завершение процесса (продажи ×10, запись результата переноса ×12); NSIS, portable, MSI собраны заново, `verify-package`, `--smoke` и упакованный набор пройдены; механика установки/обновления/удаления на тестовой идентичности — NSIS 49/49, MSI 25/25; чистый экспорт как замена удалённого CI: на `HEAD 43c7e91` (то, что получит CI) и на рабочем дереве весь ход `build-windows.yml` повторён в чистом экспорте (`npm ci` по lock-файлу, пустой репозиторий с тем же `origin`): typecheck, lint, модульные тесты (1 351 и 1 489), сквозные (106 и 122), `npm audit` (0 уязвимостей), `build:win`, `verify-package`, упакованные тесты (106 и 120 + 2 пропуска), MSI с проверкой WiX — всё прошло; единственный сбой (нет `latest.yml` в экспорте без `.git`) объяснён средой и снят повтором. Шаг установки боевой идентичности (`verify-release.ps1`) намеренно не выполнялся. Сборка из экспорта даёт тот же `app.asar` и тот же `StoreFlow Business Manager.exe`, что сборка в рабочей папке.

**Оценка готовности: 72 из 100** (было 69) по той же пятикритериальной шкале. Рост — только за проверенное: сохранность +1, интеграции +0,5 (локально), воспроизводимость +1,5. Основные операции (24) и доставка (10,5) не повышены. Дополнительно: надёжность локального ядра ≈ 90, готовность к ограниченному тестированию ≈ 85, к коммерческому распространению ≈ 40 (блокируют внешние причины). Подробности — `06-READINESS.md`.

**Не выполнено и не засчитано:** подпись кода; чистые Windows 10/11, интерактивный мастер, три языка, установка для всех пользователей; живые Google/OneDrive/Telegram; результат удалённого CI; потеря питания и отказ диска; экранный диктор. Отсутствующие функции (пересчёт формул Excel, адаптеры CRM/POS, входящий REST, фон после выхода из Windows, адресные места хранения, прямое проведение плана торговых таблиц, D-10) и десять решений владельца — в `05-BLOCKERS-AND-MISSING-FEATURES.md` и `04-OWNER-DECISIONS.md`.
<!-- /REMEDIATION-2026-10-19-PASS2 -->

<!-- REMEDIATION-2026-10-20-PASS3 -->
## Исправления и улучшения, проход 3 (20.10.2026)

Материалы — папка `audit-evidence/20261020-pass3-fixes/`: `REPORT.md` (итог), `PROGRESS.md` (ход работы), `evidence/` (пробы, журналы, сценарии повторения). Версия 0.4.2, `HEAD 43c7e91` + незакоммиченная работа проходов 2 и 3; коммитов и push нет, рабочая база (SHA-256 `561badf6…f519`) и рабочая установка не затрагивались.

**Сделано (11 пунктов, все с тестами или пробами и мутациями).**

| № | Было | Стало |
|---|---|---|
| 1 | После аварийной остановки посреди записи в папке пользователя навсегда оставались `….<uuid>.tmp` и `.<uuid>.staged…` | `src/core/table/stale-temps.ts`: свои следы старше часа убираются при следующей записи в ту же папку; чужие и свежие файлы не трогаются |
| 2 | Перенос больших таблиц медленнее, чем 16.10 (+10…39 %) | Быстрый путь разбора чисел и кэш шаблона даты: 300 000 строк, копирование 8,3 → 5,9 с, результат побайтово прежний (сверка на 3 млн случайных строк) |
| 3 | UI-тесты и `smoke.mjs` перезаписывали отслеживаемые снимки экрана | Снимки по умолчанию — в `test-results/`; обновление — `STOREFLOW_UPDATE_SCREENSHOTS=1` |
| 4, 5 | Мёртвый код (O10); файл-мусор в корне | Удалены `readXlsxSheets`, `assertWorkbookBytes`, `toJsonText` и файл-мусор |
| 6 | Зависимости | Проверены и сознательно не обновлены (все обновления моложе двух недель); `npm audit` — 0 |
| 7 | CI без ограничения прав | `permissions: contents: read`, отмена устаревшего запуска ветки |
| 8 | **O7:** сообщения ядра по-русски при украинском и английском интерфейсе | Каталог 552 переводов, перевод при показе; тест полноты каталога |
| 9 | **F119:** из горячих клавиш были только Ctrl+F и Ctrl+R | Ctrl+1…9 — разделы, F5 — обновить |
| 10 | Не было проверки WCAG | axe-core 4.13.0 (dev) по всем разделам и вкладкам в двух темах; 40 нарушений контраста и фокуса исправлены |
| 11 | `smoke.mjs` и `audit-runtime.mjs` оставляли во `%TEMP%` профиль `storeflow-smoke-*` (~8 МБ) на каждый запуск | Удаляется своя папка (по `runId`) после копирования снимка |

**Проверки.** Итоговый прогон 03:47–04:05 на неизменном состоянии исходников: typecheck, lint, модульные 1 529 из 1 529 (99 файлов), сквозные 126 из 126 (обычная сборка) и 124 + 2 пропуска (упакованный EXE), сборка, `verify-package`, `--smoke`; механика установщиков на тестовой идентичности NSIS 49/49 и MSI 25/25; пробы 12/12 (проходы 2–3) и 13/13 (проход 1, фаззинг без нарушений); стенд 1 млн строк без ошибок; чистый экспорт рабочего дерева повторил весь ход `build-windows.yml` (все шаги — код 0), `app.asar` и EXE побайтово совпали с итоговыми. Пункт 11 сделан после итогового прогона и проверен отдельно (eslint, три запуска на упакованных EXE); эти сценарии в пакет не входят.

**Оценка готовности: 73,5 из 100** (было 72): основные операции 24,5 (+0,5: O7, F119, контраст WCAG), сохранность 21 (+0,5: следы прерванной записи), доставка 10,5, интеграции 9,5, воспроизводимость 8 (+0,5: проверки не меняют рабочее дерево, повторный чистый экспорт). Подробности и дополнительные оценки — `audit-evidence/20261020-pass3-fixes/REPORT.md`, раздел 6.

**Не выполнено и не засчитано** — как в проходе 2: подпись кода, чистые Windows 10/11, живые сервисы, удалённый CI, потеря питания, экранный диктор; решения владельца Q1–Q10 и крупные отсутствующие функции — в `audit-evidence/20261019-pass2-remediation/04-OWNER-DECISIONS.md` и `05-BLOCKERS-AND-MISSING-FEATURES.md`.
<!-- /REMEDIATION-2026-10-20-PASS3 -->

<!-- AUDIT-2026-10-20-PASS4 -->
## Аудит, проход 4 (20.10.2026)

Материалы — `audit-evidence/20261020-pass4-audit/REPORT.md` (находки, воспроизведения, мутации, оценка), `logs/`, `probes/`. Ветка `claude/full-audit-ai-bot` из задания в репозитории не существует; работа — в текущем дереве, коммитов и push нет. Первыми и подробнее всего проверены ИИ-ассистент и бот Telegram.

**Найдено и исправлено 9 ошибок** (каждая сначала воспроизведена красным тестом или пробой, исправление проверено мутацией):

| № | Ошибка | Последствие |
|---|---|---|
| A1 | Бот: подтверждение старой кнопки отклоняется Telegram, offset не сохранялся | один и тот же ответ уходил в чат при каждом опросе |
| A2 | Бот: ответ, отклонённый навсегда (бот заблокирован), не подтверждал команду | все следующие команды задерживались |
| A3 | Бот: `/orders` показывал внутренний код статуса | «sent» в русском тексте |
| B1 | Любой отказ чтения `integrations.json` считался «файла нет» | следующее сохранение стирало настройки и токены других сервисов |
| B2 | `mirror()` мог отклониться (вызывается без ожидания) | необработанное отклонение в основном процессе |
| B3 | То же, что B1, для списка доверенных папок | сценарии останавливались до повторного выбора папок |
| C1 | Файл из папки отмечался обработанным до постановки в очередь | при полной очереди файл терялся навсегда |
| C2 | Такт автоматизации и журнал запуска писали в открытую транзакцию импорта из Excel | при отмене импорта записи откатывались, копия уведомления в Telegram уходила повторно |
| D1 | Резервная копия писалась прямо в выбранный файл | сорванная запись поверх прежней копии не оставляла ни одной целой |
| E1 | Результаты проверки интеграций и тексты проверок схем не переводились (сборщик каталога видел только `new Error`) | по-русски при украинском и английском интерфейсе |

(B2 — следствие B1, а не прежняя ошибка, поэтому ошибок 9, строк 10.) Не исправлялось, низкий риск: разбор пачки `getUpdates` одной схемой; ответ Telegram длиннее 256 КБ.
<!-- /AUDIT-2026-10-20-PASS4 -->

