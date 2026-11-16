# Семь промптов: сверка, единое продолжение и исполнение исправлений

Дата: 23.10.2026, Europe/Kiev. Выполнены четыре пункта запроса владельца. Конкретный выбранный и исполненный промпт: [prompts/storeflow/STOREFLOW_AUDIT_RECONCILIATION_PROMPT_2026-10-23.md](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/prompts/storeflow/STOREFLOW_AUDIT_RECONCILIATION_PROMPT_2026-10-23.md>).

## 1. Что получено

- [Индекс: действующий вход и статус семи оригиналов](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/prompts/storeflow/README.md>).
- [Единый актуальный промпт продолжения](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/prompts/storeflow/STOREFLOW_CONTINUATION_MASTER_PROMPT_2026-10-23.md>).
- [Отдельное исполняемое задание организационных исправлений](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/prompts/storeflow/STOREFLOW_AUDIT_RECONCILIATION_PROMPT_2026-10-23.md>).
- [Подробная проверка семи промптов](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-prompt-reconciliation/REVIEW.md>) и [доказательства R0–R12](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-prompt-reconciliation/FUNCTION_MATRIX.md>).
- [Обновлённая передача работы](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/HANDOFF.md>), [инструкция запуска/продолжения](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/START_HERE.md>) и [воспроизводимый snapshot-инструмент](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/scripts/storeflow-source-snapshot.cjs>).

## 2. Результат проверки исходных семи

Исходные семь файлов сохранены побайтно; текущая папка дополнена README и двумя новыми промптами. Все 22 конкретных абсолютных пути исходников существуют. Проверено 200 ссылок/похожих токенов с учётом контекста; девять неразрешённых индексом примеров разобраны вручную, они не объявлены автоматически отсутствующими обязательными файлами.

Реальные содержательные несогласованности: устаревшее указание AI_BOT как места новых артефактов; фраза «вне репозитория» с путём внутри Git-root; уже завершённые autosave/workflow в старом backlog; фиксированные папки завершённых этапов; старый корневой HANDOFF как точка продолжения. Исторические HEAD/counts и переход от ручного save к autosave не названы ошибкой тогдашнего этапа.

Текст trade-workflow целиком включён в consolidated: 120 строк, 16676 символов после нормализации CRLF, 31 общий длинный абзац. Master хранит один набор действующих инвариантов и ссылки на S01–S16/A1–A24/W1–W14 вместо повторной реализации всех стадий. Разные политики recovery ownership и общих workflow компании сохранены.

Детали с исходными строками: [REVIEW.md](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-prompt-reconciliation/REVIEW.md>), [SEVEN_PROMPTS.json](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-prompt-reconciliation/SEVEN_PROMPTS.json>), [PATH_REFERENCES.json](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-prompt-reconciliation/PATH_REFERENCES.json>), [DUPLICATES.json](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-prompt-reconciliation/DUPLICATES.json>).

## 3. Выполненные исправления

| Область | Результат |
|---|---|
| Продолжение разработки | Единый master и индекс отделяют завершённые функции, актуальные ограничения и отдельный backlog. |
| Корневой handoff | Вместо состояния 20.10 указан текущий Git-root/checkpoint, dirty tree, CURRENT, профили, источник доказательств и open issues. Прежняя версия сохранена в originals. |
| START_HERE/AGENTS | Действующий путь промптов, snapshot/restore, правила новых артефактов и исключения для сохранённой истории явно связаны. |
| VS Code | В Git-root и родителе восемь JSON-настроек исправлены с Azure Functions на Electron/build/typecheck/Check; dev-debug использует собственный профиль. |
| Меню Пуск | Добавлен «StoreFlow — локальная версия» к корневому launcher. Старый системный и два корневых ярлыка побайтно сохранены. |
| Внешние материалы | Перепроверено наличие 75 Temp-каталогов; создан реестр удержания и политика новых путей без удаления. |
| Незакоммиченные исходники | Создан SOURCE.zip на 469 файлов, MANIFEST, TRACKED.patch, Git bundle и RESTORE; копия реально восстановлена. |
| Восстановление Windows | Обычный clone выявил длинный исторический путь; новая инструкция использует локальный core.longpaths, итоговый clone/overlay/hash доказан. |

## 4. Что осталось от выводов прежнего аудита

| Прежний пункт | Итог сейчас |
|---|---|
| A1: dirty/untracked не сохранены коммитом | Исходники и история сохранены проверяемым local snapshot; Git commit/push намеренно не выполнялись. |
| A2: устаревший HANDOFF | Исправлено; старый документ сохранён как история. |
| A3: разные ярлыки | Добавлен явно названный текущий локальный вход и объяснено отличие; старая установка/системный ярлык сохранены. |
| A4: 75 каталогов Temp | Все сохранены, наличие перепроверено, назначение/удержание записаны. Очистка не объявлена выполненной. |
| A5: local-work отсутствует в Git/off-device | Есть snapshot именно исходников/Git и реальная проверка восстановления. Живые профили и независимая внешняя копия остаются отдельной границей. |
| A6: IDE Azure Functions | Исправлены обе конфигурации. Интерактивный F5 NOT TESTED. |
| A7: раннее закрытие | Открытый runtime-сценарий не изменялся и не закрыт. |

## 5. Финальный комплект восстановления

[Окончательный каталог snapshot](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/local-work/archives/20261023-prompt-reconciliation-final>). Промежуточный каталог без -final и первые отказы сохранены; для нынешнего результата использовать -final.

| Артефакт | Байт | SHA-256 |
| --- | --- | --- |
| SOURCE.zip | 2306605 | `bad1eb76d2ade6724cbc381120b14f538caae2a4b06536e42be5b9661fd51f17` |
| TRACKED.patch | 186821 | `5ca04582749ffa6cefd0cbcf9c41953dc83d3bfe9ceded9407487432ac1364b5` |
| REPOSITORY.bundle | 29215092 | `a558a4e0c936304e9c0ca1d241df231fef3675e74fa0e041ec97888c23636e5e` |

ZIP содержит 469 нынешних исходников, тестов, конфигураций, docs и промптов с необходимыми untracked; синтетические DB-fixtures: `test/fixtures/v1-demo.sqlite`. Профили, рабочая БД, книги пользователя, зависимости, dist/release, .lnk и исторические evidence в SOURCE.zip не входят. Git bundle сохраняет tracked-историю и refs, исключения ZIP не переписывают историю.

Проверено извлечение всех файлов в пустую restore-check и их SHA-256. Дополнительно Git bundle склонирован в новый частный каталог с core.longpaths=true, затем наложен SOURCE.zip: все 469 hash совпали и tracked patch побайтно равен записанному. Рабочая ветка/HEAD не менялись. Инструкция — [RESTORE.md](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/local-work/archives/20261023-prompt-reconciliation-final/RESTORE.md>); результат — [GIT_RESTORE_VERIFICATION.json](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-prompt-reconciliation/GIT_RESTORE_VERIFICATION.json>).

Snapshot хранится на том же устройстве и не является backup живых профилей/независимой off-device-копией.

## 6. Свежие проверки и сохранность

| Проверка | Итог |
| --- | --- |
| typecheck / lint | PASS / PASS |
| Тесты локального запуска | 35/35 PASS |
| main/example/selector Check | PASS в Windows PowerShell 5.1 |
| Пакет выбранной сборки | 157 compiled, 28 packaged docs, README; PASS |
| Source ZIP / Git bundle / реальный clone+overlay | PASS, 469 файлов |
| Stage patch / parent IDE patch | Forward/reverse и exact hash PASS, 11+4 файла |
| Семь исходных промптов | Все побайтно неизменны |
| Прежние файлы Git-root | 2536 проверено; 2529 неизменны, семь ожидаемых изменений; пропаж/неожиданных изменений нет |
| Настройки родителя | Четыре запланированных JSON-изменения; оригиналы сохранены |
| Рабочая БД, main/example и CURRENT | Метаданные/хеши до и после совпали |
| Telegram-бот | 106 файлов без изменений |
| Пакеты и ярлыки | Шесть manifest-файлов и три старых .lnk неизменны |
| HEAD | 7d171b30e361a2d8928e647a0ff17fb3cb7f0810 без изменений |

Подробные команды и промежуточные отказы — [VERIFICATION.md](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-prompt-reconciliation/VERIFICATION.md>). Проверка ссылок после генерации документов — LINKS.json.

## 7. Как продолжать

Начать с [prompts/storeflow/README.md](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/prompts/storeflow/README.md>) и [prompts/storeflow/STOREFLOW_CONTINUATION_MASTER_PROMPT_2026-10-23.md](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/prompts/storeflow/STOREFLOW_CONTINUATION_MASTER_PROMPT_2026-10-23.md>). Текущий организационный промпт уже исполнен; старые stage patch и завершённые семь заданий повторно не применять. Следующий отдельный функциональный кандидат — early-close из launcher/OPEN_ISSUES; его статус не изменён этим ремонтом.

Локальная версия — корневой ярлык или Пуск «StoreFlow — локальная версия». При проверке без открытия программы использовать OPEN_STOREFLOW.ps1 -Check. Snapshot можно перепроверить через node scripts/storeflow-source-snapshot.cjs --check local-work/archives/20261023-prompt-reconciliation-final.

Реальные остатки: [REMAINING.md](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-prompt-reconciliation/REMAINING.md>). Установка, публикация, commit/push, внешний backup, live F5/UI/Office/CI и ранний quit не заявлены выполненными.
