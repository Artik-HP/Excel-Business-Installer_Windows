# StoreFlow 5.0.0 — матрица требований и тестов (26.10.2026)

Источник — задание «Excel Business 5.0» (разделы 1–14, тесты 1–25). «Excel Business» в задании — это StoreFlow; различия в терминах разобраны в `00-AUDIT-AND-PLAN.md`.

## Обязательные тесты 1–25

| № | Требование | Тест | Статус |
|---|---|---|---|
| 1 | Перемещение по одному условию | `smart-move-engine` «T1 selects rows by a single condition» | PASS |
| 2 | Несколько условий AND | «T2 combines conditions with AND» | PASS |
| 3 | Условия OR | «T3 combines conditions with OR» | PASS |
| 4 | Вложенные группы, НЕ | «T4 evaluates nested groups with NOT» | PASS |
| 5 | Пустая ячейка «Приход» (пусто ≠ 0 ≠ пробелы ≠ пустая формула ≠ нет столбца) | engine «T5 distinguishes…»; tables «T5 keeps empty, zero, spaces and empty-formula results distinct» | PASS |
| 6 | Магазины 1, 3, 4 как источники | engine «T6 uses only the listed source stores»; ledger «integration: empty Приход in stores 1,3,4…» | PASS |
| 7 | Все магазины, если источник не указан | «T7 considers every store as a source when none is named» | PASS |
| 8 | Автоматический выбор получателей | «T8 picks recipients automatically and never sends to an operation source of the same SKU» | PASS |
| 9 | Сначала низкие продажи артикула | «T9 serves the stores with the lowest sales of this SKU first»; ledger-интеграция | PASS |
| 10 | Сначала высокие продажи | «T10 serves the stores with the highest sales first» | PASS |
| 11 | Один артикул → несколько магазинов | «T11 distributes one SKU across several recipients without exceeding any capacity» | PASS |
| 12 | Нет данных о продажах (≠ 0) | engine «T12 never turns unknown sales into zero…»; ledger «T12 treats a store without any sales…» | PASS |
| 13 | Нулевые остатки | «T13 skips zero stock and fully reserved rows and explains why» | PASS |
| 14 | Недостаточный остаток | «T14 clamps or skips when the requested quantity exceeds the free stock» | PASS |
| 15 | Запрет отрицательных остатков | engine property «T15…» (случайные планы), ledger «T15 never produces a negative balance…», fuzz (24 семени по умолчанию, 300 вручную) | PASS |
| 16 | Работа без модели | ledger «works with no model, no key and no network»; assistant «Smart move: local text interpreter (no model)» | PASS |
| 17 | Ошибочный JSON от AI | assistant «T17 accepts only the strict schema; garbage never reaches the engine or the data», отказ модели с неизвестным магазином/столбцом/неполным периодом | PASS |
| 18 | Предпросмотр без изменений | ledger «T18 preview never changes data» | PASS |
| 19 | Отмена перемещения | ledger «T19 reverts a run with compensating transfers, once, all or nothing» (+ товар в пути, права, подтверждение) | PASS |
| 20 | Повтор одной операции | ledger «T20 a repeated run is idempotent; foreign data under the same id and stale previews are rejected» | PASS |
| 21 | Формулы и форматирование Excel | tables «plans from the session, applies to the working copy and keeps formulas and formatting in the original copy export»; «applies the plan to a working copy without touching formulas» | PASS |
| 22 | Большие файлы и массовые операции | engine/tables «T22…» (100 000 и 400 000 строк), `npm run bench:smart` | PASS (см. `04-PERFORMANCE.md`) |
| 23 | Разные имена пользовательских столбцов | tables «T23 uses any user column in conditions and as a ranking metric»; синонимы | PASS |
| 24 | Отсутствующие или повреждённые листы | tables «reports missing mapped columns and damaged sheets as blocking problems», дубликаты листов, дубликаты пар | PASS |
| 25 | Регрессия существующих функций | весь прежний набор: 2037 unit в 132 файлах; полный Playwright (см. `03-TEST-RESULTS.md`) | PASS |
| — | Интеграционный тест названной команды | ledger «integration: empty Приход in stores 1,3,4 → other stores, lowest sales of each SKU first» (7 строк, 6 документов «в пути»); assistant «understands the main command…» | PASS |

## Функциональные разделы задания

| Раздел | Где реализовано | Примечание |
|---|---|---|
| Универсальное ядро перемещения | `src/core/smart-move/engine.ts`, `src/shared/smart-move.ts` | один движок для учёта, Excel-таблиц, конструктора, фраз и AI |
| Условия отбора | `compileRule`/`ruleSchema` (переиспользованы) + поля учёта | И/ИЛИ/НЕ, группы, сравнение столбцов, пользовательские столбцы |
| Стратегии | `presetStrategy`, `allocate.ts` | 11 готовых + составная, по порядку показателей, взвешенная |
| Количества и ограничения | `constraints` в спецификации | минимум, цель, максимум, партия, упаковка, лимит получателей |
| Структура Excel | `table-source.ts`, `smart-synonyms.ts`, `schemas.ts` | магазин из столбца/листа/файла; сопоставление вручную; схемы файлов |
| AI | `assistant/model.ts`, `smart.ts`, `providers.ts` | строгая схема; модель не может изменить данные; провайдер-независимо (OpenRouter и др.) |
| Без AI | конструктор, `assistant/smart-parse.ts`, сценарии, заготовки | ru/uk/en; неоднозначное отклоняется |
| Безопасность данных | `Ledger.postInside`, `backupBeforeRun`, `smart_move_runs` | атомарность, идемпотентность, копия перед крупным запуском, компенсирующая отмена |
| Интерфейс | `SmartMove.tsx`, `StoreCompare.tsx`, Dashboard, TradeWorkspace | 6 шагов, предпросмотр, история, светлая/тёмная тема (общая для программы), Alt + ←/→, axe |
| Производительность | `scripts/bench-smart-move.ts` | до/после — `04-PERFORMANCE.md` |
| Аудит существующих модулей | `01-AUDIT-FINDINGS.md` | |

## Не реализовано / сознательно вне объёма

* Отдельный дашборд аналитики «по всем разделам» и сравнение в виде графиков — есть сравнение магазинов таблицей и панель последних операций; полноценный новый дашборд не делался.
* Отчёт «за год» в AI — сводка по существующему отчёту `summary`; новых видов отчётов нет.
* Горячие клавиши — только внутри нового экрана (Alt + ←/→); сквозная схема горячих клавиш приложения не менялась.
