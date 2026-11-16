# StoreFlow 0.4.10 — массовое перемещение из любого магазина

Дата: 26.10.2026. Выполнено поручение владельца: массовое перемещение в **AI-помощнике и разделе остатков**. Основа — проверенная 0.4.9; дополнительные лимиты чата сохранены отдельно по прямому выбору владельца.

## Получившееся поведение

- Источник и получатель выбираются среди всех активных магазинов и складов, независимо от глобального фильтра в шапке.
- Выбор отдельных строк, текущей страницы или всей серверной выборки по поиску/категории; в одном документе до 500 товаров. Сверх лимита — явный отказ, без скрытой частичной отправки.
- По каждой позиции можно задать количество. Резервы, ожидаемые поступления и товары «в пути» не считаются свободным физическим остатком.
- Общий core-предпросмотр показывает точные строки, количества, свободный остаток до отправки, физический и свободный остатки после, текущий остаток получателя и себестоимость. Чтение/подготовка не создают складские документы.
- После отдельного подтверждения создаётся один атомарный штатный transfer со статусом transit. Получение подтверждается отдельно прежней кнопкой; стоимость и партии ведёт существующий Ledger. Ошибка поздней строки откатывает весь документ, повтор UUID не списывает повторно, изменение данных после preview требует повторной подготовки.
- AI принимает строгий stockTransfer с фильтром all/search/category/skus и необязательным одинаковым количеством для выбранных позиций. В режиме «Разговор» записи нет. Текст «да» не заменяет кнопку/диалог подтверждения. Неизвестные и неоднозначные названия точек блокируют план; «Центр» и «центр» не разрешаются первым UUID.
- Права stock проверяются main/worker; renderer не получает SQL/fs. Viewer не может отправить документ прямым IPC. Переводы ru/uk/en, адаптация формы и подписи полей сохранены. Миграций/новых зависимостей нет.

## Фактическая приёмка

| Проверка | Итог | Доказательство |
|---|---|---|
| Typecheck, lint, полный unit | PASS: 1920 тестов, 121 файлов | local-work/stages/20261026-bulk-stock-transfer/final/build-win.log |
| npm run build:win | PASS, Setup + Portable, публикация выключена | build-win.log, build-win.exit |
| Дополнительный MSI | PASS | build-msi.log, build-msi.exit |
| Полный npm run test:ui на финальном EXE | PASS: 200, 2 dev-only SKIP | ui-packaged-full.log |
| Полный dev UI до последнего guard одинаковых имён | PASS: 202/202 | ../ui-dev-full.log; финальный guard перепроверен всеми unit и полным packaged-набором |
| Новый core-контракт | PASS: 11 сценариев | test/bulk-stock-transfer.test.ts; ambiguous-green.log и полный unit |
| Две точки входа, отмена/отправка/приёмка, stale preview, English/narrow, IPC viewer | PASS: 5 сценариев в полном packaged-наборе | test/ui/bulk-stock-transfer.spec.ts |
| Реальный заполненный preview, axe WCAG2A/AA/21, ширина 390 | PASS, 0 violations | visual-probe.log; screenshots-packaged/bulk-transfer-ru-preview.png и bulk-transfer-390.png |
| Версия EXE/MSI/ASAR и SHA | PASS: 0.4.10; MSI 0.4.10.0 | package-metadata.json, artifacts.json |
| Все исходные и внешние docs, включая COMMERCIAL_PLAN | PASS: 36 файлов | payload-extra.json, verify-package.log |
| MSI cabinet: извлечение app.asar и сравнение SHA с unpacked | PASS, установки нет | msi-payload.log, msi-verify |
| Unpacked и Portable smoke | PASS, изолированные профили | smoke-unpacked.json, smoke-portable.json |
| Замороженные входы сборки/тестов | PASS: 289 SHA | CODE_FREEZE_FINAL.json и AFTER.json |
| AppData/main/example SQLite и CURRENT | PASS: SHA неизменны | DATA_BOUNDARY_BEFORE_ACCEPTANCE.json и AFTER.json |

Два пропуска packaged-набора — сценарии startup-failure: повреждённая БД и БД новой версии. Они используют dev-only подмену окон ОС через -r; оба сценария прошли в полном dev-наборе. Они не считаются packaged PASS. Полный UI выполнялся одним worker, отдельно от сборки/unit/нагрузки/Office. Живой платный OpenRouter не вызывался: AI-поток проверен локальным HTTP-ответчиком через настоящее приложение и строгий парсер.

Ранние неуспехи сохранены: исходные 4 отказа из-за посторонних лимитов чата (chat-baseline.log), ошибки JSX/импорта при реализации, неверные seed-refresh/English label в первой UI-обвязке. После возврата согласованной 0.4.9 основы 104 затронутых теста PASS. Дополнительный тест неоднозначного источника сначала воспроизвёл дефект (ambiguous-red.log), после исправления PASS (ambiguous-green.log). Предыдущий промежуточный комплект и его 40 packaged-тестов находятся в родительском stage/artifacts; финальным считается только **final/artifacts**.

## Файлы и сохранность

Финальный комплект: **local-work/stages/20261026-bulk-stock-transfer/final/artifacts**. Manifest: **local-work/stages/20261026-bulk-stock-transfer/final/artifacts.json**. Рядом находятся Setup, Portable и MSI. Подробная пользовательская инструкция — [BULK_STOCK_TRANSFER_0410.md](../../docs/BULK_STOCK_TRANSFER_0410.md).

Начальный snapshot: local-work/archives/20261026-bulk-stock-transfer-initial. Финальный: local-work/archives/20261026-bulk-stock-transfer-final (ZIP CRC/SHA, Git bundle и восстановление в новый каталог). SOURCE-DELTA.json описывает применённую в изолированной копии дельту только принадлежащих этому этапу файлов; четыре внешних изменения .vscode сохранены отдельно от feature patch. Существующие старые audit-evidence, сборки и dirty-изменения не очищались. Коммит/push/установка/изменение CURRENT не выполнялись.

Отложенные лимиты: local-work/stages/20261026-bulk-stock-transfer/deferred-chat-limits содержит два полных исходника и changes.patch; они также есть в начальном snapshot. Текущий runtime использует проверенные 40 сообщений, 3 вложения, 4000 знаков на вложение, глубину версий 100. Их более поздние значения 50/5/10000/1000 **не входят** в 0.4.10.

## Запуск и границы доказательства

CURRENT остаётся на проверенной **0.4.9**, выбранной до этого этапа; пути main/example сохранены. Чтобы выбрать 0.4.10, закройте StoreFlow и выполните в PowerShell:

```powershell
Set-Location -LiteralPath 'D:\Проекты\bisness-excel-desktop\Excel-Business-Installer_Windows'
.\SELECT_STOREFLOW_BUILD.ps1 -Bundle 'local-work/stages/20261026-bulk-stock-transfer/final/artifacts' -Manifest 'local-work/stages/20261026-bulk-stock-transfer/final/artifacts.json' -Check
.\SELECT_STOREFLOW_BUILD.ps1 -Bundle 'local-work/stages/20261026-bulk-stock-transfer/final/artifacts' -Manifest 'local-work/stages/20261026-bulk-stock-transfer/final/artifacts.json'
.\OPEN_STOREFLOW.ps1
```

Selector сохраняет существующий профиль и историю выбора. Установщик отдельно запускать для такого локального перехода не нужно. Его выполнение здесь не проверялось.

NOT TESTED: clean install/upgrade/uninstall/SmartScreen; цифровая подпись (пакеты NotSigned); живой платный AI и внешние интеграции; новое испытание Office/Excel 12.0 на 0.4.10. XLSX-логика не менялась, прежние native-проверки относятся к 0.4.9. Данный этап не закрывает ранее зарегистрированные вопросы Electron/встроенного undici/dev advisories и не даёт нового заключения о коммерческой готовности. Отсутствие npm undici/fast-uri в ASAR не является доказательством безопасности встроенного runtime.

Статус объёма: **IMPLEMENTED AND VERIFIED LOCALLY** с перечисленными границами. Не запускать семь исторических промптов заново.
