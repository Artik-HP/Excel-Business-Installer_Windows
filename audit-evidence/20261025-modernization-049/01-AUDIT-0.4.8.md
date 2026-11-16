# Аудит исходной StoreFlow 0.4.8

Дата: 25.10.2026. Задание сохранено в `prompts/storeflow/STOREFLOW_MODERNIZATION_049_2026-10-25.md`. Объём и критерии — DESIGN.md. Проверена существующая программа, новая архитектура не создавалась.

## Исходная точка

HEAD `f6a70c5d21d76c0504d50f4318a8b6ab2f3b9bf9`, ветка `feature/storeflow-expansion`. Версия 0.4.8 в package.json, корне/первом пакете package-lock.json и src/shared/brand.ts. electron-builder использует brand.version для extraMetadata; About/UI используют общий brand. Выбранный CURRENT комплект — `local-work/stages/20261025-fileops-048/artifacts`. Метаданные/хэши и процессы — BASELINE.json.

Исходный `npm test`: **120 файлов / 1887 тестов PASS**, `local-work/stages/20261025-modernization-049/unit-baseline.log`. До исправлений сохранён восстановленный source/Git snapshot `local-work/archives/20261025-modernization-049-initial`: 505 файлов, CRC/SHA и git bundle проверены. Пользовательская правка docs/ASSISTANT_FILE_REVISIONS_048.md сохранена отдельно и не изменялась.

## Матрица обзора

| Область | Что проверено в текущем этапе | Граница вывода |
|---|---|---|
| Архитектура, IPC | main.ts, preload.ts, shared schemas/permissions/quiet; worker/service/modules; renderer получает ограниченный bridge | SQL/файлы/ключ остаются main/core; произвольных команд модели нет |
| Учёт и вычисления | Транзакции database.ts, fingerprint/идемпотентность Ledger, целые и BigInt numbers.ts, immutable triggers migrations.ts; существующие unit/UI | Новых правил денег/возвратов/проводок и миграций нет; реальные базы не открывались |
| Магазины, каталог, остатки | assistant/index.ts, model.ts/parser.ts, ledger.balances, search-fold; реальный синтетический SQL | Новый поиск отдельный, нулевые остатки видны; запас в пути и резервы не выдаются за физический остаток |
| Перемещения, массовые операции, заказы | Существующие тесты transfer/trading/purchasing, реальные UI-потоки набора; граница assistantApply | Новая массовая операция и исполнение текстового «да» не добавлялись |
| XLSX/CSV, формулы, типы | attachments/file-edit/xlsx-preserve/table-ops, cell-values и format readers; регрессия плюс 4 размера синтетических XLSX | Preserve остаётся для позиционных правок XLSX; values теряет формулы/оформление; полного Excel calculator/macros нет |
| AI/OpenRouter | chat-model/http/conversation/providers/integration-store, история и session-check, схемы | Управляемые API-ответы и localhost UI; живой платный запрос не выполнялся |
| Состояние и асинхронность | pending/generation guards, история по principal, смена demo/session, предел контекста; существующие тесты | Поведение в реальном рабочем профиле не подменяется синтетическим PASS |
| UX | Навигация/чат/фокус/предпросмотр и ошибки, новые кнопки копирования/токенов; полный UI и layout/a11y набор | Без полного редизайна; результаты UI читать в 05-TEST-RESULTS-0.4.9.md |
| Производительность | 100/1000/10000/50000 строк, чтение/вложение/предпросмотр/сохранение/чтение результата, формулы/SHA/нули | RSS — наблюдаемая по фазам/20 мс; не гарантия пика и не измерение FPS UI |
| Безопасность/сохранность | Параметризованный поиск, эскейп LIKE, zod, explicit confirmation, SHA источников, безопасное хранение ключа; npm audit | Аудит с упором на риск, не отдельный полный Codex Security scan |
| Windows | scripts/config/пакет, версии/подписи/ASAR/MSI, изолированный запуск | Сборка и packaged UI не доказывают установку/upgrade/SmartScreen |

Это обзор наиболее рискованных путей с полной существующей регрессией, а не построчное исследование всего проекта. Предыдущие `audit-evidence/20261025-full-audit/REPORT.md`, отчёт 0.4.8 и HANDOFF использованы как карта уже выполненных функций; их PASS не переносится на 0.4.9.

## Воспроизведённые дефекты продукта

| ID | Критичность | Причина / компоненты | Исправление и проверка |
|---|---|---|---|
| F049-1 | P1 | model.ts возвращал undefined для неизвестного магазина/поставщика, index.ts строил план по всем. Даже reorder получал шаг создания черновиков | Блокировка плана/intent/экспорта/записи и просьба уточнить; 3 красных теста unknown-filter-red.log → зелёные; UI неизвестного магазина |
| F049-2 | P2 | JSON null в HTTP 200 разыменовывался как объект; TypeError превращался в сообщение об интернете | Проверка оболочки API до чтения choices; null-envelope-red.log → assistant-regression.log |
| F049-3 | P2 | LIMIT 20000 в lowStock/costIncrease не имел сообщения, а общий текст обещал все строки | Явное предупреждение о пределе и точный текст экспорта; реальная синтетическая SQLite с >20000 совпадений: export-cap-red-r2.log → assistant-final-targeted.log |
| F049-4 | P2 | LocalRegistry.write не повторял атомарный rename при кратком EPERM/EBUSY/EACCES и оставлял temp. Во время первого build:win реальный EPERM остановил transferRun до проверки отката; источник блокировки ОС не установлен | До 5 попыток / 150 мс, прежний файл не удаляется, постоянные и посторонние ошибки возвращаются, temp убирается по возможности. registry-red.log: 5 отказов → registry-green.log: 30 PASS вместе с remediation |

Дополнительно npm audit обнаруживает 2 пакета инструментов сборки: undici high и fast-uri moderate. Это отдельные оставшиеся находки зависимостей, не объявленные исправленными. Подробности — 06-REMAINING-ISSUES-0.4.9.md.
