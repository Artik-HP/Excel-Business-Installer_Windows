# Приёмка W1–W14 — 23.10.2026

Статус PASS относится к перечисленным локальным сценариям. Unit, реальный worker/process, UI dev/EXE и native Excel разделены; внешние и предельные проверки не подразумеваются. Финальные наборы: 1668 unit, 172 dev UI, 170 packaged UI и 2 предусмотренных skip. Все UI workers=1, последовательно со сборкой и Office.

| ID | Статус | Проверено и уровень доказательства |
|---|---|---|
| W1 | PASS | Снимок recipe, explicit update, restart, библиотека изменена с5 на9, сохранённый расчёт5. Unit + новый UI в dev и EXE. |
| W2 | PASS | Baseline и ~$ ignored, следующий стабильный XLSX один раз. Unit + UI dev/EXE. Oversized failed видим, следующая valid книга done. |
| W3 | PASS | Native chooser замокан только на синтетический путь, реальная цепочка main→worker→output; cancel без очереди/смены вкладки. Outside/hardlink/direct JSON path refusal — unit. |
| W4 | PASS | SKU001, A20 B0, fixed5 →15/5, conservation20. Source hash и ledger/documents unchanged — unit; typed report через UI dev/EXE; Excel COM read-only сверяет клетки и сумму. |
| W5 | PASS | Zero valid; неверные sheet/mapping/negative/duplicate дают failed без XLSX. Unit; ошибка видна в истории. |
| W6 | PASS | Reserve/pack/incoming совпали с manual planner (unit). Дробный fixed1.5, stock2.75 reserve1 pack0.25 incoming99, warnings equal — acceptance-probes compiled core; incoming не физический остаток. |
| W7 | PASS, scoped | Changed queued input, outside/hardlink/junction refused — unit. После restart no inherited authority. После подтверждённой публикации источник удалён, receipt позволяет только проверенный existing output — process/UI. Удаление перед первым чтением покрыто веткой отказа reader; отдельного аппаратного сценария нет. |
| W8 | PASS | Настоящий SIGKILL собственного child до публикации и после неё до журнала, новый Service/retry → один report, no temp. Unit дополнительно tampered/foreign/linked temp; UI lost-journal injection явно отдельна от kill. Повторные запросы/unfinished run guard и no-replace не создают второй файл. |
| W9 | PASS, local injection | open/rename EACCES и link ENOSPC injected в тесте, source/foreign preserved, retry sameID. Реальный диск не заполнялся; SMB и hardware fault не проверялись. |
| W10 | PASS, scoped | Running cancel до публикации — unit; queued cancel/normal shutdown — общая workflow/UI регрессия; new trade dispose/settle/reopen failed/no output — acceptance-probes. Штатный app.quit конечного EXE во время running trade на48000 строках, restart/status/source/temp limit — graceful-quit.json. Реальный SIGKILL и ограниченные temp/quota отдельно. |
| W11 | PASS, scoped | Alice/Viewer/lock и прямой запрещённый вызов — dev/EXE UI. automation без data — unit save/import/detail/run/export/list/notices refusal. Реальная worker queue со старым epoch отвергнута; новый authorized user продолжает разрешённую очередь. Demo не выполняется и не пишет demo receipt — compiled core. Main post-await notifications guard проверен по коду, отдельное timing window не моделировалось. |
| W12 | PASS | Workflow v1 export/import сохраняет recipe, enabled=false, folders=null. Прежние workflow/isolation/restore проходят full unit/UI. |
| W13 | PASS | Два открытых сеанса: один edited+undo+draft+saved/recovery, второй manual plan; background report не вытесняет их и не меняет values/revision/saved/recovery hashes. acceptance-probes. A→B→A, Save As и recovery проходят полные прежние suites. |
| W14 | PASS | RU workflow, UK/EN new fields, Escape, labels,1024px no horizontal overflow, screenshots; новые6 UI в dev/EXE. XLSX значения — ExcelJS и native Excel. |

Основные файлы: evidence/build-win-final.txt, ui-dev-final.txt, ui-packaged-final.txt, acceptance-probes.json, process-probes.json, native-excel.json. Точные команды и границы — VERIFICATION.md.
