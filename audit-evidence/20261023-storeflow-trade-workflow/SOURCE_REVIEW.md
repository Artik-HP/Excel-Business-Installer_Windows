# Контроль исходников

## Область

Проверен добавленный tradePlan и связанные изменения shared/contracts, permissions, native dialogs, main authority, worker queue/shutdown/cancel, workflow module/engine/steps, captured workbook reader, общий plan report, editor/history/locales и новые проверки. Baseline — принятое dirty-дерево предыдущего recheck, а не чистый HEAD. Точные файлы и hash содержит patch-verification.json.

Исторические отчёты сведены в AUDIT_RECONCILIATION.md. Этот просмотр не является новым полным Security scan или повторным аудитом всех функций StoreFlow.

## Разобранные риски и решения

| Риск | Проверка кода и решение | Доказательство |
|---|---|---|
| Сценарий меняется вслед за библиотекой | Zod-снимок recipe сохраняется в def и frozen run; UI обновляет снимок явно | Новые unit и UI restart/library-change |
| JSON передаёт произвольный путь | RunFile strict schema содержит только ID; путь приходит из native main dialog; folders выбираются и доверяются локально | direct-path refusal/outside tests |
| Hash вычислен по одной книге, parser прочитал другую | bounded FD capture; identity/size/mtime/hash, parser принимает тот же Buffer | changed-input/link tests и captured reader |
| Отказ наблюдателя исчезает без журнала | enqueue сохраняет tradeInputError в отдельный failed run; обход следующего файла продолжается | oversized-before-fix.txt → oversized-fixed.txt, final suite |
| Исходник/открытый экран/ledger меняются | unregistered local TradeSession, simulate без apply/post, общий typed export | source/ledger unit, acceptance-probes и полная trading/recovery регрессия |
| Входные ошибки выглядят нулевым планом | точный sheet, columns, quality до simulate; zero допустим отдельно | invalid sheet/mapping/negative/duplicate/zero |
| Повтор создаёт второй или перезаписывает чужой отчёт | run+step UUID output, durable receipt до no-replace link, проверка size/hash | IO injections, foreign/tampered tests, SIGKILL before/after publication |
| Temp принят за готовый результат | private receipt фиксирует output hash и строго своё temp имя; nlink2 recovery проверяет inode/dev/hash | linked-temp test, process restart |
| Уборка трогает чужие файлы | ownership flag, UUID/run/step/folder/mtime/TTL, только regular singlelink; неизвестные записи не удаляются | stale-owned vs foreign и quota tests |
| Отзыв прав не влияет на очередь | main-derived principal/epoch+automation/data; access checkpoints core/worker; unauthorized trade пропускается при выборе очереди | revoked queued test, two-user UI, actual worker queue |
| Ответ приходит после logout | main повторно authorize+epoch после await для workflow и notifications; core фильтрует торговые notices/detail/list | code review; role/lock UI и core filtering regression. Узкое окно между worker reply и logout не моделировалось отдельным timing test |
| UI не переведён | shared RU/UK/EN catalog + общий error-catalog для нового reader message | общий i18n тест сначала выявил пропуск, исправлен; UI UK/EN/Escape |
| Старый тип ответа ломается | RunSummary.trade опциональный boolean, RunDetail.tradeResult отдельный runtime-validated объект | typecheck, old workflow tests |
| Импорт переносит доверие | прежний workflowFile v1, папки null и enabled=false | import/export и workflow isolation/restore regression |

## React checklist

Новый выбор рецепта вынесен в отдельный компонент; async effect имеет cleanup, библиотека не перечитывается из-за нового объекта при каждом render. Тяжёлое чтение книги и расчёт остаются в worker/core. Поля и результат имеют labels/region, native picker сохраняется, RU/UK/EN идут через общий словарь; 1024px и Escape проверяются UI. Новые зависимости не вводились. Применён локальный vercel:react-best-practices; он не требовал разрешения или внешней публикации.

## Итог и границы

Подтверждённые дефекты выбранного пути исправлены, связанные проверки перечислены в VERIFICATION.md и W1–W14. Не найденных в этой области проблем нельзя переносить на все исторические модули. Q1–Q10, fuzzy 0.93/0.78 с margin0.06, складские бизнес-правила, SQL schema, зависимости и lockfile не менялись. Риск файловой гонки с посторонним процессом/аппаратным отказом, конечное окно хранения receipts и неподдерживаемые файловые системы описаны в DESIGN.md и пользовательской инструкции.
