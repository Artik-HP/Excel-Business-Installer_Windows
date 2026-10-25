# StoreFlow — автосохранение и восстановление, передача 22.10.2026

Промпт применён в D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows. HEAD 7d171b30e361a2d8928e647a0ff17fb3cb7f0810; commit/push нет. Baseline — 432 файлов из dirty-дерева с предыдущими изменениями, итог 440. Текущий этап изменил/добавил 34 файлов. Не подменять это дерево чистым HEAD.

В Excel → Торговые таблицы доступны переключатель автосохранения, отдельный статус копии, список восстановления, Позже/удаление/fallback. Рабочие данные, настройки и undo восстанавливаются без исходников. Первый manual save после recovery выбирает новый файл; расчёты выполняются заново. Выход/фон/lock, ошибки/отмена, квота/retention/owner/demo проверены. Исправлены удаление чужого temp при EEXIST, Escape вложенного диалога, проигнорированное закрытие во время операции и удаление выбранной копии при восстановлении той же работы с выключенным auto. Руководство: docs/TRADING_AUTOSAVE_RECOVERY_20261022.md.

1635 unit/integration; dev UI 165/165; финальный EXE 163 PASS, 2 skip. Полный build:win PASS. 154 compiled и все 27 поставляемых документов сверены с frozen source, включая COMMERCIAL_PLAN; внешний README точный.

## Окончательная локальная сборка

D:\Проекты\AI_BOT\storeflow-autosave-recovery-20261022\artifacts-final

| Артефакт | Байт | SHA-256 |
|---|---|---|
| StoreFlow-Setup-0.4.2.exe | 121325897 | 6966d3ce26ee8838fb21a0126e1754f4fb6ea93a876f871ba385cd469d7be724 |
| StoreFlow-Portable-0.4.2.exe | 121188261 | 7b36eed89cecba41f936ee248498eb868079fd7f0a45699faaebecfed57966a5 |
| win-unpacked/StoreFlow Business Manager.exe | 246306304 | a3509fb6179233fb42ad7491f1423c59c2bca484b789bdffdfeb5fbde6ba1901 |
| win-unpacked/resources/app.asar | 82638445 | c8e4f239d7b2a38e6c5993240946b37c5badc3d19ef5dfbd25baa79061febcd0 |
| StoreFlow-Setup-0.4.2.exe.blockmap | 126823 | 358bf073e71d2560750d66fd62154269b306bc69b67213c4eda7c2d6795701bf |
| latest.yml | 347 | 9c6448f1ecdd2450c9b9d19be4bf2f44c40c4bb66d6e64b5fe4d64a010ada81a |

Подписи: StoreFlow-Setup-0.4.2.exe: NotSigned; StoreFlow-Portable-0.4.2.exe: NotSigned; win-unpacked/StoreFlow Business Manager.exe: NotSigned. Setup/Portable построены, не установлены/не запущены как bootstrap. Проверялся win-unpacked в отдельном профиле и с --verify. app.asar и compiled payload проверены, это не проверка только имени EXE. Рабочая установка не обновлялась; updater не публиковался.

Ручной preview подготовлен, автоматически не запускался:

    & 'D:\Проекты\AI_BOT\storeflow-autosave-recovery-20261022\OPEN_TEST_PREVIEW.ps1'

Он выбирает отдельный preview-profile и --verify. Обычный запуск EXE без этих условий обращается к рабочему userData. Синтетический пример — evidence/fixtures/recovered.sftsession; исходник не нужен.

## Доказательства и ограничения

VERIFICATION.md, FUNCTION_MATRIX.md, SOURCE_REVIEW.md и evidence связывают проверки с source-delivery/AFTER. Excel 12.0: 3 синтетические книги read-only, макросы/события/links выключены. 50k: 6414544 байт, checkpoint 301.97 мс, restore 271.81 мс, peak RSS 436856 KiB; не SLA.

Рабочая БД проверялась только metadata/hash: 561badf68dba686d66fe7a0b6de8db00065da177e4e76e05b9ee55edcb11f519, 471040 байт, 2026-10-16T22:21:13.5040111Z, без WAL/SHM. Package/lock/notices byte-exact. Складские документы, AI_BOT runtime и зависимости не менялись. Реальные внешние аккаунты/доставка, регистрация Task Scheduler, CI/публикация, установка/обновление/сертификаты не использовались.

## Продолжение и возврат

BASELINE.json и BASELINE_STOREFLOW.zip восстанавливают исходные 432 файлов. Архив извлечён и проверен. STAGE_DELTA.patch SHA-256 c041b0e149d68d6940eb4d7ea1b4e07da9e6a29b0cef8b032e7be3e12a67ec49, 34 файлов, forward/reverse/hashes проверены в частной копии. **Патч уже применён к рабочему проекту; повторно не применять.** Возврат не выполнять поверх текущих изменений автоматически.

Рабочая папка D:\Проекты\AI_BOT\storeflow-autosave-recovery-20261022; окончательный frozen snapshot source-delivery, source-reviewed — промежуточный. Первые красные журналы и traces сохранены. CHECKPOINT помечает завершение только после всех финальных доказательств. Следующие направления и эксплуатационные границы — REMAINING.md.

