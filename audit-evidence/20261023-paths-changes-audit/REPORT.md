# Полный аудит изменений, путей, архивов и промптов StoreFlow

Дата: 23 октября 2026 года, Europe/Kiev. Аудит выполнен на текущем локальном дереве. Числа файлов и размеры — снимок на время проверки, размеры логические, без учёта NTFS-сжатия/выделенных кластеров.

## 1. Результат и точные границы

Потеря файлов из манифеста переноса не обнаружена: все 36 340 назначений существуют. Проверено 49 исходных объектов, 8 509 911 889 байт (8.510 ГБ), затем четыре сокращения путей. Все 344 файлов safety snapshots совпали по SHA-256. Выбранная поставка и оба профиля найдены; проверки запуска без открытия приложения прошли.

Упорядочивание не объединило абсолютно все исторические материалы в одном каталоге: в Temp осталось 75 каталогов StoreFlow на 15.765 ГБ; старый системный ярлык использует один из них. Последние изменения и семь промптов ещё не входят в Git-коммит. Корневой HANDOFF.md описывает 20.10.2026 и содержит устаревшие пути.

Аудит охватывает локальный репозиторий, карту переноса, указанные назначения в AI_BOT, связанные StoreFlow-каталоги в Temp, ярлыки, исходники/конфигурации, архивы и активные инструкции. Полное содержимое всех дисков, история удалённых файлов Windows, скрытые копии в облаках и недоступные прежние состояния не исследовались. Это аудит изменений и расположения с локальными проверками; полный функциональный или новый security-аудит всего приложения здесь не заявляется.

## 2. Где находится основной проект

Рабочий контейнер Codex: [D:\Проекты\bisness-excel-desktop](<D:/Проекты/bisness-excel-desktop>). Настоящий Git-root: [D:\Проекты\bisness-excel-desktop\Excel-Business-Installer_Windows](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows>). Исходный репозиторий не переименован и не перенесён в AI_BOT.

Ветка: `feature/storeflow-expansion`; HEAD: `7d171b30e361a2d8928e647a0ff17fb3cb7f0810`; версия package.json и выбранного пакета: `0.4.2`. Для локальной ветки и сохранённой origin/feature/storeflow-expansion получено 0/0 расхождений. Fetch не выполнялся; это не проверка текущего состояния GitHub. Worktree один.

Начинать знакомство с нынешним состоянием следует со [START_HERE.md](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/START_HERE.md>), затем [local-work/CURRENT.json](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/local-work/CURRENT.json>), [audit-evidence/20261023-storeflow-launcher/HANDOFF.md](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-storeflow-launcher/HANDOFF.md>) и [PATH_MAP.md](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/PATH_MAP.md>).

## 3. Актуальная структура

| Путь от Git-root | Назначение |
| --- | --- |
| src / test / scripts / docs | Основной код, проверки, инструменты и документация |
| prompts/storeflow | Семь промптов: шесть перенесённых и один новый для launcher |
| local-work/stages | Шесть каталогов этапов со сборками, снимками исходников, промежуточными проверками и историческими данными |
| local-work/archives/storeflow-safety-snapshots | Прежний общий каталог safety snapshots: проходы 2–5, архивы, патчи, списки и воспроизведение установщика |
| local-work/profiles/main | Прежний профиль ручной работы из recheck/preview-profile |
| local-work/profiles/example | Отдельный профиль примера из trade-workflow/preview-profile |
| local-work/example/in и out | Входная XLSX и результаты примера; сокращены пути для установленного Excel |
| local-work/CURRENT.json | Относительные пути выбранного комплекта и профилей |
| local-work/layout-20261023 | Оригинальные манифесты, резервные копии изменённых настроек и промежуточные проверки переноса |
| local-work/launcher-20261023 | Материалы последующей доработки запуска |
| release | Старые сборки и обычное место вывода будущей build:win; текущий корневой ярлык отсюда не запускается |
| audit-evidence | Отчёты, копии baseline-архивов и патчи этапов |
| OPEN_STOREFLOW.ps1 / SELECT_STOREFLOW_BUILD.ps1 | Единый запуск и проверяемая смена комплекта без смены профилей |

Полные 49 строк «было → стало» и четыре дополнительных переноса сохранены в [PATH_MAP.md](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/PATH_MAP.md>); машиночитаемые результаты — [moves-current.json](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/moves-current.json>).

## 4. Повторная проверка всех перемещённых файлов

| Результат | Файлов | Значение |
| --- | --- | --- |
| SAME | 36 303 | SHA-256 совпал с исходным manifest до переноса |
| RECORDED_REWRITE | 20 | Изменённый файл совпал с зарегистрированным after-хешем настройки пути |
| CHANGED_SINCE_MOVE | 16 | 15 файлов кешей/журналов работающего main и одна SQLite примера изменились относительно ранней записи |
| READ_ERROR | 1 | Открытый Local Storage/leveldb/LOCK занят работающим приложением: EBUSY |
| MISSING | 0 | Отсутствующих назначений нет |

20 зарегистрированных изменений затрагивают промпты, manifest, preview-конфигурации, перенаправления запуска, служебные инструменты и доверенные папки. Они не выданы за побайтно неизменённые файлы. Изменения кешей соответствуют работающему Chromium-профилю; это объяснение характера файлов, а не доказательство совпадения их содержимого.

SQLite основного локального профиля совпадает с исходным SHA-256 `7389913672b12125ee2b3cb4057af6b7e0278ad7350ef654bb45fbe9789b833d`. База примера имеет иной хеш и больший размер, чем исходная: последующие запуск/история записывали её после переноса. На отдельной копии нынешней базы выполнен PRAGMA integrity_check: ok; исходник при этом неизменен. Эта проверка не доказывает равенство бизнес-данных старому снимку. Один занятый LOCK не читался; пользовательское приложение ради хеша не закрывалось.

Подробности каждого файла: [moved-files-sha256.csv](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/moved-files-sha256.csv>); исключения: [moved-differences.json](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/moved-differences.json>); проверка примера: [example-profile-integrity.json](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/example-profile-integrity.json>).

## 5. Куда ушли архивы и насколько они сохранны

Главный прежний путь `D:\Проекты\bisness-excel-desktop\storeflow-safety-snapshots` теперь находится в [local-work/archives/storeflow-safety-snapshots](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/local-work/archives/storeflow-safety-snapshots>). Старого пути нет. В новом каталоге 344 файла, 405.06 МБ; все 344 исходных хеша совпали. Там сохранены архивы проходов 2/3/4, файлы manifest и patch, три папки снимков прохода 5 и комплект воспроизведения установщика.

Резервные ZIP этапов также находятся в local-work/stages и в audit-evidence. Поэтому фраза «все архивы только в local-work/archives» была бы неточной. В проекте, исключая зависимости, найдено 19 резервных ZIP/TAR.GZ, 17 patch-файлов и 57 диагностических ZIP. У шести групп архивов/патчей одинаковые SHA-256 — это копии в рабочих материалах и доказательствах, автоматически лишними они не объявлены.

Все 19 резервных контейнеров прошли CRC/декомпрессию. Для девяти ZIP с найденными соседними manifest дополнительно совпали 3 896 внутренних файлов. TAR прочитаны для получения списка записей; gzip-поток полностью декомпрессирован без записи в исходный проект. Реальное восстановление приложения из каждого TAR в чистую среду не выполнялось.

В AI_BOT/.codex-backups оставлены source-20261014-183655.zip и source-before-product-structured.zip: оба читаются с CRC-проверкой, их package.json называют пакет ai_bot. Это архивы бота; принадлежность проверена по содержимому.

Полный каталог: [all-archives-and-patches.csv](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/all-archives-and-patches.csv>); внутренняя проверка: [archive-content-verification.json](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/archive-content-verification.json>); дубли: [duplicate-archives.json](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/duplicate-archives.json>); бот: [bot-backup-packages.json](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/bot-backup-packages.json>).

## 6. Все промпты

| Файл | Объём | Назначение |
| --- | --- | --- |
| [STOREFLOW_AUTOSAVE_RECOVERY_PROMPT_2026-10-22.md](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/prompts/storeflow/STOREFLOW_AUTOSAVE_RECOVERY_PROMPT_2026-10-22.md>) | 0.06 МБ | Автосохранение и восстановление; результат — autosave-recovery. |
| [STOREFLOW_CONSOLIDATED_REPAIR_WORKFLOW_PROMPT_2026-10-23.md](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/prompts/storeflow/STOREFLOW_CONSOLIDATED_REPAIR_WORKFLOW_PROMPT_2026-10-23.md>) | 0.03 МБ | Сведение аудитов, связанные исправления и торговый workflow; результат — trade-workflow. |
| [STOREFLOW_IMPROVEMENT_PROMPT_2026-10-22.md](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/prompts/storeflow/STOREFLOW_IMPROVEMENT_PROMPT_2026-10-22.md>) | 0.02 МБ | Поступления и закупка по магазинам; результат — этап procurement. |
| [STOREFLOW_LAUNCHER_NEXT_STAGE_PROMPT_2026-10-23.md](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/prompts/storeflow/STOREFLOW_LAUNCHER_NEXT_STAGE_PROMPT_2026-10-23.md>) | 0.01 МБ | Новый промпт запуска/выбора сборки; результат — launcher. |
| [STOREFLOW_NEXT_STAGE_PROMPT_2026-10-22.md](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/prompts/storeflow/STOREFLOW_NEXT_STAGE_PROMPT_2026-10-22.md>) | 0.05 МБ | Сохраняемые торговые сеансы; результат — этап sessions. |
| [StoreFlow_PASS5_PROMPT.md](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/prompts/storeflow/StoreFlow_PASS5_PROMPT.md>) | 0.03 МБ | Историческое задание прохода 5; старый корневой промпт перенесён из родительской папки. |
| [STOREFLOW_TRADE_WORKFLOW_PROMPT_2026-10-22.md](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/prompts/storeflow/STOREFLOW_TRADE_WORKFLOW_PROMPT_2026-10-22.md>) | 0.03 МБ | Постановка торгового рецепта; требования вошли в дальнейший trade-workflow. |

В самой папке prompts/storeflow все семь файлов ещё untracked. Описания применения выше подтверждены документами соответствующих этапов; это историческая связь задания и результата, а не повторное исполнение заданий в этом аудите.

13 абсолютных путей в обратных кавычках, найденных в этих промптах, существуют; это проверка конкретной формы ссылки, не универсальный парсер всех команд. Проверены 105 относительных Markdown-ссылок в README/START_HERE/AGENTS/docs/prompts: отсутствующих нет. Исполняемые скрипты верхних уровней этапов не содержат старых корней переноса. Один промпт намеренно читает общий AI_BOT/repair-20261022/HANDOFF.md — этот существующий исторический источник остался у бота.

В замороженных отчётах обнаружено 592 строки со старыми путями. Ещё две находятся в корневом HANDOFF.md. Они перечислены в [old-path-references.csv](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/old-path-references.csv>); действующий путь нужно получать через карту. Выполненные старые промпты и STAGE_DELTA.patch не следует повторно применять как новый план работ. Последний отдельный известный открытый сценарий — раннее закрытие окна до готовности renderer, описанный в [audit-evidence/20261023-storeflow-launcher/OPEN_ISSUES.md](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-storeflow-launcher/OPEN_ISSUES.md>).

## 7. Что изменилось в коде и в Git

Историческая память указывала checkpoint 87d844c; свежий Git подтвердил три последующих коммита:

| Коммит | Локальная дата | Размер коммита |
| --- | --- | --- |
| 7810ba1 | 21.10.2026 17:23:34 +03:00 | 134 файла, +22081 / −60 |
| 7650048 | 22.10.2026 06:52:46 +03:00 | 56 файлов, +3707 / −130 |
| 7d171b3 | 22.10.2026 15:59:18 +03:00 | 83 файла, +7674 / −49 |

Сверх нынешнего HEAD: 38 отслеживаемых изменённых файлов и 494 отдельных untracked-файла, всего 532, без материалов этого аудита. Это пофайловый статус с -uall; число строк обычного git status меньше из-за сворачивания папок. Изменения уже существовали при начале проверки.

| Группа | Modified | Untracked |
| --- | --- | --- |
| root | 3 | 3 |
| docs | 8 | 3 |
| src | 26 | 7 |
| test | 1 | 9 |
| audit-evidence | 0 | 464 |
| prompts | 0 | 7 |
| scripts | 0 | 1 |

Функциональные изменения последних этапов: сохранение .sftsession, автосохранение/восстановление, lifecycle торгового экрана, торговый recipe в workflow и связанные доступ/worker/IPC/ошибки/переводы. Основные новые файлы: src/core/trading/session-file.ts, recovery.ts, plan-report.ts; src/core/workflow/trade.ts; src/renderer/trade-autosave.ts и trade-lifecycle.ts; src/shared/workflow-trade-text.ts. Это видно в нынешнем дереве, документации этапов и Git-diff. Поступления/закупка по магазинам относятся к предшествующему этапу и уже сохранены в Git.

Сравнение с исходным manifest перед переносом проверило 446 существовавших файлов: 443 совпали, изменены только .gitignore, AGENTS.md и eslint.config.mjs. Они добавляют правила расположения/исключения local-work и ярлыков. Дополнительно появились launcher/selector, общий scripts/storeflow-local.ps1, START_HERE и 35 тестов локальных скриптов; эти PowerShell-правки не входят в app.asar. У всех 106 защищённых runtime/source/package файлов Telegram-бота совпали хеши.

.gitignore исключает local-work, release, dist и корневые .lnk; это ожидаемая граница исходников, но Git-клон не содержит локальные сборки, CURRENT.json, профили и safety snapshots. Семь промптов и новые runtime-файлы тоже ещё не добавлены в коммит. Чистый HEAD/checkout не воспроизводит нынешний продукт.

История и подробный состав: [recent-commits.json](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/recent-commits.json>), [git-status-groups.json](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/git-status-groups.json>), [git-diff-stat.txt](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/git-diff-stat.txt>), [source-vs-layout.json](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/source-vs-layout.json>), [bot-runtime-vs-layout.json](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/bot-runtime-vs-layout.json>).

## 8. Какая сборка запускается и какие используются данные

CURRENT.json выбирает `local-work/stages/storeflow-trade-workflow-20261023/artifacts-final`, manifest `local-work/stages/storeflow-trade-workflow-20261023/artifacts.json`. Все шесть файлов manifest прошли повторную проверку SHA-256. Версия — 0.4.2. Одного номера версии недостаточно для различения исторических комплектов: точная идентичность задаётся каталогом и хешами.

| Файл | SHA-256 |
| --- | --- |
| win-unpacked/StoreFlow Business Manager.exe | `bac6c28ebb4f91c54d0dec81892d7e302bc952c216a8905b95199f6bfe5ca068` |
| win-unpacked/resources/app.asar | `ad62d6a1499ada3796a27ebf9b6bdbfa1511e862440ceb016659fbcb16c38a85` |

Корневой «Запустить StoreFlow.lnk» вызывает OPEN_STOREFLOW.ps1 и local-work/profiles/main. «StoreFlow — пример.lnk» вызывает тот же launcher с -Example и отдельным example-профилем. Главный процесс PID 24300 и три дочерних процесса на момент осмотра используют именно текущий EXE из stages/storeflow-trade-workflow-20261023. last-launch.json также указывает main; это запись launcher, не самостоятельная проверка UI. Новое пользовательское окно при аудите не запускалось.

Системный ярлык в меню Пуск по-прежнему указывает на C:\Users\artik\AppData\Local\Temp\storeflow-claude-verify-20261018\win-unpacked\StoreFlow Business Manager.exe. Цель существует, но это иной исторический комплект и запуск без локального тестового профиля.

Рабочая база AppData отдельна от main/example. Её размер 471040 байт, дата изменения 16.10.2026 22:21:13.504 UTC, SHA-256 `561badf68dba686d66fe7a0b6de8db00065da177e4e76e05b9ee55edcb11f519`; WAL/SHM отсутствуют. В начале и конце аудита метаданные/хеш совпали; SQL, приложение и тесты на рабочей базе не выполнялись.

Данные запуска: [selected-bundle.json](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/selected-bundle.json>), [shortcuts-current.json](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/shortcuts-current.json>), [processes-current.json](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/processes-current.json>), [boundary-comparison.json](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/boundary-comparison.json>).

## 9. Объём и оставшиеся внешние материалы

В пределах репозитория, без .git и текущего отчёта: 62 837 файлов, 16.235 ГБ.

| Каталог | Файлов | ГБ |
| --- | --- | --- |
| local-work | 37 939 | 8.635 |
| release | 758 | 6.683 |
| node_modules | 20 822 | 0.749 |
| audit-evidence | 1 825 | 0.124 |
| excel-remediation | 196 | 0.010 |
| excel-audit | 118 | 0.006 |
| functional-audit | 35 | 0.005 |

Шесть этапов в local-work/stages:

| Этап | Файлов | ГБ |
| --- | --- | --- |
| repair-20261022 | 22 642 | 2.906 |
| storeflow-autosave-recovery-20261022 | 3 298 | 0.760 |
| storeflow-next-20261022 | 2 002 | 1.449 |
| storeflow-recheck-20261022 | 1 485 | 0.731 |
| storeflow-sessions-20261022 | 3 720 | 0.776 |
| storeflow-trade-workflow-20261023 | 2 657 | 1.473 |

В Temp найдено ещё 75 каталогов StoreFlow, 26 406 файлов и 15.765 ГБ. Это метаданные каталогов, а не повторная проверка хешей всего внешнего дерева. Среди них pass2/3/4/5-final, pass5-installtest, pass5-verified-final, clean-pass5-worktree и комплект, на который ссылается Пуск.

В AI_BOT/repair-20261022 остались материалы бота и общие исторические журналы. STOREFLOW_MOVED.md объясняет новое назначение; два общих archive-baselines/build-delta инструмента адресуют StoreFlow по новому пути. Два ZIP .codex-backups подтверждены как бот.

Полные реестры размеров/артефактов: [directory-sizes.json](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/directory-sizes.json>), [stages.json](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/stages.json>), [external-temp-inventory.json](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/external-temp-inventory.json>). Автоматической очистки и удаления дублей не выполнялось.

## 10. Подтверждённые проблемы и несогласованности

| ID | Приоритет | Подтверждение | Практическое действие |
| --- | --- | --- | --- |
| A1 | Высокий | 38 modified и 494 untracked; среди них runtime, тесты, launcher и все семь промптов. Чистый HEAD их не содержит. | После отдельного решения владельца сохранить reviewable commit и проверить восстановление из него; текущий аудит Git не изменяет. |
| A2 | Средний | Корневой HANDOFF.md предлагает продолжать от 20.10/43c7e91 и дважды указывает отсутствующий старый safety-каталог. | Обновить текущую точку входа/передачу с сохранением прежнего текста как исторического документа. Сейчас использовать START_HERE и новую карту. |
| A3 | Средний | Пуск открывает Temp/сборку от 18.10, корневой ярлык — новый workflow-комплект. | Явно различать эти способы запуска; не подменять системную установку без отдельного решения. |
| A4 | Средний | 75 StoreFlow-каталогов и 15.765 ГБ остаются вне проекта в Temp; один используется системным ярлыком. | Сначала определить сохраняемые комплекты, зависимости и доказательства, затем отдельно планировать архивирование/очистку. |
| A5 | Средний | local-work исключён из Git; CURRENT/profiles/archives не воспроизводятся обычным clone. | Иметь отдельный проверяемый backup локальных материалов и инструкцию восстановления; сами safety snapshots не являются внешней копией. |
| A6 | Низкий | Две .vscode-конфигурации предлагают Azure Functions host start/deploySubpath в audit-evidence/20261016-session. Его host.json содержит метаданные Windows, не конфигурацию Functions. | Привести задачи IDE в соответствие с реальным Electron-проектом, если F5 используется для StoreFlow. В этом аудите задача не запускалась. |
| A7 | Открытый исторический сценарий | OPEN_ISSUES.md описывает timeout раннего закрытия окна до готовности renderer. | Для исправления нужен отдельный воспроизводимый этап на копии профиля. В текущем аудите не воспроизводился и не закрыт. |

Это находки аудита, а не автоматически применённые исправления. Коррупции резервных контейнеров, потери файлов из карты переноса и изменения рабочей базы свежие проверки не выявили. Открытый LOCK и изменившиеся данные профилей описаны отдельно; утверждение «сегодня совпали абсолютно все 36340 хешей» было бы неверным.

## 11. Что действительно выполнено сейчас

| Проверка | Свежий результат | Доказательство |
| --- | --- | --- |
| Пофайловая сверка карты переноса | PASS по наличию всех 36340; хешевые исключения перечислены | moved-files-sha256.csv |
| Safety snapshots | 344/344 SHA-256 совпали | archives.json / moved-files-sha256.csv |
| Резервные ZIP/TAR.GZ | 19/19 целостны; 9 ZIP manifests, 3896 файлов совпали | archive-content-verification.json |
| Документационные ссылки | 105 Markdown + 13 абсолютных prompt-путей: отсутствующих нет | active-markdown-links.json / prompt-absolute-paths.json |
| OPEN_STOREFLOW -Check и -Example -Check | PASS; два профиля, 2 hash, 14 компонентов Electron | checks-exits.json / launcher-*-check.json |
| SELECT_STOREFLOW_BUILD -Check | PASS; все 6 manifest-файлов | selector-check.json |
| verify-package.mjs --local-no-update | PASS; 157 compiled, 28 packaged docs, 27 source docs и README | package-verification.json |
| npm run typecheck / npm run lint | PASS / PASS | validation-exits.json / typecheck.txt / lint.txt |
| vitest run test/local-launcher.test.ts | 35/35 PASS; синтетические отдельные каталоги | local-launcher-tests.txt |
| SQLite примера на отдельной копии | integrity_check: ok; оригинал неизменен | example-profile-integrity.json |
| Граница начала/конца | 2466 прежних файлов без изменений/пропаж; HEAD и рабочая БД неизменны | boundary-comparison.json |

Полный набор 1703 unit/6 packaged UI, 172 dev UI и 170 packaged UI относятся к ранее записанным разным этапам и здесь заново не выполнялись. UI новой программы, native Excel, installer/install/upgrade/uninstall, clean Windows, цифровая подпись, SmartScreen, внешние интеграции и удалённый CI в этом аудите NOT TESTED. Процесс текущего EXE наблюдался, но само окно не исследовалось.

Команды проверены по журналам и exit-кодам; единственный отказ чтения EBUSY сохранён как ограничение, не превращён в PASS. Все исходники, старые отчёты, архивы, настройки выбора сборки и системные ярлыки сохранены. Этот аудит добавляет только свой каталог отчёта/доказательств; тесты создавали и удаляли только собственные синтетические case-папки в local-work/launcher-tests.

## 12. Материалы для самостоятельной проверки

- [Полная карта старых и новых путей](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/PATH_MAP.md>)
- [Инвентаризация файлов, размеров и времени изменения](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/filesystem-inventory.csv>)
- [Все 36340 записей SHA-256](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/moved-files-sha256.csv>)
- [Все архивы и патчи](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/all-archives-and-patches.csv>)
- [Реестр промптов с SHA-256](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/prompts.json>)
- [Все найденные старые ссылки](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/old-path-references.csv>)
- [Изменённые и untracked-файлы](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/git-status-groups.json>)
- [Внешние StoreFlow-каталоги Temp](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/external-temp-inventory.json>)
- [Машиночитаемый итог](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/SUMMARY.json>)
- [Подтверждение сохранности текущего дерева и рабочей БД](<D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/audit-evidence/20261023-paths-changes-audit/boundary-comparison.json>)

