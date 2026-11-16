# Исправленные замечания

Проверка текущего рабочего дерева StoreFlow 0.3.0. Сформировано 2026-10-16T20:22:05.903Z.
Оригинальные отчёты сохранены. ID Fxxx разных отчётов относятся к разным матрицам:
`readiness` означает AUDIT_READINESS_REPORT.md (133 строки), `independent` — prior-report.md (155 строк).
Группировка ниже объединяет дубли, а не объявляет одинаковые номера одной функцией.

Начальная точка этой серии: 945 зелёных тестов и уже изменённое дерево. Часть замечаний была исправлена
ранее; она перечислена отдельно как повторно проверенная. Новые изменения сравнимы с
[baseline-source-hashes.json](evidence/baseline-source-hashes.json) и [baseline-status.txt](evidence/baseline-status.txt).

## Исправления текущей серии

### R01 — Поздний отказ split-переноса оставлял уже опубликованный файл вместо оригинала.

Приоритет: **HIGH**. Источник: AUD-01; readiness:F075/F076.

Исправление: Писатели закрываются в staging; оригиналы копируются и хешируются; локальный fsync-журнал записывается до первого rename. При отказе выполняется компенсация всех файлов.

Файлы: [src/core/table/transfer.ts](../src/core/table/transfer.ts), [src/core/table/file-transaction.ts](../src/core/table/file-transaction.ts), [src/core/modules/transfer.ts](../src/core/modules/transfer.ts).

Проверка/регрессия: test/remediation.test.ts: second rename failure; independent-probes R03–R05/R11. Статус: **PASS в указанной локальной границе**.

### R02 — Обычный откат успешного split не возобновлялся после частичного отказа.

Приоритет: **HIGH**. Источник: независимый review кандидата.

Исправление: Manifest сохраняется после успеха. Все назначения/копии проверяются до первой компенсации; уже восстановленные оригиналы допустимы при повторе. Legacy-откат сначала создаёт локальный manifest.

Файлы: [src/core/modules/transfer.ts](../src/core/modules/transfer.ts), [src/core/table/file-transaction.ts](../src/core/table/file-transaction.ts).

Проверка/регрессия: test/remediation.test.ts: can retry rollback; независимый повтор после пересоздания Service. Статус: **PASS в указанной локальной границе**.

### R03 — Авария после замены SQLite, но до отзыва локального доверия позволяла импортированной записи использовать старый transfer ID; очередь также могла стартовать.

Приоритет: **HIGH**. Источник: AUD-S01; AUDIT-RESTORE-01/02; independent:F087/F118.

Исправление: Локальное право отзывается и fsync-сохраняется ДО замены. В staging выключаются workflow, отменяются queued/awaiting/running и очищаются workflow_files. Подмена ID не даёт доступа к файлам.

Файлы: [src/core/service.ts](../src/core/service.ts), [src/core/local-registry.ts](../src/core/local-registry.ts), [src/core/workflow/engine.ts](../src/core/workflow/engine.ts).

Проверка/регрессия: test/remediation.test.ts: child exit(17) immediately after rename; независимое воспроизведение с KEEP и queued backup. Статус: **PASS в указанной локальной границе**.

### R04 — Штатный отказ restore сохранял старую БД, но отнимал её право отката.

Приоритет: **MEDIUM**. Источник: регрессия, найденная при независимой перепроверке.

Исправление: До отзыва сохраняется snapshot разрешений; он возвращается только после подтверждённого возврата/сохранения исходной БД и успешного open. Аварийная ветка остаётся закрытой по умолчанию.

Файлы: [src/core/service.ts](../src/core/service.ts), [src/core/local-registry.ts](../src/core/local-registry.ts).

Проверка/регрессия: test/remediation.test.ts: first/second rename failure + real rollback; независимая проверка обоих checkpoint. Статус: **PASS в указанной локальной границе**.

### R05 — XML с одним родителем и повторяющимися детьми терял ID родителя.

Приоритет: **HIGH**. Источник: AUD-02; readiness:F074.

Исправление: Выбор записей останавливается на ближайшей таблице с собственными полями; вложенные повторения расплющиваются внутри записи, атрибуты вложенного родителя сохраняются.

Файлы: [src/core/table/xml.ts](../src/core/table/xml.ts).

Проверка/регрессия: test/remediation.test.ts XML parent fields; independent-probes R01/R02. Статус: **PASS в указанной локальной границе**.

### R06 — Ограниченный повтор (a|aa){1000}$ обходил эвристику и зависал в test/exec/replace.

Приоритет: **HIGH**. Источник: AUDIT-REGEX-01; independent:F080.

Исправление: Сложные пользовательские regex исполняются с VM timeout; быстрый путь допускает только простую ограниченную синтаксическую форму. Длины строки и шаблона ограничены.

Файлы: [src/core/table/safe-regex.ts](../src/core/table/safe-regex.ts).

Проверка/регрессия: test/remediation.test.ts: все три операции, bounded captures; test/safe-regex.test.ts: watchdog и 20k fast-path. Статус: **PASS в указанной локальной границе**.

### R07 — Большое число уникальных sharedStrings XLSX вызывало по одному обращению к SQLite на ячейку.

Приоритет: **MEDIUM**. Источник: claude-verify §4.1.

Исправление: Дисковый временный индекс получает блочный кеш, ограниченный по блокам/символам; synchronous=OFF применяется только к удаляемому индексу, не к бизнес-БД.

Файлы: [src/core/table/xlsx-stream.ts](../src/core/table/xlsx-stream.ts).

Проверка/регрессия: test/xlsx-shared-strings.test.ts; benchmark-xlsx.mts: 300k уникальных записей, проверена каждая пара SKU/name. Статус: **PASS в указанной локальной границе**.

### R08 — Обычный lint/build:win падал на исторических скриптах аудита.

Приоритет: **MEDIUM**. Источник: AUD-03; readiness:F131.

Исправление: Исключены audit-evidence и каталог новых результатов; src, test, scripts и рабочие утилиты исправлений продолжают проверяться.

Файлы: [eslint.config.mjs](../eslint.config.mjs).

Проверка/регрессия: npm run build:win: typecheck + lint + 984 tests + build + licenses + упаковка. Статус: **PASS в указанной локальной границе**.

### R09 — Benchmark не доходил до JSON из-за keyed target 1M при лимите 500k.

Приоритет: **MEDIUM**. Источник: AUD-04; readiness:F132.

Исправление: Положительный keyed benchmark ограничен поддерживаемым размером; 1M является явным отрицательным тестом. Результаты сохраняются и при завершении с ошибкой.

Файлы: [scripts/bench-transfer.ts](../scripts/bench-transfer.ts).

Проверка/регрессия: bench-default: 16 результатов, 10k/100k/500k/1M; ожидаемый отказ 1M keyed. Статус: **PASS в указанной локальной границе**.

### R10 — Не было записи ODS.

Приоритет: **MEDIUM**. Источник: T4; readiness:F077.

Исправление: Добавлена настоящая запись ODS с числовыми/boolean значениями и текстовыми ID; предел 50k, атомарная публикация. XLSM не выдаётся за формат записи с макросами.

Файлы: [src/core/table/formats.ts](../src/core/table/formats.ts), [src/shared/dialogs.ts](../src/shared/dialogs.ts).

Проверка/регрессия: test/remediation.test.ts: read-back ODS и overflow сохраняет старый файл; Electron ODS export. Статус: **PASS в указанной локальной границе**.

### R11 — Не было правки прямоугольного диапазона.

Приоритет: **MEDIUM**. Источник: T9; readiness:F078.

Исправление: Схема IPC и проверки границ/размера до изменения; до 10k ячеек; undo/redo восстанавливает значения и provenance типов.

Файлы: [src/shared/table.ts](../src/shared/table.ts), [src/core/modules/table.ts](../src/core/modules/table.ts), [src/renderer/Workbook.tsx](../src/renderer/Workbook.tsx).

Проверка/регрессия: test/remediation.test.ts: atomic rectangle/undo/redo; test/ui/remediation.spec.ts. Статус: **PASS в указанной локальной границе**.

### R12 — Не было переименования, дублирования и перестановки листов.

Приоритет: **MEDIUM**. Источник: T10; readiness:F079.

Исправление: Операции над рабочей копией, проверка имён и коллизий; экспорт всех листов/порядка в новую XLSX/ODS с защитой исходника.

Файлы: [src/core/modules/table.ts](../src/core/modules/table.ts), [src/renderer/Workbook.tsx](../src/renderer/Workbook.tsx), [src/shared/table.ts](../src/shared/table.ts).

Проверка/регрессия: test/remediation.test.ts: xlsx+ods read-back, native values, independent copy; Electron IPC. Статус: **PASS в указанной локальной границе**.

### R13 — Большие списки партий/движений имели общий предел; полностью проданная серия исчезала.

Приоритет: **MEDIUM**. Источник: independent:F025/F027.

Исправление: LIMIT/OFFSET со стабильным порядком; страницы 500/200; фильтр партий без остатка и поиск до пагинации.

Файлы: [src/core/lots.ts](../src/core/lots.ts), [src/shared/lots.ts](../src/shared/lots.ts), [src/renderer/Lots.tsx](../src/renderer/Lots.tsx).

Проверка/регрессия: test/lots-search.test.ts: страницы и проданный SN; test/ui/stock.spec.ts: история/серии. Статус: **PASS в указанной локальной границе**.

### R14 — Прямой вызов Service отдавал сырой SQLite error.

Приоритет: **MEDIUM**. Источник: claude-verify §4.7г.

Исправление: Service.execute await-обёртка переводит синхронный и асинхронный отказ на границе сервиса, сохраняя cause.

Файлы: [src/core/service.ts](../src/core/service.ts).

Проверка/регрессия: test/remediation.test.ts: duplicate SKU -> понятное сообщение; errors/read-errors suites. Статус: **PASS в указанной локальной границе**.

### R15 — Некоторые ошибки чтения выглядели пустым успешным списком; сбой session мог открыть интерфейс.

Приоритет: **MEDIUM**. Источник: N6; independent:F135.

Исправление: Ошибки показаны в Documents/ProductPicker/Auth/Assistant/запросах; session остаётся на закрытом экране с повтором; useQuery очищает устаревшие результаты.

Файлы: [src/renderer/App.tsx](../src/renderer/App.tsx), [src/renderer/Documents.tsx](../src/renderer/Documents.tsx), [src/renderer/useQuery.ts](../src/renderer/useQuery.ts), [src/renderer/ProductPicker.tsx](../src/renderer/ProductPicker.tsx).

Проверка/регрессия: test/ui/remediation.spec.ts: read failure/session retry; read-errors/auth suites. Статус: **PASS в указанной локальной границе**.

### R16 — Не видно выбранный период; отсутствовали основные hotkeys; русские default значения в английском конструкторе.

Приоритет: **LOW**. Источник: U1; readiness:F119; claude-verify §4.7а/д.

Исправление: aria-pressed + видимое состояние; отдельный Today; Ctrl+F/Ctrl+R вне модальных окон; default строки RU/UK/EN.

Файлы: [src/renderer/App.tsx](../src/renderer/App.tsx), [src/renderer/OpBuilder.tsx](../src/renderer/OpBuilder.tsx), [src/renderer/locales/remediation.ts](../src/renderer/locales/remediation.ts), [src/renderer/styles.css](../src/renderer/styles.css).

Проверка/регрессия: test/ui/remediation.spec.ts; locales и English UI сценарии. Статус: **PASS в указанной локальной границе**.

### R17 — Имелись исходящие уведомления, отсутствовали входящие команды и кнопки.

Приоритет: **MEDIUM**. Источник: Telegram: уточнение пользователя; independent:F106.

Исправление: Отдельный opt-in; exact numeric chat, read-only report/stock/orders/critical/help; inline buttons, rate limit, persistent offset, backoff 409/429, отключение in-flight, internal-only core action. Переключатель вынесен из сжимающей flex-строки; передача данных объяснена.

Файлы: [src/core/integrations/telegram-commands.ts](../src/core/integrations/telegram-commands.ts), [src/main.ts](../src/main.ts), [src/core/modules/system.ts](../src/core/modules/system.ts), [src/renderer/Integrations.tsx](../src/renderer/Integrations.tsx).

Проверка/регрессия: 11 telegram-commands unit; реальный main/worker/renderer -> локальный HTTP в integrations.spec.ts; live API не использовался. Статус: **PASS в указанной локальной границе**.

### R18 — Graph не поддерживал delta и возобновляемую загрузку, мог обрывать пагинацию как успешную.

Приоритет: **MEDIUM**. Источник: independent:F091/F092.

Исправление: Delta с deleted, checkpoint только после полного обхода и 410 reset; upload session по 5MiB с persistent encrypted resume; временная upload URL без Graph Bearer; лимиты и ошибки видны.

Файлы: [src/core/connections/graph.ts](../src/core/connections/graph.ts), [src/core/connections/index.ts](../src/core/connections/index.ts), [src/core/connections/store.ts](../src/core/connections/store.ts), [src/renderer/Connections.tsx](../src/renderer/Connections.tsx).

Проверка/регрессия: 5 graph-sync unit + connections 12; live tenant не использовался. Статус: **PASS в указанной локальной границе**.

### R19 — Фоновый режим создавал служебный BrowserWindow; не был проверен старт без GUI.

Приоритет: **MEDIUM**. Источник: W1; фон: уточнение пользователя.

Исправление: --background-worker не создаёт BrowserWindow, запускает тот же worker/backups/pollers; нормальный второй запуск создаёт UI. Worker crash завершает фон с кодом ошибки для RestartOnFailure.

Файлы: [src/main.ts](../src/main.ts), [src/core/background.ts](../src/core/background.ts).

Проверка/регрессия: test/ui/background.spec.ts: zero BrowserWindows, CSV job, backup, single instance, reopen UI; service/logoff не реализованы. Статус: **PASS в указанной локальной границе**.

### R20 — NSIS/MSI допускали неподдерживаемые старые Windows.

Приоритет: **LOW**. Источник: claude-verify §4.7б.

Исправление: NSIS AtLeastWin10; MSI проверяет VersionNT64 и реальный CurrentBuildNumber >=10240, учитывая MSI VersionNT=603 в Windows10.

Файлы: [build/installer.nsh](../build/installer.nsh), [scripts/msi-project.cjs](../scripts/msi-project.cjs), [electron-builder.cjs](../electron-builder.cjs).

Проверка/регрессия: реальная сборка NSIS/MSI, чтение LaunchCondition/RegLocator из нового MSI; старые ОС не запускались. Статус: **PASS в указанной локальной границе**.

### R21 — MSI был диагностическим -sval без мастера.

Приоритет: **MEDIUM**. Источник: I8; independent:F145; claude-verify §4.7в.

Исправление: -sval убран, стандартная ICE validation включена; msi.oneClick=false добавляет мастер. Остались английский язык и обязательные ярлыки.

Файлы: [scripts/audit-msi.cjs](../scripts/audit-msi.cjs), [electron-builder.cjs](../electron-builder.cjs).

Проверка/регрессия: стандартная сборка exit0; smoke.exe ICE exit0; MSI Dialog table; установка не запускалась. Статус: **PASS в указанной локальной границе**.

### R22 — CI не проверял packaged GUI/MSI/установку.

Приоритет: **MEDIUM**. Источник: I9; independent:F153/F154.

Исправление: Добавлены packaged Playwright, стандартный MSI, installer acceptance на одноразовом runner, MSI артефакт и always diagnostics.

Файлы: [.github/workflows/build-windows.yml](../.github/workflows/build-windows.yml).

Проверка/регрессия: js-yaml parse 16 steps; локальный эквивалент gates PASS; удалённый pipeline не запускался. Статус: **PASS в указанной локальной границе**.

### R23 — Актуальные документы противоречили форматам и возможностям.

Приоритет: **LOW**. Источник: AUD-05; readiness:F133.

Исправление: README/матрица обновлены; отдельные актуальные инструкции Telegram, Graph, фон; исторические результаты явно помечены и отделены от проверки новых пакетов.

Файлы: [README.md](../README.md), [docs/REQUIREMENTS_MATRIX.md](../docs/REQUIREMENTS_MATRIX.md), [docs/CONNECTIONS.md](../docs/CONNECTIONS.md), [docs/BACKGROUND.md](../docs/BACKGROUND.md), [docs/TELEGRAM.md](../docs/TELEGRAM.md), [docs/COMMERCIAL_RELEASE.md](../docs/COMMERCIAL_RELEASE.md).

Проверка/регрессия: verify-package: 129 compiled files, 20 bundled docs и README совпадают с проверенным деревом. Статус: **PASS в указанной локальной границе**.


## Прежние правки, повторно проверенные

- **AUD16-AUTH-READ/AUTH-DIRECTORY:** UserStore считает первым запуском только ENOENT; EACCES/EBUSY/EIO/EPERM не выключают защиту. Доказательство: test/audit-session.test.ts; users.test.ts; UI auth.
- **AUD-S02:** Импорт cloudSync проверяет доверенные capabilities роли на main/worker/core и повторно после диалога. Доказательство: test/audit-20261016.test.ts; test/ui/audit-permissions.spec.ts; независимый boundary review.
- **AUD-S03:** XLS/XLSB merge координаты проверяются без разворачивания гигантского массива. Доказательство: test/audit-20261016.test.ts; independent boundary review (2M rows rejected).
- **AUD16-TYPES-UI/TYPES-TEXT; AUDIT-XLSX-01/02:** Строковая модель preview сохранена; native number/boolean provenance и Excel dates 1900/1904 работают в writer. Доказательство: test/xlsx-types.test.ts; excel-dates/excel-commercial/audit-session.
- **AUD16-HEADERS/SPLIT-COLLISION/SPLIT-SOURCE/SPLIT-BACKUP:** Детерминированные заголовки, коллизии имён split, защита источника/остатка move, копии всех оригиналов. Доказательство: test/audit-session.test.ts; table-paths/table-transfer/remediation.
- **AUDIT-DATA-01; independent:F088/F094:** Google/REST не отрезают хвостовые колонки; общий адаптер и профили обмена остаются доступными. Доказательство: test/connections.test.ts; audit-independent; test/ui/connections.spec.ts.
- **AUDIT-RACE-01; AUDIT-DB-01:** Смена DB не даёт callback старого workflow менять новую DB; диагностика сверяет lot balances. Доказательство: test/audit-independent.test.ts; lots-integrity; 9000 fuzz operations.

Локальный PASS не закрывает живую интеграцию, чистую ОС или весь класс всех возможных атак.
Неполные требования вынесены в [REMAINING_ISSUES.md](REMAINING_ISSUES.md).

