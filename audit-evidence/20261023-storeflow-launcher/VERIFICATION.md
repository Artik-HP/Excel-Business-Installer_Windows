# Проверка текущего этапа — 23.10.2026

Все команды выполнялись из `D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows`. Ниже свежие результаты этого этапа; прежние 172 dev UI / 170 packaged UI не повторялись целиком.

| Проверка | Результат |
|---|---|
| Старый `-Check` | Дефект воспроизведён: отсутствующий профиль создавался; reproduction.json |
| Новые Windows PowerShell проверки | 35 сценариев; входят в общий npm test. Два варианта записи критического пути тоже хешируются |
| Typecheck | PASS: npm run typecheck |
| Lint | PASS: npm run lint |
| Полный unit | PASS: npm test — 1703 passed / 111 files |
| Packaged UI | PASS: 6 tests, 25.7 s; STOREFLOW_PACKAGED_EXE указывает на перенесённый актуальный EXE, профили в отдельном TEMP под текущим этапом |
| Main recovery | PASS: копия профиля main, 1 recovery → 1 таблица, revision 0. Хеш исходной main SQLite неизменён в этой проверке |
| Пример | PASS: копия example → реальный интерфейс/main/worker → XLSX, SKU 001, количество 5, результат 15/5. SHA-256 входной книги сохранён |
| Запрет смены при работающем приложении | PASS: реальный EXE с копией main, exit 1, CURRENT.json без изменений |
| Выбор / возврат / отказ File.Replace | PASS: синтетические комплекты в local-work/launcher-tests; exact backup, нынешние профили сохранены, JSON после отказа цел, временный файл убран |
| Реальный manifest | PASS: шесть файлов проверены selector в -Check; повторный выбор текущего комплекта — no-op |
| Проверка пакета | PASS: scripts/verify-package.mjs, compiled payload/docs совпадают, существующие бинарники сохранены |
| Реальные ярлыки | PASS: холодный Windows Shell запуск обоих ярлыков, exit 0, правильные EXE и профили, нативные окна найдены; пример после загрузки закрыт, main оставлен открытым |
| Прежние исходники | PASS: 365 существовавших src/test/package файлов совпали с сохранённым manifest; новый test/local-launcher.test.ts добавлен отдельно |
| Telegram-бот | PASS: 106 runtime/source/package файлов совпали по SHA-256 |
| Рабочая БД AppData | PASS: 471040 bytes, UTC 2026-10-16T22:21:13.5040111Z, SHA-256 561badf68dba686d66fe7a0b6de8db00065da177e4e76e05b9ee55edcb11f519, WAL/SHM отсутствуют. Только метаданные/хеш |
| Git | HEAD 7d171b30e361a2d8928e647a0ff17fb3cb7f0810 сохранён; commit/push отсутствуют, прежние dirty changes сохранены |

## Команды

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\OPEN_STOREFLOW.ps1 -Check
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\OPEN_STOREFLOW.ps1 -Example -Check
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\SELECT_STOREFLOW_BUILD.ps1 -Bundle local-work/stages/storeflow-trade-workflow-20261023/artifacts-final -Manifest local-work/stages/storeflow-trade-workflow-20261023/artifacts.json -Check
npm run typecheck
npm run lint
npm test
# STOREFLOW_PACKAGED_EXE = актуальный win-unpacked/StoreFlow Business Manager.exe
# TEMP/TMP = local-work/launcher-20261023/ui-temp
npx playwright test test/ui/workflow-trade.spec.ts --output local-work/launcher-20261023/ui-results
node scripts/verify-package.mjs local-work/stages/storeflow-trade-workflow-20261023/artifacts-final local-work/launcher-20261023/package-verification.json --local-no-update
node local-work/launcher-20261023/qa-launcher.mjs
```

Последняя QA-команда создаёт новые копии профилей и новый отчёт XLSX в папке примера. Повторять для просмотра результата не нужно. Результаты уже сохранены в evidence/qa-launcher.json и launcher-workflow.png. Проверка настоящих ярлыков — check-shortcuts.ps1/shortcuts-live.json, она запускает приложение.

## Промежуточные отказы и исправления

1. Старый launcher воспроизводимо создавал профиль при `-Check`. Исправлено, snapshot файловых путей/mtime/SHA-256 после проверки не меняется.
2. Первый набор новых тестов выявил искажённый машинный вывод русских путей PowerShell 5.1. Установлен UTF-8 для stdout; исходные ps1 сохранены с BOM.
3. В тестах блокировок вложенный PowerShell-скрипт не передавал exit code родителю. Обёртка исправлена: `exit $LASTEXITCODE`. Сам отказ и сохранность JSON затем проверены отдельно.
4. QA-проверка сообщения отказа сначала не учитывала перенос строки PowerShell внутри слова StoreFlow. Нормализован только текст проверки; реальный запрет смены сработал сразу.
5. Первое немедленное закрытие только созданного окна примера дождалось timeout. Свой процесс примера остановлен после неуспешного обычного закрытия. При повторе с ожиданием загрузки пример закрылся штатно. Этот случай записан как OPEN в OPEN_ISSUES.md, бизнес-код не менялся.
6. Дополнительное ревью проверило эквивалентные записи путей manifest: хеширование обязательно по каноническим абсолютным путям, а не по исходной строке имени. Добавлены две регрессии, общий итог — 1703 теста.

Исходные логи отказов сохранены рядом с итоговыми. STAGE_DELTA.patch содержит только изменения текущего этапа, без прежних функциональных доработок.

## Границы

В этом этапе не запускались новый build:win, установка/удаление, подпись/SmartScreen, чистая Windows VM, CI, live integrations или native Excel COM. XLSX прочитан ExcelJS; проверка Excel 12.0 относится к предыдущему этапу layout. Наличие и непустое содержимое 14 компонентов Electron не означает проверку их SHA-256: launcher хеширует EXE/ASAR, selector — все перечисленные файлы manifest.

Визуальное подтверждение MessageBox при ошибке launcher не выполнялось. Native window/last-launch.json сами по себе не доказывают готовность renderer: реальная функциональная проверка выполнена отдельно через Playwright. Остаётся случай раннего закрытия, описанный в OPEN_ISSUES.md.
