# Проверки StoreFlow 0.4.9

Дата: 25.10.2026. Все новые файлы/профили — внутри проекта. Основной каталог журналов: `local-work/stages/20261025-modernization-049` (ниже STAGE). TEMP/TMP, STOREFLOW_TEST_DATA и build output изолированы. UI выполнялся workers=1 отдельно от сборки/unit/load/Office. Действующая AppData SQLite не открывалась через SQL/приложение; только metadata/SHA. Рабочие main/example не использовались тестами.

## Команды и реальные результаты

| Проверка | Уровень / результат | Доказательство в STAGE |
|---|---|---|
| Исходный `npm test` | 0.4.8: PASS, 1887 тестов / 120 файлов | unit-baseline.log, .exit=0 |
| `npm run typecheck`, `npm run lint` | Финальное дерево: PASS в повторном build:win | build-win-r2.log, .exit=0 |
| `npm test` | Финальное дерево: PASS, **1909 тестов / 120 файлов**, 60.77 с | build-win-r2.log |
| `npm run build` и `npm run licenses` | PASS, tsc/esbuild/Vite и 98 runtime notices | build-win-r2.log |
| `npm run test:ui -- --output .../ui-results-dev` | Dev UI до F049-4: **197 PASS**, 11.8 мин | ui-dev-full.log, .exit=0 |
| `npm run test:ui -- test/ui/transfer.spec.ts test/ui/workflow-trade.spec.ts test/ui/automation.spec.ts test/ui/startup-failure.spec.ts --output .../ui-results-registry` | После F049-4: **18 PASS**, 59 с; includes оба dev-only startup tests | ui-dev-registry.log, .exit=0 |
| `npm run build:win -- --publish never` | Финальные NSIS и portable x64: PASS, Electron 44.9.3 | build-win-r2.log, .exit=0 |
| `npx electron-builder --config electron-builder.cjs --win msi --x64 --prepackaged STAGE/artifacts/win-unpacked --publish never` | MSI: PASS, без установки | build-msi.log, .exit=0 |
| `node scripts/verify-package.mjs STAGE/artifacts STAGE/artifacts.json --local-no-update` | PASS: **168 compiled-файлов, 35 документов, README**, updater metadata present/checked | verify-package.log, artifacts.json |
| `node STAGE/payload-extra.cjs` | PASS: все 35 исходных и внешних docs совпадают, включая COMMERCIAL_PLAN; npm пакетов undici/fast-uri в ASAR нет | payload-extra.json |
| `npx playwright test --output .../ui-results-packaged` с STOREFLOW_PACKAGED_EXE | Финальный EXE: **195 PASS / 2 SKIP / 0 FAIL**, 10.3 мин | ui-packaged-full.log, .exit=0 |
| package-metadata.ps1 | PASS: Setup/Portable 0.4.9; unpacked/MSI 0.4.9.0, canonical 0.4.9; ProductName/Manufacturer; NotSigned | package-metadata.json |
| verify-msi-payload.ps1 | PASS: ASAR извлечён из настоящих 3 embedded cabinets и совпадает с tested EXE | msi-payload.log, msi-verify/ |
| `node scripts/smoke.mjs <unpacked EXE>` и `<portable EXE>` | PASS, отдельные синтетические профили, реальные версии Electron/Node и screenshot | smoke-unpacked.json/.exit, smoke-portable.json/.exit |
| `node --import tsx STAGE/bench-049.mts N`, N=100/1000/10000/50000 | PASS, чтение/вложения/правка/новый XLSX, SHA/формулы/нули | performance.jsonl, performance.exit=0 |
| office-readonly.ps1 | Установленный **Excel 12.0**: PASS, read-only, macros/events/links off; A5=000000003, E5=`=C5*D5`, значение 37.02, SHA неизменен | office-readonly.json, .exit=0 |
| `git diff --check` | PASS; финальное повторение перед передачей | diff-check.log/.exit |

Два packaged SKIP — startup-failure.spec.ts: им требуется dev `-r`, недоступный в готовом EXE. После последней runtime-правки они прошли в ui-dev-registry.log. Полный dev-набор **не** запускался заново после F049-4; его актуальная регрессия покрыта связанными 18 dev UI и полным набором на финальном packaged EXE. Это разделение намеренно сохраняется в отчёте.

На EXE подтверждены оба новых end-to-end теста (localhost API → main → worker → реальная синтетическая база/UI): retry/usage/clipboard и findProduct/unknown store. Также прошли контекст, права, запрет записи по текстовому «да», отмена подтверждения, вложения, safe Save As, многошаговые правки XLSX. axe-packaged.json = `[]`; просмотрены screenshots-packaged/conversation.png и dev narrow-workspace.png (390 px), layout-тесты также покрывают tablet/desktop.

## Производительность

Один новый процесс на размер, 5 столбцов, по формуле на строку. Время в мс. RSS наблюдается по фазам и каждые 20 мс, не гарантирует точный пик.

| Строк | Чтение | Вложение | Предпросмотр preserve | Сохранение | Повторное чтение | RSS МиБ |
|---:|---:|---:|---:|---:|---:|---:|
| 100 | 22 | 12 | 39 | 7 | 8 | 137 |
| 1000 | 38 | 25 | 92 | 6 | 24 | 157 |
| 10000 | 147 | 124 | 483 | 7 | 139 | 330 |
| 50000 | 537 | 566 | 5456 | 28 | 1741 | 832 |

Во всех размерах исходник SHA неизменен, формулы полностью сохранены, число строк и ведущие нули проверены. Вложение максимум 4000 знаков (на 50000 — 3976), а обработка затрагивает весь файл. Это не измерение FPS UI, не гарантия на слабом ПК и не workbook со всеми возможными объектами Excel.

## Сохранённые отказы и ограничения

- **FAIL → FIX → PASS:** unknown-filter-red.log (3 отказа), null-envelope-red.log (1), export-cap-red-r2.log (1), registry-red.log (5). Проверки не удалялись и не отключались.
- **Первый build:win FAIL:** build-win.log, build-win-r1.exit=1: 1903 PASS / 1 FAIL, EPERM rename transfer-runs.json до сценария отката. Источник блокировки Windows неизвестен. Изолированная перепроверка прошла, после чего ограниченный retry/cleanup воспроизведён инъекциями и исправлен. Повторная полная проверка 1909/1909 PASS.
- **Ошибки собственной обвязки до исправления:** typecheck.exit=2 (неподдерживаемый второй аргумент t и narrowing test union), export-cap-red.log (неполная SQL-фикстура), performance-errors.log (100 строк помещаются в 4000 знаков и не обязаны быть truncated). Исправлены в коде/обвязке, исходные журналы сохранены.
- **Metadata helper:** первоначально ожидал MSI ровно `0.4.9`, фактически WiX записал `0.4.9.0`. Теперь проверяется только 0.4.9 или та же версия с нулевой четвёртой частью, фактическая строка остаётся в отчёте. Исходный helper и failure note сохранены; продукт не пересобирался ради подгонки проверки.
- **npm audit FAIL / OPEN:** два dev-пакета (undici high, fast-uri moderate), npm-audit.json и dependency-paths.json. Отдельный открытый runtime-вопрос встроенного undici 7.29.1 описан в R049-11; отсутствие npm-пакета в ASAR не снимает его.
- **NOT TESTED:** живой платный OpenRouter, installer install/upgrade/uninstall, подпись/SmartScreen, clean VM, CI и hardware power-loss. Старые live/PASS не перенесены на 0.4.9.

Сохранность CURRENT, выбранного старого ASAR, main/example/AppData SQLite и исходной пользовательской правки docs сверяется в AFTER.json. Финальный source ZIP, его восстановление и применённая на новой копии дельта — SOURCE-DELTA.json и local-work/archives/20261025-modernization-049-final.
