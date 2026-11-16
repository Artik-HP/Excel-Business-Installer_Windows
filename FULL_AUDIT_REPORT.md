# Полный аудит StoreFlow 0.3.0 — 16.10.2026

Исправления и проверки выполнены в текущем рабочем дереве. Исходные незакоммиченные правки сохранены; их состав записан в audit-evidence/20261016-session/baseline-status.txt. Уже имевшиеся исправления auth, XLSX и split-переноса не выдаются за новые изменения этой сессии. Использовались синтетические временные БД и файлы.

## Результат

Исправлено **7 семейств дефектов**, в том числе один HIGH и два MEDIUM дефекта безопасности. Подтверждённых незакрытых критических/высоких дефектов по выполненным проверкам нет; это не гарантия их отсутствия. Полная коммерческая приёмка остаётся ограниченной пунктами ниже.

| Проверка | Фактический результат | Доказательство |
|---|---|---|
| TypeScript / ESLint | PASS (также внутри build:win) | typecheck-final.log; build-win-final.log |
| Unit/Integration | 945 PASS, 0 FAIL, 0 pending | unit-coverage.json; coverage.log |
| Electron E2E | 83 PASS, 0 FAIL, 0 skipped | ui-packaged.json |
| Function execution | 1725/3501 (49.27%) | coverage/coverage-final.json; FUNCTION_TEST_MATRIX.md |
| Statements / branches | 65.79% / 58.65% | V8; не считать 100% функциональной проверкой |
| npm audit | 0 известных advisory | npm-audit-final.json; CDN-зависимость и логика продукта не исчерпываются npm audit |
| Нагрузка | 50 000 товаров, 20 000 продаж, отчёт 50 000; XLSX 1 000 000 строк | load.log; xlsx-million.log; bench-transfer.log |
| NSIS/Portable | PASS: NSIS + Portable built; package bytes verified; 83 packaged UI tests; portable system-PATH smoke | build-win-final.log; package-verification.json; release-status.json |
| MSI | PASS: standard build exit 0; WiX smoke/ICE exit 0, warning ICE61 (same-version upgrade); MSI installation NOT TESTED | build-msi-final.log; release-status.json; без -sval |
| Установка/обновление/удаление | NOT TESTED: existing user installation on D:, no clean OS. Install/upgrade/uninstall skipped | release-preflight.log; чужая установка защищена |

## Новые сборочные артефакты

Файлы созданы в новых каталогах на C:, прежние релизы не заменялись. Содержимое app.asar в NSIS- и MSI-каталогах совпадает по SHA-256.

| Файл | Путь | Подпись | SHA-256 |
|---|---|---|---|
| StoreFlow-Setup-0.3.0.exe | C:\Users\artik\AppData\Local\Temp\StoreFlow-audit-final-20261016-3515e4d7\StoreFlow-Setup-0.3.0.exe | NotSigned | 26F154359F66E4E131B686B1CC7D9812B9427BCF4108F9D586C3867346A85B69 |
| StoreFlow-Portable-0.3.0.exe | C:\Users\artik\AppData\Local\Temp\StoreFlow-audit-final-20261016-3515e4d7\StoreFlow-Portable-0.3.0.exe | NotSigned | EA1A032E41A88C984CDF45EDA0DB39391634751EF5C41404820C835044E11A7B |
| StoreFlow Business Manager.exe | C:\Users\artik\AppData\Local\Temp\StoreFlow-audit-final-20261016-3515e4d7\win-unpacked\StoreFlow Business Manager.exe | NotSigned | D91D564A82B60A802CBD760DC7F81D4DD24B52B20E9BCBF41799AD4B6F3AFCF5 |
| StoreFlow Business Manager 0.3.0.msi | C:\Users\artik\AppData\Local\Temp\StoreFlow-msi-final-20261016-e93cc9b5\StoreFlow Business Manager 0.3.0.msi | NotSigned | 520BFD6AAE9AEE746748BE71A193D85DABD9291A41241E392A1CC67254FCEA9C |

## Новые дефекты, причины, исправления и повторная проверка

| ID | Приоритет | Дефект | Первопричина | Исправление | Проверка |
|---|---|---|---|---|---|
| AUD-S01 | HIGH | Восстановленная БД повторно использовала локальный ID переноса для удаления/подмены файлов | Реестр проверял ID, а пути и хеши повторно получал из восстановленной строки | После успешного restore очищаются старые файловые полномочия; новые локальные переносы работают | test/audit-session.test.ts; new-regressions-before.json → unit-coverage.json |
| AUD-S02 | MEDIUM | Менеджер импортировал cloudSync в обход права integrations | Проверка workflowSave не охватывала содержимое workflowImport | main передаёт доверенные права worker; импорт проверяется по разобранному содержимому до записи | test/ui/audit-permissions.spec.ts; auth-before.log → auth-after.log + packaged UI |
| AUD-S03 | MEDIUM | Огромный merge в XLSB разворачивался в миллионы записей Map | Границы merge независимы от !ref; цикл проходил до заявленного конца | Проверка целых координат и лимитов, интервалы вместо разворачивания, проверка отмены | test/audit-session.test.ts: XLSB oversized merge + merged header; unit-coverage.json |
| AUD-D01 | MEDIUM | Очистка/переименование теряли тип числа; преобразование «В текст» сохраняло число | Тип привязывался к старому имени заголовка, не учитывал новую семантику и историю | Типы сопровождают объекты строк и соответствие столбцов; preview чистый, undo/redo восстанавливают типы; toNumber/toText явные | test/audit-session.test.ts: реальные XLSX после rename/move/sort, toText, toNumber; types-before.json → unit-coverage.json |
| AUD-U01 | MEDIUM | После смены документа экспорт сохранял прежний journalId | Старый build оставался готовым во время debounce и IPC | Предпросмотр/экспорт/формирование привязаны к sourceKey и языку, устаревший результат сразу недоступен | test/ui/documents.spec.ts: остановленные таймеры, смена source; document-before.log → document-after-source.log |
| AUD-A01 | LOW | Renderer втягивал серверный вычислитель и node:vm ради списка функций | DataTools импортировал functionNames из core/table/expr | Метаданные вынесены в shared; полнота реестра проверяется TypeScript satisfies | build-document-fix.log/build-win-final.log: предупреждение node:vm исчезло; UI data tools |
| AUD-R01 | LOW | Проверка релиза по умолчанию искала установщики 0.2.0 | Жёстко заданная версия расходилась с package.json 0.3.0 | Без -Version проверяется текущая версия manifest; явный параметр сохранён | release-preflight.log; PowerShell parse validation |

## Сверка предыдущих отчётов

Проверены статусы и ограничения AUDIT_REPORT.md (первичный аудит, журнал исправлений и повторный обзор), CHANGELOG.md, docs/AUDIT_2026-10-14.md, docs/FINAL_REPORT.md, docs/KNOWN_LIMITATIONS.md, COMMERCIAL_RELEASE/PLAN, REQUIREMENTS_MATRIX, STORE_MANAGER_PLAN/PROGRESS, BUILD_WINDOWS, SIGNING, PERFORMANCE и соответствующих журналов audit-evidence/20261015-technical, 20261016-independent и 20261016-full. Индекс найденных ограничений — prior-doc-limitations.txt. Архивные цифры не подменяют результаты текущей сессии. Прежняя функциональная F-матрица сохраняется в AUDIT_REPORT; текущая матрица расширена до каждой инструментированной функции и UI/IPC-точки.

| Прежняя находка | Текущий статус | Основание / предел |
|---|---|---|
| AUDIT-RESTORE-01 | Проверен; усилен AUD-S01 | audit-independent: чужой ID; audit-session: повторное использование локального ID |
| AUDIT-RESTORE-02 / RACE-01 | PASS | workflow-restore, audit-independent: выключение восстановленных сценариев и отказ от старого контекста |
| AUDIT-DATA-01 | PASS | audit-independent, connections: объединение ключей неоднородных объектов |
| AUDIT-DB-01 | PASS | audit-independent, lots-integrity: сверка партий/суммарных остатков/движений |
| AUDIT-REGEX-01 | PASS с ограничением | safe-regex: отказ от неоднозначных повторов и timeout 250 мс; линейная сложность всех regex не заявляется |
| AUDIT-XLSX-01 | PASS; усилен AUD-D01 | audit-independent, audit-20261016, xlsx-types, audit-session: типы/текст/ведущие нули |
| AUDIT-XLSX-02 | PASS | excel-dates, audit-independent: 1900/1904, ранние даты |
| N1 | PASS | background-disable: отсутствующее задание и сохранение выключенного состояния |
| N2 | Измерен заново | load.log; xlsx-million.log. Одновременно шли другие тесты/сборки, сравнение скорости ограничено |
| N3 | Историческая документация сохранена | Актуальные выводы находятся в FULL_AUDIT_REPORT/FINAL_QA_REPORT; номера старых отчётов не доказательство текущей готовности |
| N4 | Новые артефакты изолированы | Новый каталог, package-verification.json, SHA256SUMS; прежние выпуски не удалялись |
| N5 | Отсутствует в рабочем коде | .vscode/sessions.json исключён; автозапускающий шаблон не добавлялся |
| N6 / F135 | Частично | read-errors, useQuery и глобальный act показывают ошибки; отдельные прямые чтения ещё заменяют сбой пустым списком |
| N7 | PASS локальных проверок | background и UI background: фиксированные System32 исполняемые пути |
| N8 | PASS тестового контура | Ускорение таймеров ограничено dev/--verify; вход/выход Windows не имитировался |
| N9 | Документированное ограничение | PIN защищает действия в окне, SQLite не зашифрована |
| N10 | Локальная проверка PASS; живой OAuth NOT TESTED | connections: loopback/PKCE/state/ошибки; реальный Microsoft/Google аккаунт не использовался |
| N11 | Усилен AUD-S02 | Прямой workflowSave и обход через workflowImport проверены раздельно |
| CI: fixture/проверки MSI/UI | Локальные проверки выполнены; удалённый CI NOT TESTED | Работающий локальный набор не доказывает новый GitHub Actions run; push не выполнялся |

### Каждая из 21 находки аудита 14.10

| Прежний дефект | Повторная проверка | Доказательство |
|---|---|---|
| 1. При увеличении остатка импорт игнорировал закупочную цену XLSX. Теперь она оценивает увеличение, каталог не изменяется. | PASS | stock import values increases at the mapped cost without changing catalog prices |
| 2. Пустое количество при импорте остатков считалось нулём и могло списать весь запас. Теперь пустое поле — ошибка, явный 0 разрешён. | PASS | blank stock count is an error; explicit zero remains a valid inventory count |
| 3. Повтор SKU/штрихкода в разных продажах запрещался. Теперь повторные продажи разрешены; каталог и инвентаризация по-прежнему отклоняют повторные SKU. | PASS | multiple sales of the same SKU/barcode import independently and cannot be repeated by changing policy |
| 4. Проверка продаж не выявляла нехватку товара до проведения. Теперь учитывает суммарный расход всех строк файла. | PASS | sales preview detects cumulative shortages before any posting |
| 5. Изменением политики «создать/обновить» можно было повторно провести складской импорт. Идентичность stock/sales больше от неё не зависит; старые checksum тоже распознаются. | PASS | multiple sales of the same SKU/barcode import independently and cannot be repeated by changing policy |
| 6. Проверка до импорта пропускала архивированные товары и некоторые несовпадения единиц. Теперь сообщает об этом до записи. | PASS | stock preview rejects a different unit and archived goods |
| 7. Невозможная ISO-дата могла превратиться в следующий месяц. Теперь календарная дата валидируется строго. | PASS | ISO import dates reject impossible calendar days instead of normalizing them |
| 8. Некорректные разделители чисел вроде `1,2,3` превращались в другую сумму. Теперь такие записи отклоняются, корректные локальные форматы сохранены. | PASS | rejects malformed numeric grouping 1,2,3; rejects malformed numeric grouping 12.34,56; rejects malformed numeric grouping 1,23.45; rejects malformed numeric grouping 1,234,56 |
| 9. Категории фильтра зависели от текущей страницы. Теперь список охватывает весь каталог. | PASS | category choices include the full catalog despite paging and filters |
| 10. Кириллический поиск различал регистр, а `_`/`%` работали как шаблоны SQLite. Теперь поиск без различия регистра и с буквальными символами SKU. | PASS | search matches Cyrillic case and treats SKU wildcard characters literally |
| 11. Форма документа могла выбирать товары только с текущей страницы. Добавлен независимый поиск по всему активному каталогу с сохранением выбранных позиций. | PASS | large catalog keeps all categories and finds multiple products inside a document |
| 12. После перехода в демо/сброса оставались фильтры и выбранные товары другой базы. Контекст очищается. | PASS | switching to demo clears a catalog category from the real database |
| 13. Отчёт остатков скрывал запас архивированного товара/неактивной точки. Теперь реальный запас остаётся в полном отчёте. | PASS | stock export keeps real inventory of archived products and inactive stores |
| 14. Отмена последнего пакета импорта могла завершиться сохранением. Добавлена финальная проверка отмены с полным откатом. | PASS | cancels the final import batch of 1 rows and rolls back; cancels the final import batch of 251 rows and rolls back |
| 15. Экспорт мог перезаписать открытый XLSX. Теперь требуется новая копия; защищены оба входных файла сравнения/объединения. | PASS | export cannot overwrite either opened input workbook |
| 16. Повторные сравнения могли вытеснить выбранный исходник из кеша. Теперь активный исходник сохраняется. | PASS | repeated table comparisons preserve the selected source among cached books |
| 17. После добавления строки на границе страниц редактор мог загрузить старую страницу. Загрузка использует правильный offset, правка — индекс показанной страницы. | PASS | workbook append at a page boundary edits the correct new row and protects the source |
| 18. Номера строк после титула/пустых строк не совпадали с XLSX. Сохраняются реальные номера исходных строк в проверке и редакторе. | PASS | validation and workbook editing keep original row numbers after titles and blank rows |
| 19. Проверка копии пропускала дробные денежные значения и несовпадение итогов документа с позициями. Добавлены проверки целых безопасных чисел и сумм. | PASS | restore rejects a backup with altered fractional values and keeps working data |
| 20. Ошибка журнала после открытия восстановленной базы могла помешать откату из-за открытого файла. Соединение закрывается до отката; отвергнутые временные снимки удаляются. | PASS | restore rolls back an error after opening the replacement and removes rejected staging files |
| 21. README/сборочные инструкции ссылались на другой каталог и отсутствующий здесь CI. Пути исправлены, руководства добавлены в пакет и в отдельную папку docs рядом с установленным EXE. | PASS: NSIS + Portable built; package bytes verified; 83 packaged UI tests; portable system-PATH smoke | package-verification.json: compiled/docs/README bytes; CI отдельно NOT TESTED |

## Архитектура и проверенные компоненты

Electron main/preload → ограниченный IPC → сериализованный worker Service → локальная SQLite. React/Vite renderer не имеет прямого SQL/Node-доступа. Пути обычно выдаёт main-диалог; drag/drop передаёт путь через preload, затем main проверяет локальность, тип и realpath. Политика ролей проверяется в main; импорт сценария дополнительно проверяет содержимое в worker с доверенным контекстом. Деньги — целые копейки, количества — тысячные доли; проводки/партийные операции и закупки покрыты транзакционными регрессиями.

Проверены справочники, склад/продажа/возврат/перемещение/инвентаризация, партии/серии/FIFO-FEFO, резервы, закупки, прайсы и откат, аналитика, конструктор отчёта, печатные формы/PDF/XLSX, таблицы 13 форматов, правила/выражения/очистка/сопоставление/перенос, резервные копии/миграции/restore, пользователи, автоматизация, background, подключение и секреты, assistant, сборка и лицензии. Подробные сценарии и реальные результаты — в FUNCTION_TEST_MATRIX.

| Исходный файл | Unit: вызвано / найдено функций |
|---|---|
| src/main.ts | 0 / 60 |
| src/preload.ts | 0 / 8 |
| src/core/analysis.ts | 45 / 47 |
| src/core/analytics.ts | 12 / 12 |
| src/core/availability.ts | 1 / 1 |
| src/core/background.ts | 8 / 10 |
| src/core/database.ts | 19 / 19 |
| src/core/errors.ts | 4 / 4 |
| src/core/excel.ts | 37 / 38 |
| src/core/host.ts | 2 / 2 |
| src/core/ledger.ts | 58 / 58 |
| src/core/local-registry.ts | 9 / 9 |
| src/core/lots.ts | 11 / 12 |
| src/core/markup.ts | 7 / 7 |
| src/core/migrations.ts | 2 / 2 |
| src/core/numbers.ts | 5 / 5 |
| src/core/pricelist.ts | 70 / 73 |
| src/core/purchasing.ts | 49 / 52 |
| src/core/reorder.ts | 16 / 16 |
| src/core/reportbuilder.ts | 32 / 32 |
| src/core/service.ts | 24 / 26 |
| src/core/worker.ts | 0 / 18 |
| src/renderer/Analytics.tsx | 0 / 36 |
| src/renderer/App.tsx | 0 / 149 |
| src/renderer/Assistant.tsx | 0 / 29 |
| src/renderer/Auth.tsx | 0 / 57 |
| src/renderer/Automation.tsx | 0 / 66 |
| src/renderer/Background.tsx | 0 / 10 |
| src/renderer/chartmath.ts | 8 / 8 |
| src/renderer/Charts.tsx | 0 / 33 |
| src/renderer/CompanyForm.tsx | 0 / 13 |
| src/renderer/Connections.tsx | 0 / 47 |
| src/renderer/Dashboard.tsx | 0 / 13 |
| src/renderer/DataTools.tsx | 0 / 35 |
| src/renderer/DocJournal.tsx | 0 / 17 |
| src/renderer/DocPreview.tsx | 0 / 4 |
| src/renderer/Documents.tsx | 0 / 78 |
| src/renderer/Excel.tsx | 0 / 59 |
| src/renderer/Forms.tsx | 0 / 69 |
| src/renderer/i18n.ts | 0 / 0 |
| src/renderer/Integrations.tsx | 0 / 30 |
| src/renderer/Lots.tsx | 0 / 12 |
| src/renderer/main.tsx | 0 / 0 |
| src/renderer/OpBuilder.tsx | 0 / 29 |
| src/renderer/PricelistImport.tsx | 0 / 76 |
| src/renderer/Pricelists.tsx | 0 / 50 |
| src/renderer/ProductPicker.tsx | 0 / 10 |
| src/renderer/PurchaseOrders.tsx | 0 / 110 |
| src/renderer/Purchasing.tsx | 0 / 47 |
| src/renderer/ReportBuilderUI.tsx | 0 / 61 |
| src/renderer/RuleEditor.tsx | 0 / 39 |
| src/renderer/Stock.tsx | 0 / 42 |
| src/renderer/SystemPanel.tsx | 0 / 11 |
| src/renderer/Transfer.tsx | 0 / 149 |
| src/renderer/ui.tsx | 0 / 26 |
| src/renderer/useQuery.ts | 0 / 6 |
| src/renderer/Workbook.tsx | 0 / 35 |
| src/renderer/WorkflowEditor.tsx | 0 / 90 |
| src/shared/analysis.ts | 0 / 0 |
| src/shared/assistant-dialogs.ts | 0 / 1 |
| src/shared/assistant.ts | 0 / 0 |
| src/shared/auth.ts | 0 / 0 |
| src/shared/brand.ts | 0 / 0 |
| src/shared/clean.ts | 1 / 1 |
| src/shared/connections.ts | 1 / 1 |
| src/shared/contracts.ts | 2 / 2 |
| src/shared/dialogs.ts | 0 / 1 |
| src/shared/documents-dialogs.ts | 0 / 2 |
| src/shared/documents.ts | 0 / 0 |
| src/shared/expression-functions.ts | 0 / 0 |
| src/shared/filters.ts | 0 / 0 |
| src/shared/integrations.ts | 4 / 4 |
| src/shared/lots.ts | 1 / 1 |
| src/shared/permissions.ts | 4 / 4 |
| src/shared/pricelist.ts | 0 / 1 |
| src/shared/primitives.ts | 0 / 0 |
| src/shared/purchasing-dialogs.ts | 0 / 4 |
| src/shared/purchasing.ts | 1 / 1 |
| src/shared/quiet.ts | 0 / 0 |
| src/shared/reportlabels.ts | 0 / 0 |
| src/shared/rules.ts | 3 / 3 |
| src/shared/stock.ts | 1 / 1 |
| src/shared/system.ts | 0 / 0 |
| src/shared/table.ts | 0 / 0 |
| src/shared/transfer-dialogs.ts | 0 / 3 |
| src/shared/transfer.ts | 2 / 2 |
| src/shared/workflow-dialogs.ts | 0 / 3 |
| src/shared/workflow.ts | 5 / 5 |
| src/core/assistant/index.ts | 51 / 52 |
| src/core/assistant/model.ts | 9 / 9 |
| src/core/assistant/parser.ts | 12 / 12 |
| src/core/assistant/strings.ts | 2 / 2 |
| src/core/assistant/words.ts | 26 / 26 |
| src/core/auth/users.ts | 39 / 41 |
| src/core/connections/http.ts | 5 / 6 |
| src/core/connections/index.ts | 12 / 18 |
| src/core/connections/oauth.ts | 10 / 12 |
| src/core/connections/paths.ts | 2 / 2 |
| src/core/connections/providers.ts | 23 / 34 |
| src/core/connections/store.ts | 11 / 13 |
| src/core/connections/sync.ts | 9 / 9 |
| src/core/documents/barcode.ts | 26 / 26 |
| src/core/documents/builders.ts | 60 / 60 |
| src/core/documents/format.ts | 11 / 14 |
| src/core/documents/index.ts | 20 / 22 |
| src/core/documents/render.ts | 25 / 26 |
| src/core/documents/strings.ts | 1 / 1 |
| src/core/documents/style.ts | 2 / 2 |
| src/core/documents/xlsx.ts | 19 / 19 |
| src/core/integrations/http.ts | 5 / 6 |
| src/core/integrations/index.ts | 17 / 17 |
| src/core/integrations/providers.ts | 8 / 8 |
| src/core/integrations/store.ts | 15 / 15 |
| src/core/modules/analysis.ts | 16 / 16 |
| src/core/modules/assistant.ts | 3 / 3 |
| src/core/modules/auth.ts | 0 / 1 |
| src/core/modules/documents.ts | 10 / 11 |
| src/core/modules/index.ts | 0 / 0 |
| src/core/modules/pricelist.ts | 14 / 15 |
| src/core/modules/purchasing.ts | 15 / 15 |
| src/core/modules/stock.ts | 12 / 14 |
| src/core/modules/system.ts | 3 / 4 |
| src/core/modules/table.ts | 19 / 20 |
| src/core/modules/transfer.ts | 32 / 35 |
| src/core/modules/types.ts | 0 / 0 |
| src/core/modules/workflow.ts | 0 / 17 |
| src/core/table/aliases.ts | 3 / 3 |
| src/core/table/cell-values.ts | 13 / 13 |
| src/core/table/clean.ts | 99 / 99 |
| src/core/table/csv.ts | 24 / 24 |
| src/core/table/dates.ts | 9 / 9 |
| src/core/table/decimal.ts | 23 / 26 |
| src/core/table/encoding.ts | 7 / 7 |
| src/core/table/expr.ts | 69 / 103 |
| src/core/table/formats.ts | 48 / 51 |
| src/core/table/html.ts | 16 / 16 |
| src/core/table/json.ts | 18 / 22 |
| src/core/table/legacy.ts | 4 / 5 |
| src/core/table/matching.ts | 27 / 28 |
| src/core/table/ods.ts | 18 / 19 |
| src/core/table/paths.ts | 2 / 2 |
| src/core/table/read-errors.ts | 1 / 1 |
| src/core/table/rules.ts | 36 / 37 |
| src/core/table/safe-regex.ts | 15 / 15 |
| src/core/table/session.ts | 9 / 12 |
| src/core/table/sheet.ts | 9 / 9 |
| src/core/table/similarity.ts | 12 / 12 |
| src/core/table/sql.ts | 17 / 17 |
| src/core/table/transfer.ts | 54 / 57 |
| src/core/table/validate.ts | 37 / 37 |
| src/core/table/xlsx-stream.ts | 33 / 34 |
| src/core/table/xlsx.ts | 4 / 7 |
| src/core/table/xml.ts | 19 / 22 |
| src/core/workflow/engine.ts | 73 / 76 |
| src/core/workflow/schedule.ts | 8 / 8 |
| src/core/workflow/steps.ts | 26 / 26 |
| src/core/workflow/strings.ts | 2 / 2 |
| src/core/workflow/timing.ts | 0 / 0 |
| src/core/workflow/trust.ts | 2 / 2 |
| src/renderer/locales/analytics.ts | 0 / 0 |
| src/renderer/locales/assistant.ts | 0 / 0 |
| src/renderer/locales/auth.ts | 0 / 0 |
| src/renderer/locales/automation.ts | 0 / 0 |
| src/renderer/locales/base-en.ts | 0 / 0 |
| src/renderer/locales/connections.ts | 0 / 0 |
| src/renderer/locales/documents.ts | 0 / 0 |
| src/renderer/locales/index.ts | 0 / 0 |
| src/renderer/locales/integrations.ts | 0 / 0 |
| src/renderer/locales/lots.ts | 0 / 0 |
| src/renderer/locales/pricelist.ts | 0 / 0 |
| src/renderer/locales/purchasing.ts | 0 / 0 |
| src/renderer/locales/stock.ts | 0 / 0 |
| src/renderer/locales/system.ts | 0 / 0 |
| src/renderer/locales/table.ts | 0 / 0 |
| src/renderer/locales/transfer.ts | 0 / 0 |

## Открытые вопросы и границы

- Нет чистых VM Windows 10/11: мастер установки, выбор каталога/ярлыков, upgrade, uninstall и перезагрузка на чистой системе в этом запуске не проверены. Существующая установка не заменялась.
- Нет настоящего сертификата: EXE/MSI без цифровой подписи. SmartScreen/Smart App Control не обходились и не проверялись как приёмочный сценарий скачанного релиза.
- Telegram, Google Sheets/OneDrive, CRM/POS и платная модель не вызывались на живых аккаунтах. Контуры проверены unit/fake transport и реальным loopback REST/GUI; внешние сообщения/платежи не отправлялись.
- Нет испытаний физического принтера/сканера, аппаратного HSM, реальных пользовательских баз, длительной эксплуатации, входа/выхода/сна Windows и всех DPI/доступности экранного диктора.
- Ни покрытие V8, ни 83 E2E не доказывают проверку всех комбинаций параметров и каждого UI-контрола. Модульное покрытие renderer невелико: его код в основном проверялся E2E.
- Остаются архитектурные ограничения: перенос нескольких файлов не является одной атомарной транзакцией файловой системы; при позднем I/O-сбое часть результатов может быть уже сохранена, резервные копии остаются. Нет фискализации/POS-производственной приёмки, шифрования БД и автоматического обновления.
- Некоторые прямые чтения renderer при ошибке подставляют пустой список/начальное состояние. Центральный act показывает ошибки операций; исчерпывающая fault-injection каждой формы не выполнена.
- Первый полный UI-прогон дал 80/81 (REST sync). Отдельный повтор и последующий полный набор прошли; первопричина единичного сбоя не установлена, нестабильность не скрыта.
- Удалённый GitHub Actions после этих изменений не запускался: push/публикация не выполнялись. Все ссылки на старые CI-результаты в прежнем аудите исторические.

Все оригинальные пользовательские данные, прежние установщики и действующая установка оставлены на месте. Тесты могут обновлять документационные screenshot-файлы; эти побочные изменения видны в git status. Коммиты, push и публикация не выполнялись.

## Отдельный результат Codex Security

[Сформированный отчёт](C:/Users/artik/.codex/state/plugins/codex-security/scans/Excel-Business-Installer_Windows/27fc2d24912951e32cc8638f16603bb5db871715_20261016T010255Z_m5sa9lhu/report.md) завершён с частичным покрытием исходников. Он привязан к снимку начала аудита, поэтому содержит три первоначальные находки (HIGH: 1, MEDIUM: 2). Все три исправлены в рабочем дереве и повторно проверены; результаты исправлений сохранены отдельно и в описании находок. Предупреждение об изменении рабочего дерева ожидаемо для этого цикла исправлений.

Метаданные usage, полученные от инструмента: totalTokens=34193157, inputTokens=34084969, cachedInputTokens=33306880, outputTokens=108188; coverage=complete. Это счётчики инструмента, а не расчёт стоимости.
