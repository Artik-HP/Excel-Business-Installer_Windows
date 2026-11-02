# Проверки StoreFlow 5.2.0

Дата: 29.10.2026. Все результаты получены в текущем этапе, кроме явно обозначенных ограничений. Рабочие профили не использовались тестами.

| Проверка | Результат | Журнал |
|---|---|---|
| npm run typecheck | PASS | local-work/stages/20261029-guidance/typecheck.log; повторено внутри build:win |
| npm run lint | PASS | local-work/stages/20261029-guidance/lint.log; повторено внутри build:win |
| npm test | PASS — 138 файлов, 2175 тестов | unit.log; финальный повтор build-win.log |
| Новая система справки, unit | PASS — 21 тест | guidance-unit.log |
| npm run test:ui, промежуточный полный прогон из исходников | 221 PASS, 2 FAIL: два дубликата предупреждения AI; исправлены одной правкой Assistant | ui-full.log, dev-ui-results/ |
| Новые UI-сценарии в финальном пакете | PASS — 6 сценариев | ui-packaged.log: guidance.spec.ts |
| Полный UI в финальном пакете | PASS — 221 тест, 2 штатных dev-only SKIP, 0 FAIL | ui-packaged.log |
| npm run build:win -- --publish never | PASS — NSIS и Portable x64 | build-win.log |
| Финальная сборка после улучшения контраста placeholder | PASS — npm run build и повтор electron-builder, NSIS/Portable | build-final.log, package-final.log |
| verify-package | PASS — 186 compiled-файлов, 39 документов, README; MD/HTML в ASAR и внешнем docs | artifacts.json, verify-package.log |
| unpacked smoke | PASS, ok=true | smoke-unpacked.log |
| Portable smoke | PASS, ok=true | smoke-portable.log |
| SELECT_STOREFLOW_BUILD -Check | PASS, hashesValid=true, applied=false | selector-check.log |
| axe-core по всем разделам / темам финальной сборки | PASS — список нарушений пуст | axe-packaged.json |
| native-снимки Tooltip 100/125/150%, light/dark | PASS — содержательные снимки и проверка DOM-границ | screenshots/; исходники снимков в stage |

Полный packaged-набор использует EXE `local-work/stages/20261029-guidance/artifacts/win-unpacked/StoreFlow Business Manager.exe` с `--verify` и отдельными STOREFLOW_TEST_DATA. Два сценария startup-failure.spec.ts (повреждённая и слишком новая база) требуют подмены родных окон ОС через -r test/helpers/dialog-stub.cjs на обычном Electron. В пакете они штатно пропускаются; оба PASS в полном прогоне из исходников (ui-full.log).

HTML открыт из реальной папки docs упакованной программы в отдельном окне Electron при отключённой сети; поиск находит главу. Вызов кнопки открытия проверен на фиксированный путь через штатный IPC (в тесте подменён только shell.openPath, чтобы не открывать пользовательский браузер). Подробная справка не зависит от внешних ресурсов.

Настройки проверены после штатного закрытия и нового запуска на том же синтетическом профиле. FormData до/после Tooltip и контекстной статьи совпадает. Снимок бизнес-данных до/после урока совпадает. Предпросмотр/отмена, исходные файлы, формулы и оформление дополнительно покрыты существующими полными наборами.

Первые неуспешные прогоны сохранены в stage: guidance-ui-first.log и unit-first.log. Устранены неверная привязка штрихкода, доступное имя select, ошибочное ожидаемое имя шага в новом тесте, устаревшая генерация руководства. Дублирование предупреждений AI воспроизведено в assistant.spec и integrations.spec; на финальном пакете оба теста PASS. Для снимков при 150% DevTools возвращал однотонную область: тест теперь снимает NativeImage через capturePage; все шесть финальных изображений содержат интерфейс.

Ограничения: установщики не запускались; нет приёмки чистой установки/обновления, реального платного AI, физической смены DPI Windows и экранного диктора. Пакеты NotSigned. MSI в этом этапе не собирался. Сохранились нефатальные предупреждения Vite о размере основного JS и комментариях зависимостей. Полные новые тексты — на русском; основные кнопки доступны на ru/uk/en.

Контроль завершён: CURRENT.json, SQLite main, example и настоящего AppData побайтно совпадают по SHA-256 с исходной точкой (guard-before.json / guard-after.json). HEAD остаётся aaea811a0ef300618a58d4b9f08243b99876df95; commit/push/установка/переключение не выполнялись. Снимки исходников/Git: local-work/archives/20261029-guidance-initial и -final; рабочие профили в них не включены. Итог final snapshot — в его VERIFIED.json.

Итоговый source snapshot проверен реальным извлечением: **583 файла**, CRC ZIP, SHA каждого файла и Git bundle — PASS (`local-work/archives/20261029-guidance-final/VERIFIED.json`). Это снимок исходников, не копия живых баз. `git diff --check` PASS. Сводный машинный результат — RESULT.json; подписи EXE — stage/signatures.json.
