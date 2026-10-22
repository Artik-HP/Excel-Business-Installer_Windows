# Проверка StoreFlow / Excel — 22.10.2026

Разработка: `D:\Проекты\AI_BOT\repair-20261022\storeflow-work`. После всех проверок 23 исходных файла применены в основной проект `D:\Проекты\bisness-excel-desktop\Excel-Business-Installer_Windows` с проверкой исходных и итоговых SHA-256. HEAD сохранился `7810ba1deafedf53087775b9d22db0e8c8516a9a`.

| Проверка | Результат | Доказательство |
|---|---|---|
| Исходная проверка типов и lint | PASS | `evidence/storeflow-baseline-types.txt`, `storeflow-baseline-lint.txt` |
| Исходный полный набор | 1552/1552 PASS | `evidence/storeflow-baseline-tests-corrected.txt` |
| Итоговые types/lint/unit в отдельной копии | PASS; 104 файла, 1563/1563 | `evidence/storeflow-build-reviewed.txt`, Vitest 4.1.12 |
| Полный UI из исходников | 141/141 PASS, без повторов и пропусков | `evidence/storeflow-ui-final.txt` |
| Полный UI готового win-unpacked EXE | 139 PASS, 2 штатных SKIP, 0 FAIL | `evidence/storeflow-ui-packaged.txt` |
| Новые функции через настоящий интерфейс | Все 5 новых UI-сценариев PASS в обоих режимах | report quality, purchase, variants/template shortcut, comparison, invalid shortcut |
| Setup и Portable | Сборка PASS, публикация отключена | `evidence/storeflow-build-reviewed.txt`; `artifacts-reviewed` |
| Совпадение готовой программы с итоговыми исходниками | 152 compiled files, 24 docs, README совпали | `evidence/package-verification.json` |
| Перенос в основной проект | 23/23 файла совпали, конфликтов не было | `application.json`; до записи проверены clean status/HEAD и все 422 baseline файла |
| Проверки в основном проекте после переноса | npm install, typecheck, lint, 1563/1563 tests, build PASS | `evidence/primary-*.txt` |
| Совпадение готовой программы с новой сборкой основного проекта | Снова 152 compiled files / 24 docs / README PASS | `evidence/primary-package-verification.json` |
| npm audit после точечного обновления | 0 во временной и основной копиях | `evidence/storeflow-audit-final.json`, `primary-audit.json` |
| Настоящий Excel 2007 / 12.0 | 4/4 новых отчёта открыты и значения проверены | `evidence/native-excel.json` |
| Сохранность рабочей базы | SHA-256 до финального UI и после всех проверок совпал; WAL/SHM не появились | `evidence/boundary-before-ui.json`, `boundary-complete.json` |
| Прямое применение delta / итоговые хеши / reverse check | PASS | `patch-verification.json` |

Два SKIP готового EXE относятся к `startup-failure.spec.ts`: повреждённая база и база более новой версии. Эти тесты перехватывают окна ОС через Node `-r`; предохранители готового EXE не позволяют такой способ подмены. Оба сценария прошли в полном исходном прогоне. Новых пропусков не добавляли.

Четыре синтетических отчёта проверены отдельным экземпляром Excel с отключёнными макросами/связями, только для чтения: comparison-report, purchase-report, quality-report, typed-report. Проверены артикул 001, purchase 10, available 1, исходная строка 2 и значения 0/0.3/false. Созданные исходники не менялись. Реальные книги из Downloads не использовались.

Первый запуск изолированной копии выявил отсутствие штатного `test/fixtures/v1-demo.sqlite`; это дефект состава копии, не продукта. Копия дополнена этой Git-tracked синтетической fixture и служебными index.html/electron-builder.cjs/.gitattributes; манифест и архив baseline обновлены. Первоначальные логи 21 отказа сохранены. Ошибочные названия контролов в новых UI-тестах исправлены после чтения реального UI. Все окончательные прогоны зелёные. Новый guard локализованных ошибок потребовал десять ru/uk/en записей; проверка не отключалась.

Локальный verifier запущен с `--local-no-update`: отсутствие latest.yml при `--publish never` явно указано, payload-проверки не отключены. Setup и Portable имеют статус NotSigned. Установщики не запускались, рабочая установка не заменялась, remote CI и чистая Windows не проверены.

Контрольная сумма рабочей базы: `561BADF68DBA686D66FE7A0B6DE8DB00065DA177E4E76E05B9EE55EDCB11F519`. Открытие этой базы приложением или SQLite не выполнялось, только чтение метаданных/хеша.
