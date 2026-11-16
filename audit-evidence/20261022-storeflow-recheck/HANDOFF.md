# StoreFlow — контрольный ремонт и следующий промпт

Выбор пользователя 1/2/3 выполнен: подготовлен следующий промпт, повторно проверено и исправлено текущее автосохранение, открыта отдельная тестовая сборка.

## Текущее дерево

D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows; HEAD 7d171b30e361a2d8928e647a0ff17fb3cb7f0810. Прежнее dirty-дерево сохранено. 440 frozen файлов, 4 изменены относительно принятого этапа. Commit/push нет. Исправлены устаревшая ожидающая запись при A → B → A, потеря актуального состояния после running B и дубликат при возвращении к running A. Подробности — CHANGELOG.md и SOURCE_REVIEW.md.

1640 unit/integration PASS; полный dev UI 166 PASS; торговые сеансы и восстановление в новом окончательном EXE 22 PASS. Полный build:win, typecheck/lint и проверка package PASS.

## Финальный комплект

D:\Проекты\AI_BOT\storeflow-recheck-20261022\artifacts-final

| Файл | Байт | SHA-256 |
|---|---|---|
| StoreFlow-Setup-0.4.2.exe | 121325180 | 625fa84ed8041433a2ba6890c7d1a4a076148d1e6e424c038edc011d2792ffd3 |
| StoreFlow-Portable-0.4.2.exe | 121187540 | 52298f379dcd2d66dcbcf21f7311d5a6ca39610e290ae84f81cbe7e77cdbdc14 |
| win-unpacked/StoreFlow Business Manager.exe | 246306304 | 75ab54fff282ac14161949516277cc729c327eb8900d90a4c8732650ffa8a7f5 |
| win-unpacked/resources/app.asar | 82639206 | 78812073bb0f332212d8e1459782c9cb1c295a526111f2ad6fd0d9d2750adaf0 |
| StoreFlow-Setup-0.4.2.exe.blockmap | 127424 | 2ba344668c2ccd2c25ad5ddeab287b28d7216c1226062b4354198e83b46ad772 |
| latest.yml | 347 | 0447f6a4364974ce80bbd82327f206c8ba86beca54cb38cfe228d2fda436c70f |

Подпись NotSigned. Проверен новый win-unpacked EXE; Setup/Portable не устанавливались/не запускались как bootstrap. Прежний комплект storeflow-autosave-recovery-20261022 относится к предыдущему этапу и сохранён. Рабочая установка не обновлялась.

## Открытый просмотр

Preview PID 38048, окно «StoreFlow Business Manager», профиль D:\Проекты\AI_BOT\storeflow-recheck-20261022\preview-profile, --verify. Окно оставлено для пользователя. В этом отдельном профиле подготовлена синтетическая копия: Excel → Торговые таблицы → Копии для восстановления. Не требуется искать удалённый исходник. Данные примера не являются рабочей базой. После ручного закрытия повторный запуск — D:\Проекты\AI_BOT\storeflow-recheck-20261022\OPEN_TEST_PREVIEW.ps1. Скрипт проверяет hash EXE и app.asar.

Рабочая БД только metadata/hash: 561badf68dba686d66fe7a0b6de8db00065da177e4e76e05b9ee55edcb11f519, 471040 байт, 2026-10-16T22:21:13.5040111Z; без WAL/SHM, как до запуска.

## Следующий этап

D:/Проекты/AI_BOT/STOREFLOW_TRADE_WORKFLOW_PROMPT_2026-10-22.md. Копия — NEXT_STAGE_PROMPT.md. Это отдельный подготовленный запуск: рецепт v1 + один XLSX/лист + существующий workflow → предложение перемещений и отдельный XLSX/журнал, с W1–W14. Функция следующего этапа здесь не реализовывалась.

## Доказательства и продолжение

VERIFICATION.md и FUNCTION_MATRIX.md отделяют свежие проверки от прежних. Новый полный dev UI и unit пройдены; в готовом EXE повторены все торговые сеансы/recovery, полный UI всего продукта и Office повторно не запускались.

BASELINE.json и BASELINE_STOREFLOW.zip — исходные 440 файлов текущего ремонта; архив перепроверен чтением каждой записи. AFTER.json — окончательное дерево. STAGE_DELTA.patch 899531d5689c066150d419168f3a2d5e65fb83526be231c86347a5c54ffdb059: 4 файла, forward/reverse/hashes проверены в частной копии. Патч уже применён; повторно не применять и не откатывать поверх новых изменений автоматически.

Сохранённые исходные файлы и красные traces находятся в D:\Проекты\AI_BOT\storeflow-recheck-20261022. UI-проверки завершены; открытый preview — отдельный пользовательский процесс. Ограничения — REMAINING.md.
