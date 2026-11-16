# Фактическая итоговая проверка 24.10.2026

Применён PROMPT.md. Технический разрешённый объём завершён; Electron advisory остаётся открытым из-за прямого запрета обновлять зависимости. Это не подтверждение коммерческой готовности. Все даты/время отдельных команд — ISO UTC в logs/*summary.json; контекст владельца Europe/Kiev.

| Проверка | Итог | Доказательства |
|---|---|---|
| Root typecheck/lint/unit | PASS 1731/114 файлов | logs/final-gates.json, final-unit.json |
| Clean npm ci/typecheck/lint/unit | PASS 1731/114 файлов | logs/clean-summary.json, clean-unit.json |
| Новые сценарии ошибки | 3 RED→GREEN;64 смежных PASS | integration-recovery-red/green logs |
| Мутации в отдельных копиях | PASS2/2;2 и1 ожидаемых отказа | logs/mutations.json |
| Independent T1–T3 | PASS5; месячная нагрузка1575000 ячеек, errors0 | test/trade-continuation.test.ts, history-load.json |
| Полный dev UI | PASS 180,skip0,flaky0 | logs/ui-dev-final.json |
| Полный packaged UI | PASS 178,skip2,flaky0 | logs/ui-packaged.json |
| U04 repeat | PASS 5 | logs/ui-u04-repeat.json |
| NSIS/portable/MSI build | PASS,no publish,no install | clean-builder.txt,signatures.json |
| Portable и unpacked smoke | PASS/runId, оба exit0 | clean-portable-smoke.txt,clean-unpacked-smoke.txt |
| Root build→новый пакет | PASS160 compiled/29docs/README | root-verify-package.txt |
| Freeze/root/export/ASAR/external docs | PASS483 frozen source,160 compiled,29docs включая COMMERCIAL_PLAN | strict-package.json |
| MSI metadata/read-only | PASS0.4.3.0,Win10/11x64 condition,UI/shortcut tables | msi-inspect.json |
| Source/Git snapshots | PASS480 initial/483 freeze/483 final,real restore/CRC/hash/bundle | local-work/archives/* VERIFIED.json |
| Delta на отдельной копии | PASS forward/reverse,4changed/3added/0removed | patch-verification.json |
| Данные/Git/старые файлы | PASS2847 прежних без изменения,4 ожидаемых изменения,unexpected0 | AFTER.json |
| npm audit --omit=dev | PASS0; не покрывает поставляемый Electron | clean-audit-runtime.txt |
| Полный npm audit | OPEN3 package entries, включая Electron high | npm-audit-all.json,DEPENDENCY_DECISION.md |

Исходные отказы не скрыты: baseline1720/3FAIL (2 SQLite TEMP,1 rename EPERM); U04 afterEach timeout179/1FAIL; No tests found в первой обвязке CLI. Длина SQLite TEMP воспроизведена probe252 vs240. Причина единичных EPERM/U04 не доказана; они не объявляются исправленными quarantine-патчем. Финальные наборы прошли без skip/flaky сверх двух предусмотренных dev-only случаев.

Packaged skips: startup-failure.spec.ts — a corrupt database: one readable error window, the program closes itself and the file is untouched; startup-failure.spec.ts — a database from a newer version of the program: readable message, the program closes itself, the file is not converted. Они используют dev-only подмену системных окон через -r; полный dev-набор их выполнил.

После QA изменены только два непоставляемых текста: HANDOFF и уточнение запрета зависимостей в новом промпте. Runtime/compiled/поставляемые документы остались на freeze. Финальный source snapshot и delta включают эти тексты. CURRENT сохранён на прежнем next-stage комплекте, оба профиля и его6 manifest artifacts совпадают. Свой новый комплект отдельно; установщики не запускались, подписи нет.

Byte-for-byte воспроизводимость установщиков второй независимой упаковкой НЕ устанавливалась; Office, clean VM/установка/upgrade/uninstall/SmartScreen, remote CI, реальные аккаунты/TLS attack, power-loss/SMB/экранный диктор NOT TESTED. Полные SHA-256 пакетов/ASAR/EXE — strict-package.json и FINAL_RESULT.json.
