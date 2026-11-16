# Промпты StoreFlow: какой документ использовать

Обновлено 23.10.2026. Основной проект — `D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows`.

**Единая точка продолжения:** [STOREFLOW_CONTINUATION_MASTER_PROMPT_2026-10-23.md](STOREFLOW_CONTINUATION_MASTER_PROMPT_2026-10-23.md).

**Конкретное задание исправления несогласованностей аудита:** [STOREFLOW_AUDIT_RECONCILIATION_PROMPT_2026-10-23.md](STOREFLOW_AUDIT_RECONCILIATION_PROMPT_2026-10-23.md). Оно выбрано для выполнения в текущей сессии. Фактический итог смотреть в [отчёте исполнения](../../audit-evidence/20261023-prompt-reconciliation/REPORT.md), а не выводить из наличия промпта.

Прежние семь файлов сохранены побайтно. Они описывают последовательные завершённые этапы; их заголовки «следующий этап» и старые числа тестов не делают их новым поручением. Не запускайте семь документов подряд и не применяйте уже применённые патчи.

| Исходный промпт | Роль сейчас | Подтверждение прежнего этапа |
|---|---|---|
| [StoreFlow_PASS5_PROMPT.md](StoreFlow_PASS5_PROMPT.md) | История прохода 5, проверок сохранности и установочной изоляции | [pass5](../../audit-evidence/20261021-pass5-audit/) |
| [STOREFLOW_IMPROVEMENT_PROMPT_2026-10-22.md](STOREFLOW_IMPROVEMENT_PROMPT_2026-10-22.md) | Спецификация incoming и закупки по магазинам; функции уже в проекте | [procurement](../../audit-evidence/20261022-storeflow-procurement/HANDOFF.md) |
| [STOREFLOW_NEXT_STAGE_PROMPT_2026-10-22.md](STOREFLOW_NEXT_STAGE_PROMPT_2026-10-22.md) | Спецификация ручного .sftsession; это уже реализованный этап | [sessions](../../audit-evidence/20261022-storeflow-sessions/HANDOFF.md) |
| [STOREFLOW_AUTOSAVE_RECOVERY_PROMPT_2026-10-22.md](STOREFLOW_AUTOSAVE_RECOVERY_PROMPT_2026-10-22.md) | Спецификация autosave/recovery и A1–A24; уже реализовано, ограничения сохраняются | [autosave](../../audit-evidence/20261022-storeflow-autosave-recovery/HANDOFF.md) и [контрольный ремонт](../../audit-evidence/20261022-storeflow-recheck/HANDOFF.md) |
| [STOREFLOW_TRADE_WORKFLOW_PROMPT_2026-10-22.md](STOREFLOW_TRADE_WORKFLOW_PROMPT_2026-10-22.md) | Исходная спецификация W1–W14; целиком включена в следующий документ | [trade workflow](../../audit-evidence/20261023-storeflow-trade-workflow/HANDOFF.md) |
| [STOREFLOW_CONSOLIDATED_REPAIR_WORKFLOW_PROMPT_2026-10-23.md](STOREFLOW_CONSOLIDATED_REPAIR_WORKFLOW_PROMPT_2026-10-23.md) | Применённая расширенная постановка того же workflow | [матрица W1–W14](../../audit-evidence/20261023-storeflow-trade-workflow/FUNCTION_MATRIX.md) |
| [STOREFLOW_LAUNCHER_NEXT_STAGE_PROMPT_2026-10-23.md](STOREFLOW_LAUNCHER_NEXT_STAGE_PROMPT_2026-10-23.md) | Уже реализованные проверки launcher и выбор сборок | [launcher](../../audit-evidence/20261023-storeflow-launcher/HANDOFF.md) |

Упоминание в старом промпте AI_BOT как места новых артефактов больше не действует. Новые материалы StoreFlow создаются в этом проекте. Прежние Temp-каталоги и общий handoff у бота — только исторические источники по реестру, их не нужно переносить или запускать повторно для продолжения.

Подробный разбор каждого документа, спорных формулировок, ссылок и дублей: [REVIEW.md](../../audit-evidence/20261023-prompt-reconciliation/REVIEW.md). Старые acceptance-матрицы остаются справочными контрактами, их результаты не считаются свежими тестами.

Следующая открытая функциональная задача после организационного ремонта — раннее закрытие окна до готовности renderer. Она описана в [OPEN_ISSUES.md](../../audit-evidence/20261023-storeflow-launcher/OPEN_ISSUES.md); её выполнение требует отдельного связного этапа с тестовым профилем и новой сборкой при изменении runtime.
