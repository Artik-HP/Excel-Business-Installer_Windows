# StoreFlow 5.5.1 C4: точечное обновление зависимости, 04.11.2026

Статус: **PASS_WITH_LIMITATIONS**. Выбранный этап закрыт. Окончательный комплект C4 — `local-work/stages/20261104-dependency-review/artifacts-release`; C3 сохранён как предшествующий кандидат.

## Основание и исходная точка

Продолжение запроса полного аудита/исправлений. HEAD `87f5636486c7b176dbda42b813acf97beaf717c3`, ветка `codex/full-audit-5-5-1`. C3 уже содержал позднюю правку F06 и полный packaged GUI 241 PASS / 2 source-only SKIP. Прежний финальный ответ чата описывал C2; актуальный HANDOFF прочитан заново. Новые результаты C4 не выводятся из старых чисел C2/C3.

Исходное dirty-дерево сохранено: `local-work/archives/20261104-dependency-review-initial`, 681 файл, CRC/SHA/Git bundle и восстановление PASS. Git status и новые защищённые SHA зафиксированы до изменений в текущем stage. Реальные базы через SQL или приложение не открываются. Оригинал передачи — `originals/HANDOFF.md`.

## Причина и исправление

Свежий `npm audit --json` воспроизвёл 30 moderate / 0 high / 0 critical. Это цепочки одного advisory, а не 30 независимых дефектов приложения. [Публикация автора](https://github.com/isaacs/minimatch/security/advisories/GHSA-g3hv-75wg-m249) описывает рост globParts при optimizationLevel >= 2; [GitHub Advisory Database](https://github.com/advisories/GHSA-g3hv-75wg-m249) маркирует диапазон `<11.0.1`. [Changelog 11.0](https://github.com/isaacs/minimatch/blob/v11.0.3/changelog.md) фиксирует замену RegExp на Matcher, удаление makeRe/regexp и изменение набора API. Глобальная замена старых 3.x/5.x на 11.x нарушила бы функциональный export, который используют @electron/asar и dir-compare.

В package.json добавлено строго ограниченное override `minimatch@>=9.0.0 <11.0.0: 11.0.3`. Остальные версии инструментов не обновлялись. `npm install --ignore-scripts --no-audit --no-fund` добавил один пакет, удалил три устаревших dev-only вложенных пакета, изменил один. Полный структурный diff package-lock относительно нового source snapshot — DEPENDENCY_IMPACT.json. Все изменения относятся к dev dependencies; runtime entries совпадают целиком, включая resolved/integrity/зависимости, а не только верхний список package.json.

Реальные потребители app-builder-lib, @electron/universal, @eslint/config-array, @typescript-eslint/typescript-estree и eslint разрешают 11.0.3. @electron/asar, dir-compare, filelist, glob и readdir-glob сохраняют свои 3.x/5.x и функциональный API. Десять случаев на настоящем FileMatcher из electron-builder подтверждают включение dist/assets/docs и исключение local-work, license-manager, server, test и FINAL_REPORT. Исходник проверки и результаты сохранены в stage.

После изменения свежий npm audit — **20 moderate / 0 high / 0 critical**; runtime — **7 moderate / 0 high / 0 critical**. Ничего не подавляется через ignore/omit или исключение advisory. Старые версии остаются в широком affected range базы npm. В просмотренных исходниках 3.x/5.x нет firstPhasePreProcess/optimizationLevel, но одного этого недостаточно, чтобы объявить весь остаток безопасным. Обновление этих цепочек требует совместимого upstream/API-перехода. Отчёт зависимости остаётся нечистым.

## Проверки и состав

- Typecheck и lint после override — PASS, исходные журналы в stage.
- DEPENDENCY_IMPACT.json — PASS: весь runtime-граф сохранён; версий minimatch 9/10 в новом lock нет.
- FILTER_COMPATIBILITY.json — PASS: 10 реальных фильтров, 5 современных и 5 старых потребителей.
- Полная `npm run build:win -- --publish never` — PASS, включая typecheck/lint, **2528 unit PASS / 153 файла, 82,22 с**, build, licenses и Setup/Portable. Реальные build-tools используют новый minimatch; старые версии Electron/Builder/ESLint не откатывались.
- `verify-package.mjs` — PASS: 202 compiled, 52 документа, README, production public JSON, отсутствие owner tooling/private material, отключённый Node CLI inspector. Дополнительный PAYLOAD.json сравнил все 52 документа с источниками, включая историческое исключение COMMERCIAL_PLAN.md общего verifier.
- RUNTIME_EQUALITY.json — PASS: проверены все 6905 файлов C3/C4 ASAR, состав одинаков. Побайтно неизменны 202 compiled и 6647 файлов runtime dependencies. Отличаются ровно docs/RELEASE_NOTES.md, docs/TEST_REPORT.md и package.json. Первоначальная обвязка пыталась использовать `/` в extractFile/statFile на Windows и получила отказ поиска; исправлена на native path.join и обход metadata, исходная ошибка сохранена в runtime-equality-path-error.log. Изменений продукта ради сравнения не было.
- Normal unpacked и Portable smoke — PASS, оба exitCode=0, совпадающие уникальные runId и отдельные TEMP. C4 не устанавливался.
- Selector `-Check` — PASS: hashesValid=true, applied=false, 6 файлов/14 runtime компонентов. В первой обвязке ошибочно сравнивался пустой LASTEXITCODE после PowerShell-скрипта; сама квитанция уже содержала успех. Итог принят по явным полям JSON; описание — SELECTOR_HARNESS.json. Исходник launcher не менялся.
- C3_PRESERVED.json — все 6 SHA прежнего PACKAGE совпали. Старые пакеты и исторические отчёты сохранены.
- Полный `npm run test:ui -- --workers=1 --output ...` запущен с verification-c4, отдельными TEMP/screenshots/профилями/якорями. GUI выполнялся отдельно от build/unit: **241 PASS / 0 FAIL / 2 source-only SKIP, 14,2 мин, один непрерывный прогон**, exitCode=0. Проверены также подписанные лицензии и восстановление. Повторная сверка frozen payload после build внутри test:ui PASS. Собственных процессов Electron не осталось.

Новый stage: `local-work/stages/20261104-dependency-review`. C4 имеет версию приложения 5.5.1: пользовательский runtime не менялся, изменены dev-граф и сопровождающие документы. C3/C2 сохранены. Подпись Windows и чистая машина этим изменением не обеспечиваются.

## Артефакты C4

Normal ASAR SHA256 `B555ECA84FACD60918A87D6255FA6A9A04F2F1096F869F43AACDFA4414977791`.

- Setup: 122 083 950 байт, SHA256 `681F4C190BA715DCC7202653D13B9FBD6CE31830163D3F36DA4D01EA1018DB21`.
- Portable: 121 946 309 байт, SHA256 `15F89277A760AC1C822D6D6852CFD935A6E86B21B19B7813C0C6502215482B49`.
- Оба EXE NotSigned; PACKAGE.json содержит весь состав, SHA и абсолютные пути.

Проверочная версия verification-c4 имеет тот же compiled-код и отдельный одноразовый публичный ключ. Тестовый private key не записан; настоящий public JSON восстановлен побайтно. Проверочное издание не предназначено для клиентов. Настоящий License Manager/issuer и активация рабочего профиля не запускались.


## Окончательная сохранность и восстановление

PROFILE_GUARD.json: **24/24 защищённых SHA совпали** с новым началом этапа. CURRENT, рабочие main/example/AppData DB, public configuration и файл настоящей лицензии не изменились. Файл реальной БД не открывался SQL/приложением, не копировался в тесты. C4 не устанавливался, CURRENT не переключался. Результат C4 не выдаётся за устранение прежнего сбоя установщика C2.

Собственный delta — ровно **5 файлов**: package.json, package-lock.json, docs/RELEASE_NOTES.md, docs/TEST_REPORT.md, HANDOFF.md. DELTA.zip содержит before/after; на новой отдельной копии исходного SOURCE.zip применены after-файлы и сверены все **681 файл** с итоговым деревом. DELTA_VERIFIED.json — PASS. Посторонние изменения и прежний незакоммиченный аудит сохранены. Никаких веток/индекса/reset/stash/commit/push не меняли.

Прежняя передача целиком сохранена после нового C4-раздела, HANDOFF_PRESERVATION.json. В первоначальном черновике неверный CRLF split для LF-файла был замечен по длине и исправлен из originals до финальных delta/snapshot; историческая часть проверена ordinal suffix. Это не потеря исходного документа: его оригинал сохранён с начала этапа.

Финальный source/Git snapshot — `local-work/archives/20261104-dependency-review-final`, **681 файл**, CRC/SHA/bundle/restore/currentSourceMatches/headUnchanged PASS. Точные размер и SHA SOURCE.zip — SOURCE_SNAPSHOT.json. После снимка source/HANDOFF/поставляемые документы не менялись; дописывались только новые audit-evidence. Снимок не включает живые профили/ключи/коды/установщики, не является независимой off-device копией.

Команды этого этапа не выполняли установку/публикацию, выдачу настоящих ключей, внешние отправки или платные вызовы моделей. Итоговый статус относится к выбранной dev-зависимости и её Windows-сборке. Реальные остатки — REMAINING.md.
