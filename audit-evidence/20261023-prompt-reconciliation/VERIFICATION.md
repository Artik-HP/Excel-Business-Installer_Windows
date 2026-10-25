# Проверки текущего этапа — 23.10.2026

Все команды из Git-root StoreFlow, кроме Git apply/clone, явно выполнявшихся в частных проверочных каталогах.

| Команда/проверка | Свежий результат | Журнал |
| --- | --- | --- |
| npm run typecheck | exit 0 | typecheck.txt / STATIC_CHECKS.json |
| npm run lint после последней правки инструмента | exit 0 | lint-final.txt / lint-final.exit |
| vitest run test/local-launcher.test.ts | 35/35 PASS, 21.52 s | launcher-tests.txt |
| Windows PowerShell 5.1 OPEN_STOREFLOW -Check / -Example -Check | exit 0 / 0, профили и runtime проверены без запуска | launcher-main-check.txt / launcher-example-check.txt |
| SELECT_STOREFLOW_BUILD по CURRENT -Check | exit 0, смена не применяется | selector-check.txt |
| verify-package.mjs current bundle --local-no-update | exit 0; 157 compiled, 28 packaged docs, README | package-verification.json |
| source-snapshot --out local-work/archives/20261023-prompt-reconciliation-final | exit 0; 469 файлов, ZIP CRC/hash, реальное извлечение | source-snapshot-final.txt / VERIFIED.json |
| source-snapshot --check local-work/archives/20261023-prompt-reconciliation-final | exit 0; проверка без записи в snapshot | source-snapshot-check-final.txt |
| git clone --config core.longpaths=true + overlay SOURCE.zip | PASS: HEAD, 469 hash, tracked patch byte equality | GIT_RESTORE_VERIFICATION.json |
| STAGE_DELTA и PARENT_VSCODE forward/apply/hash/reverse | PASS: 11 + 4 файла, исходные байты восстановлены | PATCH_VERIFICATION.json |
| Граница до/после | allOk=true; лишних изменений/пропаж нет | AFTER.json |

## Промежуточные отказы

1. Первый обычный git clone в глубоком частном каталоге отказал на длинном пути старого UI evidence (Filename too long). Bundle оказался корректным; исходный отказ сохранён в git-restore.txt. Исправлена инструкция создаваемых новых snapshot: git clone --config core.longpaths=true. Окончательный clone проверен успешно; параметр записан только в новую восстановленную копию, глобальный Git и Windows не менялись. Первоначальный source snapshot и частичная копия сохранены отдельно, окончательный комплект имеет суффикс -final.

2. Первая проверка stage patch выявила различие CRLF/LF при глобальном core.autocrlf=true: содержимое HANDOFF было тем же, но байты после apply отличались. Это отказ обвязки, а не дефект продукта. Создан новый частный стенд; diff/apply выполнены с -c core.autocrlf=false. Прямое/обратное применение затем сохранило точные байты. Исходные patch-verification.txt и STAGE_DELTA-first.patch сохранены, финальные результаты отдельно. Рабочий проект патчами не изменялся.

## Границы

Не выполнялись новый полный npm test, runtime UI, реальный F5, запуск нового пункта Пуск, новый build:win/install/upgrade/uninstall, Office, внешние сервисы, CI, подпись/SmartScreen, power-loss и ранний quit. Изменены локальные инструменты/инструкции и IDE, поставляемые runtime/docs не менялись. Существующий пакет повторно проверен, а не пересобран. Базы main/example/рабочая AppData не открывались SQL и не копировались в новые проверки. Пользовательский процесс StoreFlow оставлен.
