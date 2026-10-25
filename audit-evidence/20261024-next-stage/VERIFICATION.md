# Свежие проверки 24.10

Git-root — Excel-Business-Installer_Windows. Все новые TEMP/TMP/output/screenshots/профили находятся в local-work/stages/20261024-next-stage. UI workers1, последовательно с unit/build и другим UI. Рабочая AppData БД — только metadata/hash, main/example не запускались в тестах.

| Проверка | Команда / журнал | Результат |
|---|---|---|
| Initial recovery snapshot | storeflow-source-snapshot --out ...-initial | PASS470/hash/CRC/bundle/restore |
| Выбор ready0.4.2 | SELECT_STOREFLOW_BUILD -Check, затем apply; оба OPEN -Check | PASS, selection-applied.txt |
| Static | npm run typecheck; npm run lint | PASS; первоначальные две unused variables теста исправлены |
| Targeted unit | trade-next/trading/templates/errors/migrations/permissions | PASS107, затем109 после расширения |
| Targeted UI | playwright trade-next.spec.ts | PASS4; затем5/5 за20.4с с crash recovery |
| Полный unit первый | npm test / unit-full.txt | FAIL2: uk label и календарный workflow fixture |
| Исходная календарная ошибка | private initial470, vitest workflow -t creates order drafts | FAIL тот же skipped, до наших изменений |
| Исправление двух отказов | locales/workflow targeted | PASS64, production purchasing unchanged |
| Первый Windows pipeline | build-win-attempt1.txt | FAIL: EPERM rename synthetic integrations.json; код IntegrationStore неизменён |
| Отдельная проверка интеграций | telegram-rename-recheck.txt | PASS14 |
| Final Windows pipeline | npm run build:win -- --publish never | PASS: typecheck/lint,1723 unit/112файлов, build/licenses, NSIS/Portable0.4.3 |
| Package verify | verify-package.mjs ... --local-no-update | PASS160 compiled,29docs,README,6artifact hashes |
| Strict frozen package | strict-package.cjs | PASS480 source,29docs including COMMERCIAL_PLAN source/ASAR/external, external README |
| Source delta | source-delta.cjs | PASS470→480→470,26changed/10added, no removal |
| Full dev UI | full-ui.ps1, ui-dev.txt/json | PASS180/180, без skipped/unexpected/flaky/errors |
| Full packaged UI | тот же runner/new EXE --verify/own profile | PASS178,2 dev-only skip,0 flaky/unexpected/errors |
| Нативное холодное закрытие | native-close.ps1/own PID/window WM_CLOSE | PASS3/3,exit0,без timeout/оставшихся дочерних процессов |
| Настоящие даты XLSX | native-date-probe.mjs, compiled reader/planner | PASS3/3:2026-10-24 и11-03 входят,11-04 исключена; исходные хеши прежние; не Office COM |
| Финальные selector/boundary/source check | runner/source --check/boundary.cjs | PASS:0.4.3 selected, оба launcher -Check, AFTER.ok=true, source480 match, staged patch/защищённые данные сохранены |

Календарная причина: workflow fixture задавал продажи относительно scheduler.clock(14.10), а реальный purchasing.plan использует Date.now(). 24.10 часть продаж выпала из окна, рекомендация не создавалась. Только fixture для этого теста теперь привязан к используемым purchasing часам; логика закупки и engine не менялись. Независимое исходное воспроизведение сохранено, тест не пропущен и не ослаблен.

Подпись uk «Провести комплект» совпадала с ru, и completeness-тест это обнаружил. Украинская подпись стала «Відправити комплект»; повтор locales/workflow64 PASS. Первый lint тоже сохранён, это ошибка тестовых переменных, не подавление правила.

EPERM в неизменённом IntegrationStore возник в setup синтетического теста; причина не установлена. Отдельный14 и повторный1723 PASS, полный pipeline остановлен при отказе и реально выполнен заново, старый журнал не затёрт. Это не объявляется исправлением интеграционного хранилища.

Исходные ошибки: unit-full.txt, workflow-before-reproduction.txt/json, lint-first.txt, missing-errors-first.json, build-win-attempt1*. Финальные статические доказательства: build-win.txt/result, strict-package.txt/json, package-verification.txt, patch-verification.json. Подробные trace/output — в собственном stage.

NOT TESTED: установщик/upgrade/uninstall и Portable wrapper как установленная программа, clean WindowsVM, signing/SmartScreen, CI, Office COM, live external accounts/messages/paid models, SMB/hardware/power-loss. UI использует локальные синтетические интеграции. Node24.21.0/npm11.19.0, Electron44.7.0, builder26.15.3; зависимости runtime98 не обновлялись.

Две packaged skip — только startup-failure сценарии с dev-only подменой системного диалога через -r. Production fuses такую подмену запрещают; в full dev эти два сценария прошли. Ни одного нового T1–T3 теста не пропущено. Native close — три настоящих холодных запуска собственного синтетического профиля с Win32 WM_CLOSE; это проверка обычного закрытия, не установка.

Итоговые машинные доказательства: [FINAL_RESULT.json](FINAL_RESULT.json), [AFTER.json](AFTER.json), [native-close.json](native-close.json), [native-dates.json](native-dates.json), [final-selection-applied.txt](final-selection-applied.txt).

Финальная проверка документации: [link-check.json](link-check.json) — 147 локальных ссылок в 21 изменённом/новом Markdown-файле, отсутствующих целей нет. [diff-check.json](diff-check.json) — git diff --check для 26 изменённых tracked source-файлов, exit0; Git сообщает только о своей будущей нормализации LF→CRLF. Новые файлы отдельно включены в проверенный source snapshot и forward/reverse delta.
