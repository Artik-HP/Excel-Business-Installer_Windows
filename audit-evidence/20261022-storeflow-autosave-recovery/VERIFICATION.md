# Проверка StoreFlow — автосохранение и восстановление, 22.10.2026

HEAD 7d171b30e361a2d8928e647a0ff17fb3cb7f0810. Baseline — фактическое dirty-дерево из 432 файлов; итог 440, изменены/добавлены 34. Прежние изменения сохранены. Source manifest: AFTER.json; архив baseline проверен извлечением.

1635 unit/integration; dev UI 165/165; финальный EXE 163 PASS, 2 skip. Полный build:win PASS. 154 compiled и все 27 поставляемых документов сверены с frozen source, включая COMMERCIAL_PLAN; внешний README точный.

| Проверка | Результат | Доказательство |
|---|---|---|
| Baseline торговли/сеансов | PASS 66/66 | evidence/logs/baseline-tests.txt |
| Typecheck и lint | PASS, отдельные проверки и финальный build | typecheck-complete.txt, lint-complete.txt, build-win-final.txt |
| Новые целевые проверки вместе с ручным v1 | PASS 52/52 | core-delivery.txt |
| Полный unit/integration | PASS 1635 | build-win-final.txt |
| Полный dev UI | PASS 165 | ui-dev-complete.txt, ui-dev-result.json |
| Полный packaged UI | PASS 163; skip 2 | ui-packaged-complete.txt, ui-packaged-result.json |
| Реальный kill приложения → новый PID → recovery без источника | PASS dev и окончательный EXE | trade-recovery.spec.ts; evidence/metadata/kill-restart.json |
| Реальный kill до публикации файла | PASS; старое поколение открывается, temp не принят | core-probes.json |
| Отзыв ожидающего запроса старого epoch | PASS; новое пространство пустое | core-probes.json |
| Фон, штатный quit, disabled/cancel, ошибка записи, crashed renderer, 20s timeout | PASS | trade-recovery.spec.ts, ui-packaged-complete.txt |
| Формат/типизация/undo/права/квота/retention/links | PASS unit и смежный UI | trade-recovery.test.ts, trade-session.test.ts, FUNCTION_MATRIX.md |
| 50k строк | PASS round-trip, undo, hidden, расчёт network/store | scale-native.json |
| Установленный Excel 12.0 | PASS 3 синтетические книги read-only | native-excel.json |
| Frozen source, package и документы | PASS | source-boundary.json, strict-package.json, package-verification.json |
| Delta forward/reverse/точные hashes | PASS | patch-verification.json |
| Рабочая БД | прежние hash/размер/точное UTC-время, WAL/SHM отсутствуют | database-final.json |

Журналы/metadata находятся в evidence/logs и evidence/metadata. 2 packaged skip относятся к startup-failure.spec.ts: подмена системных окон через -r несовместима с integrity готового EXE. Оба сценария выполнены в полном dev-прогоне. Новый shutdown дополнительно проверен в готовом EXE на нормальном выходе, отказе записи, блокировке, фоне, crashed renderer и отсутствии ответа.

## Нагрузка и границы

Один отдельный синтетический процесс: 50 000 строк, один undo и скрытый столбец; source удалён до восстановления. Копия 6414544 байт, импорт 104.61 мс, checkpoint 301.97 мс, restore 271.81 мс, анализ по магазинам 431.87 мс, всего 1413.83 мс; peak RSS 436856 KiB. Совпали hash, undo/hidden, 50 000 локальных и 500 сетевых результатов; incoming учтён один раз. Пять undo дополнительно проверены на небольшой фикстуре. Это не SLA и не проверка всех максимальных входов/недельной работы.

Excel 12.0: неизменная восстановленная книга byte-exact; изменённая книга содержит Stock 9 и SUM 9 вместо 8, native date20.10.2026, boolean и SKU001; после recovery в финальном EXE отчёт содержит 5 листов и закупку 10. Макросы/события отключены, updateLinks=0, книги read-only, пользовательские книги не открывались.

Дата проверена независимо по Value2 и NumberFormat; отображаемый текст сохранён в native-excel.json. Визуальное ######## при узком столбце само по себе не означает повреждение значения даты.

Файловые open/save и системное предупреждение timeout в UI-тестах получают управляемые ответы native API. Реальные операции с файлами и процессы приложения выполняются; это не ручная проверка всех окон Windows. ENOSPC/EACCES/rename инъецируются локально, диск не заполнялся. Внешние сервисы в регрессии — локальные имитации, не рабочие аккаунты.

Setup/Portable созданы, установка и bootstrap не запускались. Подпись: NotSigned, NotSigned, NotSigned. Windows Task Scheduler не регистрировался; background.json синтетический. Чистая Windows10/11, обновление/удаление установленной программы, другие Office, реальные облака/Telegram, платные API, удалённый CI, публикация, commit/push — NOT TESTED/не выполнялись. Рабочая установка не обновлялась.

## Сохранённые первоначальные отказы

- exclusive-temp-before-fix.txt: воспроизведено удаление чужого temp при отказе exclusive-create; исправлено флагом владения, регрессия PASS.
- ui-expanded.txt: Escape дочернего окна закрывал родительский торговый экран; onCancel теперь не распространяется родителю. Неверное имя кнопки демо было ошибкой harness; исправлено отдельно.
- ui-corrected.txt: тест начинал работу до завершения смены demo; добавлено ожидание фактического состояния настроек.
- ui-full-reviewed.txt: старый точный список Bridge не включал новый ограниченный callback. Контракт теста обновлён; исходные запреты require/nodeIntegration/sandbox сохранены.
- ui-final.txt: воспроизведён проигнорированный клик закрытия во время окончания операции. Кнопка теперь disabled на тот же период; четыре повтора исходного сценария и итоговые наборы PASS.
- same-work-before-fix.txt: восстановление собственной logical work при выключенном auto удаляло выбранную копию. Теперь ID выбранного восстановления исключён из discard-cleanup; проверены сохранность поколений и новый процесс.
- ui-timeout-close.txt/typecheck-timeout.txt: ошибки нового harness после закрытия приложения и перегрузки MessageBox. Исправлен контроль собственного процесса и типы; сценарии PASS.
- strict-package-before-ui.txt: проверочный скрипт передавал вложенные пути с прямым разделителем в Windows API чтения asar. Добавлена нормализация пути; strict-package-resolved.txt подтверждает точное совпадение всех 154 compiled-файлов и 27 документов. Продукт и сборка для этого исправления не менялись.

Окончательные журналы — build-win-final.txt, ui-dev-complete.txt и ui-packaged-complete.txt; промежуточные не заменяют их.

