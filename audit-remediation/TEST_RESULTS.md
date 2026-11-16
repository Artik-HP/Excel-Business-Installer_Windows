# Результаты тестирования

Сформировано 2026-10-16T20:22:05.903Z. Среда: Windows x64 10.0.26300, Node24.21.0, Electron44.7.0, StoreFlow0.3.0.
Только одноразовые БД/файлы; внешние HTTP fixtures используют loopback. Настоящие Telegram/Microsoft/
Google credentials не использовались. PASS означает конкретную выполненную проверку, а не всё поведение функции.

| Проверка | Статус | Подтверждённый объём | Лог |
|---|---|---|---|
| npm run typecheck + npm run lint | PASS | Оба штатно выполнены внутри build:win, без обхода gate. | [build-win-final.log](evidence/build-win-final.log) |
| npm test | PASS | 984/984, 58 файлов; окончательный Service restore fix включён. | [build-win-final.log](evidence/build-win-final.log) |
| V8 coverage core/shared | PASS | Statements 90.13%, branches 82.97%, functions 90.72%, lines 92.06%. UI/main в этот denominator не входят. | [coverage-final.log](evidence/coverage-final.log) |
| Source Electron UI | PASS | 88/88, 0 skipped; контрольная точка до последнего узкого restore-failure исправления. | [ui-source.log](evidence/ui-source.log) |
| Packaged Electron UI | PASS | 88/88, 0 fail/skip/flaky; окончательный win-unpacked EXE. | [ui-packaged-final.log](evidence/ui-packaged-final.log) |
| Independent probes | PASS | 11/11; XML, normal split, close/rename failures, backups/journal. | [independent-probes.log](evidence/independent-probes.log) |
| Restore/rollback regression | PASS | 55/55; включает child exit17, first/second restore rename failure, modified output и retry. | [restore-failure-regression.log](evidence/restore-failure-regression.log) |
| Load | PASS | 50k товаров, XLSX/read/import, 20k sales, metrics/report. | [load-final.log](evidence/load-final.log) |
| Default transfer benchmark | PASS | 16 результатов: 10k/100k/500k/1M; keyed1M ожидаемо отклонён; итоговый JSON сохранён. | [bench-default.log](evidence/bench-default.log) |
| XLSX unique sharedStrings | PASS | 300k строк; 3.538 s, peak 296 MiB; проверена каждая пара SKU/name. | [xlsx-benchmark-isolated.log](evidence/xlsx-benchmark-isolated.log) |
| Fuzz ledger | PASS | 9000 операций, 7952 успешных; 0 нарушений инвариантов/неожиданных ошибок. | [fuzz-ledger.log](evidence/fuzz-ledger.log) |
| Fuzz actions | PASS | 20280 входов; suspiciousGroups=[]; валидность схемы контролирует граница IPC. | [fuzz-actions.log](evidence/fuzz-actions.log) |
| Fuzz expressions | PASS | 40000 выражений; problems=[]. | [fuzz-expressions.log](evidence/fuzz-expressions.log) |
| Fuzz formats | PASS | 3600 мутаций, 12 образцов; 1580 прочитаны, 2020 контролируемых отказов; problems=[]. | [fuzz-formats.log](evidence/fuzz-formats.log) |
| npm audit --json / npm ls | PASS | 0 advisories; дерево зависимостей читается без errors. | [dependency-audit.log](evidence/dependency-audit.log) |
| NSIS + Portable | PASS | npm run build:win exit0; отдельный новый каталог, прежний release сохранён. | [build-win-final.log](evidence/build-win-final.log) |
| Standard MSI | PASS | Обычный electron-builder + WiX, без -sval; exit0. | [build-msi-final.log](evidence/build-msi-final.log) |
| Independent ICE | PASS | smoke.exe на окончательном MSI; exit0, предупреждения сохранены. | [msi-ice-final.log](evidence/msi-ice-final.log) |
| MSI database inspection | PASS | В реальном MSI есть Dialog и LaunchCondition Windows10 x64; установки не было. | [msi-inspection.log](evidence/msi-inspection.log) |
| Package content | PASS | 129 compiled + 20 bundled docs + README; версия и SHA-256 записаны. | [package-verification.log](evidence/package-verification.log) |
| EXE/Portable launch | PASS | Оба --smoke создали временную БД и изображение; Node из PATH приложению не нужен. Чистая ОС не проверена. | [smoke-portable.log](evidence/smoke-portable.log) |
| Clean install/upgrade/uninstall | NOT TESTED | Сохранена пользовательская установка; актуальный мастер не выполнял установку на хост. | — |
| Live services / remote CI / signed release | NOT TESTED | Внешние аккаунты, удалённый workflow и сертификат не использовались. | — |

## Контрольные результаты

Packaged Playwright: [JSON](evidence/ui-packaged-final-results.json).
Полный unit результат окончательной сборки находится в build-win-final.log; final-unit-results.json
содержит предыдущую контрольную точку 982/982, а baseline-unit-results.json — начальные 945/945.
Эти числа не складываются и не подменяют окончательные **984/984**.

Benchmark: [полные 16 строк](evidence/bench-results.json). 1M CSV copy — 9.28 s, filter dry-run — 5.88 s,
CSV→XLSX — 21.02 s; keyed1M — expected rejection (лимит500k). Пик mixed процесса — 2389 MiB,
поэтому результат XLSX296 MiB нельзя переносить на все алгоритмы. Замеры относятся к этой машине,
выполнялись при параллельной нагрузке и не являются гарантией производительности других ПК.

Дополнительный обход кнопок текущего исходного Electron: 193 записей,
0 технических/console/crawl ошибок; разделов 18.
Обход завершён; записи drift не являются выполненными нажатиями.
Статусы: `{"ipc":142,"ui-only":34,"blocked-by-validation":7,"no-effect":7,"drift":3}`. [Лог](evidence/button-crawl-final.log).
Системные диалоги в обходе отменялись, openExternal подменён; это smoke навигации, не полный
перебор бизнес-сценариев. Для одинаковых действий строк таблицы выбран один представитель
на позицию кнопки в ячейке. Это не нажатие одной и той же операции у каждого товара.
Повторяющиеся строки могут быть пропущены после изменения списка. Статус no-effect
означает отсутствие изменения текста/числа узлов; он не проверяет изменения значений полей
и aria-атрибутов. Состояние кнопок периода отдельно проверено E2E и визуально.

V8 coverage считает только src/core и src/shared: statements 90.13%,
branches 82.97%, functions 90.72%, lines 92.06%.
Это отдельный полный прогон 984 тестов с покрытием. [JSON](evidence/coverage/coverage-summary.json).
Renderer/main не входят в этот denominator; их проверял Electron E2E. 100% покрытия функций не заявляется.

## Независимая проверка security-кандидата

Отдельный read-only reviewer воспроизвёл исходный restore crash, частичный rollback и регрессию
failed restore. После исправлений он заново проверил exit17 после staged→DB, отсутствие импортированной
queued backup, повторный rollback после перезапуска и обе ошибки rename при неуспешном restore.
Все эти сценарии прошли. Reviewer не заявлял полный suite, аппаратный power loss или managed scan.
Расширение regex timeout и сохранение SQL/HTML semantic filename также появились после независимого
исследования обхода/регрессии. [Запись границ](evidence/independent-review.md).

## Промежуточные красные результаты

Они сохранены в evidence, но не являются результатом последнего кандидата: ранний ODS fixture
использовал недоступный в ESM readFile; старые ожидания утверждали отсутствие ODS/Graph;
первый VM guard был слишком дорогим для fast path; XML root metadata требовал совместимости;
Chromium --headless мешал показать UI; новый Telegram checkbox сжимался flex-строкой.
Причины исправлены, окончательные gates и packaged E2E прошли. Независимая проверка затем выявила
штатную ошибку restore, исправленную до сборки каталога *-final.
Первый механический обход строк таблиц остановлен и заменён обходом представителей одинаковых
действий; это отдельная методика smoke, не отказ приложения. Промежуточные результаты сохранены.
В MSI ICE остаётся предупреждение ICE61: шаблон electron-builder явно разрешает major upgrade
той же версии (AllowSameVersionUpgrades). Валидатор вернул0; реальная upgrade-приёмка остаётся M07.

## Сохранность и воспроизводимость

Хеши рабочей SQLite, установленного EXE и двух ярлыков до/после совпадают:
[protected-files-comparison.json](evidence/protected-files-comparison.json). Это контроль байтов,
не утверждение о ремонте старой установки. Старые скриншоты из dirty tree сохранены и возвращены
после QA. Не выполнялись reset, commit, push, публикация или установка поверх пользователя.
Полный входной manifest: [audit-inputs.json](evidence/audit-inputs.json), 478 файлов,
36592761 байт. Текст/JSON прочитаны; бинарные материалы учтены хешами,
не каждый исторический screenshot визуально перепроверен. Существующие отчёты не переписаны.
Повторный контроль 458 исходных файлов аудитов
не обнаружил изменений: [historical-evidence-preserved.json](evidence/historical-evidence-preserved.json).

Для повторения используйте команды из JSON-метаданных каждого run-check. Новые сборки требуют
`STOREFLOW_BUILD_OUT` в отдельном абсолютном каталоге. Установочную приёмку выполняют только
на одноразовой чистой Windows; скрипт verify-release меняет ярлыки/реестр и не запускался на этом хосте.

