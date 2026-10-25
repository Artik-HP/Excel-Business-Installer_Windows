# Свежие проверки этапа

Все команды выполнялись из Git-root. UI — последовательно, workers=1, вне unit/build и других UI. TEMP/TMP, screenshots, output и профили каждого прогона находятся в `local-work/stages/20261023-early-close`. Рабочие main/example/AppData не использовались в тестах. Уровень проверки не распространяется на установку или реальные внешние сервисы.

| Уровень | Команда / доказательство | Результат |
|---|---|---|
| Source baseline | `node scripts/storeflow-source-snapshot.cjs --out local-work/archives/20261023-early-close-initial` | PASS, 469 файлов, restore/hash/bundle |
| Dev Electron, исходная ошибка | `node audit-evidence/20261023-early-close/run-probe.cjs baseline` | Ожидаемый FAIL продукта: потерянный prepare, warning через 20 секунд; выход 0 после синтетического явного выбора Exit |
| Dev Electron, исправление | `node audit-evidence/20261023-early-close/run-probe.cjs fixed` | PASS, close → will-quit 369 мс, reply true, warning отсутствует, exit 0 |
| Static | `npm run typecheck`, `npm run lint`, `npm run build` | Первые typecheck-ошибки были в новом тесте: сначала отсутствующее поле env, затем ProcessEnv с undefined. Исправлены через фильтрацию строк; финальный typecheck PASS. Lint/build PASS |
| Targeted dev UI | `npx playwright test test/ui/early-close.spec.ts --workers=1 --output=<stage>/ui-targeted --reporter=list,json` | PASS 3/3, 25.8 с, 0 unexpected/skipped/flaky/errors |
| Полный dev UI | `npx playwright test --workers=1 --output=<stage>/ui-dev --reporter=list,json` | PASS 175/175, 587655 мс, 0 unexpected/skipped/flaky/errors, exit 0 |
| Windows pipeline | `npm run build:win -- --publish never`, абсолютный `STOREFLOW_BUILD_OUT`, `STOREFLOW_SIGN=off` | PASS exit 0: typecheck/lint, 1703 unit в 111 файлах, build/licenses, NSIS/Portable |
| Package payload | `node scripts/verify-package.mjs <stage>/artifacts-final <stage>/artifacts.json --local-no-update` | PASS: 157 compiled-файлов, 28 docs, README, 6 непустых manifest-файлов с SHA-256; latest.yml локально создан |
| Полная frozen-сверка | `node audit-evidence/20261023-early-close/strict-package.cjs` | PASS: 470 source-файлов; 28 docs включая COMMERCIAL_PLAN source/ASAR/external; внешний README совпадает |
| Source restore/delta | финальный snapshot и `node .../source-delta.cjs` | PASS: 470 восстановленных файлов, bundle/CRC/hash; forward/reverse apply 469 → 470 → 469 |
| Полный packaged UI | `verify-packaged.ps1`: новый EXE, --verify, `STOREFLOW_PACKAGED_EXE`, свой output | PASS 173, 2 dev-only skip, 524925 мс, 0 unexpected/flaky/errors, exit 0 |
| Холодное нативное закрытие | `native-close.ps1`: 3 самостоятельных профиля, Win32 WM_CLOSE только окну собственного PID, без подмены обработчиков | PASS 3/3, exit 0, после запроса 384/440/466 мс, timeout отсутствует, дочерних процессов не осталось |
| Selector | `SELECT_STOREFLOW_BUILD.ps1 -Bundle <new> -Manifest <new> -Check` | PASS, только чтение: 6 hashes, 14 runtime-файлов, applied=false |
| Финальные границы | snapshot --check, boundary.cjs, AFTER.json | PASS: source470/frozen совпали, HEAD, AppData metadata/hash, CURRENT/main/example, старые EXE/ASAR, bot106, пользовательские PID сохранены |
| Финальная документация | Проверка относительных ссылок и scoped `git diff --check` | PASS: 72 ссылки в 12 файлах, отсутствующих целей нет, ошибок whitespace нет; Git предупредил только о будущей LF→CRLF-нормализации |

Журналы: `typecheck-initial.txt`, `typecheck-fixed.txt`, `typecheck-final.txt`, `lint-initial.txt`, `build-initial.txt`, `ui-targeted.txt/json`, `ui-dev.txt/json`, `build-win.txt`, `build-win-result.json`, `package-verification.txt`, `strict-package.txt/json`, `ui-packaged.txt/json`. Подробные trace/screenshots/close-state — в собственных output-папках этапа.

Дополнительная strict-проверка сначала ожидала README внутри ASAR и остановилась. Это ошибочное ожидание обвязки: действующий electron-builder исключает README из ASAR стандартным правилом, а extraFiles кладёт его рядом с EXE. Фактическая внешняя поставка совпадает с frozen README. Исходный отказ сохранён в `strict-package-before-harness-fix.txt`; после исправления только обвязки strict PASS. Перепаковка неизменённого runtime не требовалась.

Ещё две ошибки обвязки — коллизия регистрозависимого имени baseline на Windows и Git apply в подпапке родительского репозитория — документированы в DESIGN/CHANGELOG. Проверки хешей не позволили принять ложный результат. Они не выдаются за новые runtime-дефекты продукта.

Первый native-скрипт использовал .NET CloseMainWindow/MainWindowHandle после обязательного скрытого запуска. Главное видимое окно не нашлось; запрос закрытия вообще не был отправлен, собственный тестовый PID 20384 и его точные дети остановлены по таймауту. Доказательства `native-close-first-harness.json/txt` сохранены. Исправленная обвязка находит Chrome_WidgetWin_1 с точным title и собственным PID через EnumWindows, отправляет WM_CLOSE только ему, окна не показывает. Три новые уникальные проверки прошли без принудительной остановки. Это изменение только тестовой обвязки; runtime/сборка/исходный freeze не менялись, полные UI-наборы не повторялись без причины.

Два packaged skip находятся в `startup-failure.spec.ts`: его dev-подмена OS-диалога через -r не поддерживается production fuses. Оба сценария прошли в полном dev-прогоне. Остальные 173 packaged-теста, включая все новые ранние close и весь trade-recovery, выполнены.

Среда: Node 24.21.0, npm 11.19.0, Electron 44.7.0, electron-builder 26.15.3, Vitest 4.1.12, текущий Windows build 10.0.26300. Предупреждения сборки о Rollup-аннотации Zod/размере renderer chunk сохранены; код завершения 0. Файлы зависимостей/версии не изменялись.

NOT TESTED в этом этапе: запуск setup/portable-wrapper как установленной программы, upgrade/uninstall, чистая Windows VM, подпись/SmartScreen, CI, Office COM, реальные внешние аккаунты/отправки/платные запросы и аппаратный power-loss. Полный UI содержит локальные синтетические integration-серверы, а не живые сервисы.
