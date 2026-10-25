# Проверки контрольного ремонта

1640 unit/integration PASS; полный dev UI 166 PASS; торговые сеансы и восстановление в новом окончательном EXE 22 PASS. Полный build:win, typecheck/lint и проверка package PASS.

Все свежие runtime-проверки используют отдельные синтетические профили. Старые отчёты сохранены, их числа не считаются новым запуском.

| Проверка | Результат | Журнал/metadata |
|---|---|---|
| Исходные targeted unit | 52 PASS | targeted-unit.txt |
| Воспроизведение до исправления | 3 FAIL ожидаемо; 6 skip из-за фильтра | revert-before-fix.txt |
| Воспроизведение в прежнем EXE | FAIL: восстановилось 20 вместо 10 | revert-ui-before-fix.txt и trace в рабочей папке |
| Исправленные targeted unit | 57 PASS | revert-fixed-unit.txt |
| Исходный UI после исправления | 1 PASS dev | revert-ui-fixed-dev.txt |
| Typecheck/lint/full unit/build:win | PASS; 1640 unit | build-win.txt, build-win-result.json, exit 0 |
| Полный dev UI | 166 PASS | ui-dev.txt, ui-dev-result.json, exit 0 |
| Все trade-recovery/trade-session в новом EXE | 22 PASS | ui-packaged-trading.txt, ui-packaged-result.json, exit 0 |
| Содержимое app.asar и документы | 154 compiled/27 документов exact | strict-package.json, package-verification.json |
| Baseline-архив | 440 записей прочитаны и hash проверен | SHA-256 83ed2323ed9119b6e4734ef8deea8543644abcfcee157c845020cea86cd24897 |
| Delta forward/reverse | PASS 4 файла | patch-verification.json |
| Preview | окно подтверждено, PID 38048 | preview.json |
| Рабочая БД | SHA/размер/UTC и WAL/SHM прежние | database-before.json, database-after-preview.json |

Полный packaged UI всего приложения, новый 50k benchmark, установленный Office, чистая установка, upgrade/uninstall, SmartScreen/подпись, настоящие внешние аккаунты/доставка и CI в этом ремонте NOT TESTED/не выполнялись. Предыдущие полный packaged 163 PASS+2 skip и Office 3 книги относятся к прежней сборке и остаются в её отчёте. В новых UI-кейсах native-диалоги получают управляемые ответы; приложение и файловые операции настоящие.

Подписи нового комплекта: StoreFlow-Setup-0.4.2.exe: NotSigned; StoreFlow-Portable-0.4.2.exe: NotSigned; win-unpacked/StoreFlow Business Manager.exe: NotSigned. Setup/Portable созданы, не установлены и не запускались как bootstrap. Все старые сборки сохранены.

Рабочая папка журналов и красного trace: D:\Проекты\AI_BOT\storeflow-recheck-20261022; копии txt/json — evidence/logs и evidence/metadata. Пользовательские файлы и рабочая БД не открывались приложением.
