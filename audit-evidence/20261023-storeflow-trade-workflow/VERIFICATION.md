# Проверка — 23.10.2026

Финальный результат: локальные обязательные проверки завершены. Source frozen: 446 файлов/5913162 байт, HEAD 7d171b30e361a2d8928e647a0ff17fb3cb7f0810, delta 29 файлов. Старые тесты не выданы за свежие; ниже только текущие запуски. Полный независимый Security scan не выполнялся.

| Проверка | Команда/метод | Итог |
|---|---|---|
| Type + lint | npm run typecheck; npm run lint в build:win | PASS |
| Unit | npm test в build:win | 1668 PASS,110 files;28 новых cases |
| Windows | STOREFLOW_BUILD_OUT=stage/artifacts-final; STOREFLOW_SIGN=off; npm run build:win -- --publish never | PASS; unsigned NSIS+Portable0.4.2; установка не запускалась |
| Dev UI | npm run test:ui; workers1; UPDATE_SCREENSHOTS=0 | 172 PASS |
| Final EXE UI | STOREFLOW_PACKAGED_EXE=stage/artifacts-final/win-unpacked/StoreFlow Business Manager.exe; npx playwright test; каждый launch --verify+own TEST_DATA | 170 PASS,2 skip;6 новых trade cases PASS |
| Restart/process | node process-probes.mjs | Два настоящих SIGKILL и реальный worker queue PASS |
| Fraction/session/demo/dispose | node acceptance-probes.mjs, импорт compiled final core | PASS; дробный1.5, оба open sessions/undo/recovery unchanged, demo no execution, disposed trade drains |
| Graceful quit нового trade | отдельный packaged probe | PASS — дополнительный реальный graceful quit нового trade в конечном EXE; см. evidence/graceful-quit.json. |
| Excel | native-excel.ps1, отдельный Excel.Application read-only, macros disabled/updateLinks0 | PASS;001/5/15/5;20=20; обе синтетические книги неизменны |
| Package | node scripts/verify-package.mjs <artifacts-final> <stage/package-verification.json> --local-no-update | PASS; официальный локальный пакетный verifier, не проверка install |
| Freeze/ASAR/docs | node strict-package.cjs | PASS; 157 compiled files и 28 docs совпадают byte-for-byte, README/COMMERCIAL_PLAN точны |
| Архив | node verify-baseline.cjs | PASS;440 hashes и manifest в441 file entries, без пользовательских данных |
| Delta | node tools/evidence.cjs delta | PASS forward/check/hashes/reverse/baseline restored только в собственной verify-patch копии |
| Whitespace | git -c core.autocrlf=true diff --check по29 изменённым путям | PASS; исходные лицензии/CRLF не правились |
| Рабочая БД | только Get-Item/Get-FileHash/exists WAL-SHM | PASS unchanged471040 bytes, exactmtime 2026-10-16T22:21:13.5040111Z, hash 561badf68dba686d66fe7a0b6de8db00065da177e4e76e05b9ee55edcb11f519; WAL/SHM отсутствуют |

Пакетные skip — две предусмотренные startup-failure проверки повреждённой/более новой базы: подмена системных окон через -r доступна в dev, в финальном EXE этот путь закрыт. В dev они прошли; не сбои нового workflow. Полный исторический load sweep/старые native fixtures не повторялись.

## Сохранённые промежуточные отказы

- oversized-before-fix: воспроизводимый unit FAIL — observer оставлял0 runs; исправлен на failed+done и включён в итоговые28 cases.
- typecheck-first: конфликт trade boolean/object устранён через tradeResult. typecheck-current: дублированный workflow key в evidence UI устранён через workflowId.
- ui-first: ошибочный selector Add step вместо Add a step, исправлен; первый trace сохранён в рабочей stage-папке, повтор6 PASS и оба полных финальных набора.
- build-win-before-i18n-fix:1667 PASS/1 FAIL общего каталога переводов; добавлен UK/EN для нового captured reader message, финальный1668 PASS.
- После source review добавлен post-await epoch guard notifications; предварительный успешный package сохранён отдельно, окончательный EXE пересобран и проверен заново.

Сборка предупреждает о большом renderer chunk и duplicate transitive references; gates завершились exit0. Ни зависимости, ни package-lock не менялись. Все runtime-данные синтетические. Старое пользовательское preview и установленное приложение не заменялись.

## Артефакты

| Файл | Байты | SHA-256 |
|---|---:|---|
| StoreFlow-Setup-0.4.2.exe | 121339364 | `f89c9db2091899c352a999d15c705a2ecb68904101695621b335f68e0d31891c` |
| StoreFlow-Portable-0.4.2.exe | 121201728 | `b87a7b65efd3074832d69c9befe482945afe79c692725a74c8c3da5de8007af0` |
| win-unpacked/StoreFlow Business Manager.exe | 246306304 | `bac6c28ebb4f91c54d0dec81892d7e302bc952c216a8905b95199f6bfe5ca068` |
| win-unpacked/resources/app.asar | 82707788 | `ad62d6a1499ada3796a27ebf9b6bdbfa1511e862440ceb016659fbcb16c38a85` |
| StoreFlow-Setup-0.4.2.exe.blockmap | 126810 | `79aa88c6a1f09b4fb7c552a75b5d85388325d885c8cc60772682a2d8f8fd0214` |
| latest.yml | 347 | `5e123d14056970b20cfa723f3813e98380534b38dab364c5e29627b34a03ec0c` |

Архив baseline SHA-256: 3a8b104e04f1e07c663b8a80864d831382ed39527d2fe76dc256cded95b857ad. Delta SHA-256: ef6999814911f41ad585dad77cfd21ecfc775af6d8f2519c050000c12547b45b. Полные manifests — BASELINE.json/AFTER.json; logs и JSON — evidence/.

Не проверено: clean install/upgrade/uninstall/MSI/ICE, signing/SmartScreen, удалённый CI, живые Telegram/cloud/AI/paid services, hardware/power failure/SMB и все максимальные нагрузки. Реальные отправки, публикация, commit/push не выполнялись.
