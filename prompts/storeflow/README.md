# Промпты StoreFlow: какой документ использовать

02–03.11: [Система лицензирования 5.5.0 и отдельный Windows License Manager](STOREFLOW_LICENSE_SYSTEM_MASTER_2026-11-02.md). [Уточнение владельца](STOREFLOW_LICENSE_SYSTEM_DECISIONS_2026-11-02.md): первая коммерческая версия работает с офлайн-подписанными лицензиями, серверная проверка остаётся расширением. Фактическая приёмка — `audit-evidence/20261102-license-system/REPORT.md`, продолжение — актуальный `HANDOFF.md`.

02.11: [Коммерческая модернизация 5.4.0](STOREFLOW_COMMERCIAL_MASTER_2026-11-02.md). Текущее поручение включает аудит, код, тестирование, сборку, commit и push в отдельную ветку. Фактический объём и границы — `audit-evidence/20261102-commercial/REPORT.md`; спецификация не является доказательством выполнения каждого пункта. Production licensing/signing/live-коннекторы требуют отдельной инфраструктуры владельца.

26.10 (5.0): [универсальные умные перемещения — задание 5.0.0](STOREFLOW_5_0_SMART_TRANSFERS_2026-10-26.md). Спецификация выполненного этапа, не очередь задач; результат — [docs/SMART_TRANSFERS_500.md](../../docs/SMART_TRANSFERS_500.md) и `audit-evidence/20261026-v5-0-0/`.

26.10: [массовое перемещение из любого магазина — AI и остатки](STOREFLOW_BULK_STOCK_TRANSFER_2026-10-26.md). Основа 0.4.9, отдельная 0.4.10; дополнительные лимиты чата отложены по выбору владельца. Фактические результаты — [отчёт этапа](../../audit-evidence/20261026-bulk-stock-transfer/REPORT.md).

Обновлено 23.10.2026. Основной проект — `D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows`.

Дополнение 25.10: [задание модернизации 0.4.8 → 0.4.9](STOREFLOW_MODERNIZATION_049_2026-10-25.md). Актуальные фактические результаты и границы — [отчёт выпуска](../../audit-evidence/20261025-modernization-049/07-RELEASE-0.4.9.md), [проверки](../../audit-evidence/20261025-modernization-049/05-TEST-RESULTS-0.4.9.md) и [остатки](../../audit-evidence/20261025-modernization-049/06-REMAINING-ISSUES-0.4.9.md). Это отдельный законченный объём по п.1.14 задания, а не автоматическое закрытие всего прежнего backlog.

Дополнение 24.10, продолжение аудита по актуальному HANDOFF: [новый промпт проверки 0.4.3](STOREFLOW_AUDIT_CONTINUATION_PROMPT_2026-10-24.md). Обновляет постановку прохода 5 для уже выполненных T1–T3; исторический StoreFlow_PASS5_PROMPT.md сохранён. Задача — проверка существующих функций и подтверждённые исправления, без автоматического выполнения всего backlog.

Дополнение 24.10: [промпт по оставшимся пунктам и T1–T3](STOREFLOW_REMAINING_IMPLEMENTATION_PROMPT_2026-10-24.md) фиксирует подтверждённое поручение: выбрать готовую сборку и начать все три выбранных направления. Фактический объём/приёмка/остатки — [отчёт этапа](../../audit-evidence/20261024-next-stage/REPORT.md). Это следующий документ после исправления раннего quit; остальные направления не объявляются закрытыми автоматически.

**Единая точка продолжения:** [STOREFLOW_CONTINUATION_MASTER_PROMPT_2026-10-23.md](STOREFLOW_CONTINUATION_MASTER_PROMPT_2026-10-23.md).

**Конкретное задание исправления несогласованностей аудита:** [STOREFLOW_AUDIT_RECONCILIATION_PROMPT_2026-10-23.md](STOREFLOW_AUDIT_RECONCILIATION_PROMPT_2026-10-23.md). Завершённый результат смотреть в [отчёте исполнения](../../audit-evidence/20261023-prompt-reconciliation/REPORT.md), а не выводить из наличия промпта. Следующее подтверждённое поручение выполнено по единому промпту в объёме раннего закрытия: [новый отчёт](../../audit-evidence/20261023-early-close/REPORT.md).

Прежние семь файлов сохранены побайтно. Они описывают последовательные завершённые этапы; их заголовки «следующий этап» и старые числа тестов не делают их новым поручением. Не запускайте семь документов подряд и не применяйте уже применённые патчи.

| Исходный промпт | Роль сейчас | Подтверждение прежнего этапа |
| --- | --- | --- |
| [StoreFlow_PASS5_PROMPT.md](StoreFlow_PASS5_PROMPT.md) | История прохода 5, проверок сохранности и установочной изоляции | [pass5](../../audit-evidence/20261021-pass5-audit/) |
| [STOREFLOW_IMPROVEMENT_PROMPT_2026-10-22.md](STOREFLOW_IMPROVEMENT_PROMPT_2026-10-22.md) | Спецификация incoming и закупки по магазинам; функции уже в проекте | [procurement](../../audit-evidence/20261022-storeflow-procurement/HANDOFF.md) |
| [STOREFLOW_NEXT_STAGE_PROMPT_2026-10-22.md](STOREFLOW_NEXT_STAGE_PROMPT_2026-10-22.md) | Спецификация ручного .sftsession; это уже реализованный этап | [sessions](../../audit-evidence/20261022-storeflow-sessions/HANDOFF.md) |
| [STOREFLOW_AUTOSAVE_RECOVERY_PROMPT_2026-10-22.md](STOREFLOW_AUTOSAVE_RECOVERY_PROMPT_2026-10-22.md) | Спецификация autosave/recovery и A1–A24; уже реализовано, ограничения сохраняются | [autosave](../../audit-evidence/20261022-storeflow-autosave-recovery/HANDOFF.md) и [контрольный ремонт](../../audit-evidence/20261022-storeflow-recheck/HANDOFF.md) |
| [STOREFLOW_TRADE_WORKFLOW_PROMPT_2026-10-22.md](STOREFLOW_TRADE_WORKFLOW_PROMPT_2026-10-22.md) | Исходная спецификация W1–W14; целиком включена в следующий документ | [trade workflow](../../audit-evidence/20261023-storeflow-trade-workflow/HANDOFF.md) |
| [STOREFLOW_CONSOLIDATED_REPAIR_WORKFLOW_PROMPT_2026-10-23.md](STOREFLOW_CONSOLIDATED_REPAIR_WORKFLOW_PROMPT_2026-10-23.md) | Применённая расширенная постановка того же workflow | [матрица W1–W14](../../audit-evidence/20261023-storeflow-trade-workflow/FUNCTION_MATRIX.md) |
| [STOREFLOW_LAUNCHER_NEXT_STAGE_PROMPT_2026-10-23.md](STOREFLOW_LAUNCHER_NEXT_STAGE_PROMPT_2026-10-23.md) | Уже реализованные проверки launcher и выбор сборок | [launcher](../../audit-evidence/20261023-storeflow-launcher/HANDOFF.md) |

Упоминание в старом промпте AI_BOT как места новых артефактов больше не действует. Новые материалы StoreFlow создаются в этом проекте. Прежние Temp-каталоги и общий handoff у бота — только исторические источники по реестру, их не нужно переносить или запускать повторно для продолжения.

Подробный разбор каждого документа, спорных формулировок, ссылок и дублей: [REVIEW.md](../../audit-evidence/20261023-prompt-reconciliation/REVIEW.md). Старые acceptance-матрицы остаются справочными контрактами, их результаты не считаются свежими тестами.

Раннее закрытие окна до готовности renderer исправлено и проверяется в отдельной новой сборке: [этап раннего закрытия](../../audit-evidence/20261023-early-close/REPORT.md). [OPEN_ISSUES.md](../../audit-evidence/20261023-storeflow-launcher/OPEN_ISSUES.md) сохраняет историческое состояние до исправления; результаты тестов и границы выбранного EXE читать по последнему отчёту.

## Понятность интерфейса и справка — 29.10.2026

[Задание владельца](STOREFLOW_GUIDANCE_MASTER_2026-10-29.md) — контекстные пояснения, Tooltip, уроки, настройки подробности и автономное руководство. Реализация 5.2.0 и границы проверки: [отчёт](../../audit-evidence/20261029-guidance/REPORT.md). Новый справочник: [USER_MANUAL_RU.md](../../docs/USER_MANUAL_RU.md), [USER_MANUAL_RU.html](../../docs/USER_MANUAL_RU.html).

## Мини-справки и трёхдневный пробный доступ — 01.11.2026

[Задание этапа 5.3.0](STOREFLOW_HOVER_HELP_AND_TRIAL_MASTER_2026-11-01.md): мини-справки при задержке мыши над элементами, объяснение пригодности файла для конкретной операции, пробный период 72 часа и активация кодом. Выполнено 01–02.11.2026; фактические результаты, приёмка и оставшийся производственный ключ владельца — [REPORT.md](../../audit-evidence/20261101-hover-trial/REPORT.md), [VERIFICATION.md](../../audit-evidence/20261101-hover-trial/VERIFICATION.md), [FEASIBILITY.md](../../audit-evidence/20261101-hover-trial/FEASIBILITY.md). Комплект для локальной приёмки — local-work/stages/20261101-hover-trial/artifacts; перед выдачей клиентам требуется собственный publicKey и пересборка. Документ теперь является спецификацией реализованного этапа, не очередью на повторный запуск.
