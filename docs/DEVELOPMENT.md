# Разработка и проверка StoreFlow 5.4.0

Основной проект независим от Telegram-агентов. Используйте Windows x64 и Node 24, `npm ci`. Перед изменениями прочитайте AGENTS.md/HANDOFF.md и сохраните исходники командой source-snapshot. Живые профили не включаются в снимок.

Проверки: `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:ui`, `npm run build:win`. UI использует реальные Electron-окна и синтетические профили. Не указывайте рабочий профиль через STOREFLOW_TEST_DATA. После каждого запуска сохраняйте нужные trace/screenshots: следующий Playwright-прогон очищает test-results.

Для isolated Windows output задайте STOREFLOW_BUILD_OUT внутри local-work/stages. После сборки выполните `node scripts/verify-package.mjs <каталог-сборки> <файл-json>`: проверяются версия, compiled-код, документы, PE и SHA. Серверные исходники, инструменты владельца и тесты не должны попадать в ASAR.

`scripts/build-verification.mjs <новая-метка>` создаёт отдельную проверочную сборку с одноразовым открытым ключом и отдельными якорями. Закрытый ключ не записывается. Production конфигурация восстанавливается в finally, compiled-файлы сравниваются с кандидатом; при другом расположении кандидата задайте STOREFLOW_VERIFICATION_CANDIDATE. Для packaged Playwright используйте executable, anchorRoot и codeFile из созданного `<метка>-info.json`. Такой артефакт не распространяется клиентам.

Для performance-проверки: `npm run bench:smart -- 1000,10000,50000,100000 <project-output.json>`. Если требуется короткий TEMP для синтетических данных, выберите отдельный каталог внутри проекта. Результаты описывают конкретную машину и форму данных, не любой клиентский файл.

License Manager запускается отдельно: `npm run license:manager:setup -- --directory <новый-абсолютный-каталог-вне-repo> --server-url <ваш-HTTPS-URL>`, затем `npm run license:manager` с защищённым окружением по LICENSE_SYSTEM.md. Не коммитьте закрытые ключи, токены или серверное состояние.

Optional Neon backend имеет собственный `server/neon-bridge/package.json`: `npm ci --prefix server/neon-bridge`, миграция и запуск только после выбора отдельной серверной базы. Он не нужен для desktop build. Контрактные тесты не обращаются к production Neon.

Корневой `.env` служит для локальных параметров и исключён из Git. Например, `STOREFLOW_REQUIRE_ACTIVATION_KEY=1` требует производственный открытый ключ при запуске `node --env-file=.env scripts/check-activation-key.mjs`. Для локально запущенного Neon Bridge `HOST=127.0.0.1` сохраняет доступ с этого компьютера. Если оба сервера запущены локально, оставьте `PORT` незаданным, чтобы Neon Bridge занял 8788, а сервер лицензий 17843. Обычное приложение настраивает внешние интеграции в профиле. Реквизиты Neon и действующего сервера лицензий задаются в защищённом окружении по INTEGRATIONS.md и LICENSE_SYSTEM.md.

GitHub Actions проверяет source и отдельный verification package, runtime audit, Windows installers и disposable install/upgrade/uninstall. События push включают main, feature/** и codex/**; workflow имеет только contents:read и не публикует релизы. Локально установка и обновление действующего приложения не выполняются автоматически.
