# StoreFlow 5.4.0 — итог модернизации и локальная приёмка

Дата: 02.11.2026. Основа: версия дерева 5.3.0, HEAD `aaea811a0ef300618a58d4b9f08243b99876df95`, `feature/storeflow-expansion`, с сохранёнными незакоммиченными этапами 5.2/5.3. Результат: `codex/storeflow-commercial-5-4`, версия 5.4.0, схема SQLite 12 без новой миграции. Основание работ — [master prompt](../../prompts/storeflow/STOREFLOW_COMMERCIAL_MASTER_2026-11-02.md).

Реализован и локально проверен крупный коммерческий этап. **Публичная коммерческая поставка пока требует production ключа, размещённого License Manager, сертификата Windows и внешней приёмки.** Исчерпывающее выполнение каждого пожелания master prompt и полный независимый аудит финального commit не заявляются.

## 1. Аудит исходного проекта

Сохранён и распакован source/Git snapshot `local-work/archives/20261102-commercial-initial`: 611 файлов, ZIP CRC/SHA и Git bundle проверены. Baseline unit: 2208 PASS в 143 файлах. Рассмотрены Electron IPC/worker/permissions, учётные транзакции, Excel сохранение, интеграции/секреты, локальные права/лицензия, UI/help, восстановление и упаковка. Методика, исправления и границы — [AUDIT_REPORT.md](../../docs/AUDIT_REPORT.md).

Независимый security scan остановился при лимите аккаунта после одного кандидата и не покрывает финальное дерево полностью. Кандидат о неограниченной выдаче trial исправлен и проверен. Канонический [SECURITY_SCAN.md](SECURITY_SCAN.md) сохранён без переписывания; его partial coverage и предупреждение о drift нельзя трактовать как сертификат безопасности. [SECURITY_META.json](SECURITY_META.json) содержит измерения инструмента.

## 2. Исправленные дефекты

- Сокращены имена SQLite checkpoint: длинный путь ломал завершение ранее принятой операции.
- Ограниченные повторы атомарной JSON replace исправляют временные Windows EPERM без потери исходного файла.
- Trial выдаётся с сохраняемыми глобальными пределами 100 в час и 10000 записей; UUID tombstones не удаляются ради нового срока, audit имеет предел и счётчик ротации.
- Signing setup проверяет регистр Windows пути и junction/symlink ancestors до генерации закрытого ключа.
- Лицензирование использует main broker/Electron net.fetch, не Node fetch fallback.
- Новые IPC моделей, прав, диагностики и восстановления включены в общий dispatcher и строгие схемы.
- Экспорт диагностики ограничен безопасными полями; Neon client/backend отклоняют очевидные credential поля и PostgreSQL URLs.
- Подсказка больше не открывается повторно при возврате фокуса из статьи; авторский текст контрола имеет приоритет.
- Неудачный запуск installer возвращает окно из подготовки к закрытию в рабочее состояние.
- Для ограниченного тарифа post проверяет capability вида документа; assistantRemember и trusted transport больше не блокируют разрешённую функцию. Прямые запрещённые действия по-прежнему отклоняются.
- Fast-uri обновлён patch 3.1.8 → 3.1.9; новые ошибки присутствуют в RU/UK/EN.

## 3. Добавленные функции

Отдельный License Manager, восемь внешних adapters, отдельный Neon backend, каталог AI моделей/стоимости, fallback/token cap/privacy/дневной бюджет, проверяемые `.sfbackup` с selective restore, расписание/retention, предмассовые копии, проверка и загрузка GitHub update по digest, Authenticode inspection и безопасная диагностика. Прежние учёт, Excel, справка, сеансы и движок перемещений сохранены. [RELEASE_NOTES.md](../../docs/RELEASE_NOTES.md), [CHANGELOG.md](../../CHANGELOG.md).

## 4. Лицензирование

`server/license-manager` содержит реальный сервер и административный web UI: login, выпуск/поиск/список ключей, клиенты, места, продление, отзыв, сброс установок, перенос, экспорт и audit. Admin API по умолчанию loopback, токен хранится хешем, signing key шифруется passphrase вне репозитория/клиента. Caddy пример публикует только client API и health.

Поддерживаются trial 72 часа, месячный, квартальный, годовой, lifetime/maxVersion, business/enterprise/internal с явными условиями. Клиент проверяет Ed25519 leases; при настроенном сервере trial подписан и использует его время. Истечение ограничивает новые операции, оставляя чтение, активацию и сохранение своего труда. Lease по умолчанию допускает 7 дней offline, поэтому отзыв не обещает мгновенную блокировку отключённого клиента. Установка идентифицируется случайным UUID, аппаратный fingerprint не собирается. Legacy SF1 коды сохранены.

**В финальном клиенте production publicKey пуст; serverUrl не задан.** Для клиентской поставки нужны setup владельца, защищённый сервер/HTTPS, public config и пересборка с `STOREFLOW_REQUIRE_ACTIVATION_KEY=1`. Production private key не генерировался. Проверочная сборка использует одноразовую пару, private key остаётся в памяти и не записывается. Полная инструкция: [LICENSE_SYSTEM.md](../../docs/LICENSE_SYSTEM.md), предшествующая локальная активация: [HOVER_HELP_AND_TRIAL_RU.md](../../docs/HOVER_HELP_AND_TRIAL_RU.md).

## 5. Интеграции

Контрактные и локальные HTTP/IPC тесты прошли. Реальные аккаунты не подключены; все live статусы остаются выключенными/не настроенными до проверки владельцем.

| Интеграция | Реально реализовано | Состояние и ограничение |
|---|---|---|
| 1С | OData чтение, настройка полей, сопоставление new/duplicate/conflict/unchanged/invalid | Частично; запись, CommerceML и конфигурационные регистры не реализованы |
| GitHub | Repo/branches/commits/Actions/releases/issues/PR чтение | Реализовано, требуется доступ; изменение Issues/PR не реализовано |
| Vercel | Projects/deployments/logs/env metadata | Реализовано, требуется токен; secret values не запрашиваются |
| Slack | auth/channels и ручное подтверждённое уведомление с фильтром/интервалом | Частично; автоматическая подписка на все бизнес-события не подключена |
| Linear | User/teams/issues, подтверждённое создание issue | Реализовано, требуется ключ/команда; обновление задач/push не реализованы |
| Northflank | Projects/services/status/logs | Реализовано, требуется токен; deploy/delete отсутствуют |
| Neon | Отдельный backend, idempotent JSON snapshots, audit и SHA readback | Реализовано, требуется backend/Neon; настоящая PostgreSQL приёмка и SQLite репликация отсутствуют |
| Docker | Allowlist info/ps/log/inspect/start/stop/restart | Реализовано; требует локальный Docker, произвольного shell/exec нет |
| OpenRouter/AI | Catalog/prices, основная/резервная модель, бюджет, privacy, usage | Реализовано на mock/IPC; оплаченных запросов нет |
| Telegram/webhook/Google/M365 | Сохранены прежние адаптеры | Локальные regression tests; текущие live credentials не использовались |

DPAPI шифрует секреты; renderer не получает их обратно. HTTP имеет timeout, предел ответа и rate limit. Внешняя запись требует подтверждения, конфигурация без ответа не считается подключением. Подробные endpoints, параметры и фактические ограничения: [INTEGRATIONS.md](../../docs/INTEGRATIONS.md).

## 6. Интерфейс и контекстная справка

Новый центр интеграций находится в «Интеграциях», копии/обновления/диагностика — в настройках, лицензия — в существующем экране доступа. Настройки расписания сворачиваются; прежние SQLite export/restore собраны внутри общего центра. Переключение тем, фокус, клавиатура, поведение статьи справки и disabled explanations проверены.

[HOVER_COVERAGE.json](HOVER_COVERAGE.json): 882 source sites / 46 файлов / 402 кнопки / 283 disabled sites, 599 конкретных и 283 контекстных текста; unbound/missing пусты, статьи валидны. Это инвентаризация размеченных команд, не обещание отдельной подсказки у каждой ячейки таблицы.

Реальные screenshots: [admin](screenshots/license-manager.png), [интеграции](screenshots/integrations.png), [backup preview](screenshots/backup-preview.png), [тёмная тема](screenshots/backup-dark.png), [финальный EXE](screenshots/packaged-installed.png), [Portable](screenshots/packaged-portable.png). Изображения сняты с синтетическими данными и не иллюстрируют подключённые production аккаунты.

## 7. Резервное копирование

`.sfbackup` содержит SQLite, SHA manifest, разрешённые preferences/templates и безопасные metadata; файлы включаются только после явного native picker. Credentials и лицензии не переносятся. Состав можно проверить и открыть в preview; его одноразовый token привязан к SHA и действует 5 минут. Полное восстановление проходит прежний safe Service.restore, selective settings/templates транзакционны, файлы восстанавливаются в новую короткую папку без перезаписи оригинала. Перед заменой сохраняется исходное состояние.

Расписание выключено по умолчанию. Retention удаляет только собственные automatic archives по дням/числу/MiB и сохраняет новейшую проверенную копию. Перед массовыми изменениями создаётся проверенная SQLite-копия. Проверены corrupt/traversal/stale preview/ENOSPC/retry/retention/rollback сценарии. Архивы локальные, не зашифрованы; off-device backup не заявляется. [BACKUP_AND_RECOVERY.md](../../docs/BACKUP_AND_RECOVERY.md).

## 8. Тестирование и Windows комплект

| Проверка | Результат | Доказательство в `local-work/stages/20261102-commercial` |
|---|---|---|
| TypeScript / ESLint финального исходного дерева | PASS / PASS | release-typecheck.log / release-lint.log |
| Unit финального дерева | 2453 PASS, 0 FAIL, 150 файлов | release-unit.log |
| Source UI первый полный | 229 PASS, 2 FAIL, 2 SKIP | ui-all.log; исправления и повторы ниже |
| Source UI исправленных областей | a11y 5/5, guidance 6/6, hover 4/4, commercial 6/6 PASS; 2 signed сценария требуют verification EXE | ui-regression-final.log / ui-commercial-final.log |
| Финальный packaged UI, группа критических сценариев | 49 PASS, 0 FAIL/SKIP/flaky | release-packaged-ui.json |
| Финальный packaged UI, остальные файлы | 184 PASS, 0 FAIL, 2 SKIP, 0 flaky | release-packaged-remaining.json |
| Финальный packaged UI, полный набор двумя непересекающимися группами | **233 PASS, 0 FAIL, 2 SKIP, 0 flaky; 235 уникальных сценариев, все 42 файла** | RESULT.json, оба JSON отчёта |
| Build Windows | Setup / Portable / MSI x64 PASS | release-build.log / release-licenses.log / release-package.log |
| ASAR и документы | 201 compiled / 49 bundled documents / 48 source docs совпадают, README совпадает | PACKAGE.json |
| Verification EXE | Все 201 compiled-файл идентичны финальному кандидату; production config возвращён | verification-release-info.json |
| Production smoke | Unpacked и Portable PASS | release-smoke-unpacked.log / release-smoke-portable.log |
| MSI | Embedded cabinets извлечены, SHA app.asar совпал; installer не запускался | release-msi.log |
| npm audit | Runtime 7 moderate / all 30 moderate / Neon 0; high/critical 0 | audit-runtime-final.json / audit-all-final.json / audit-neon.json |
| Профили и CURRENT | 22 из 22 исходных SHA совпали | PROFILE_GUARD.json |

Промежуточные unit ошибки переводов/Node fetch устранены. Из двух source UI failures один связан со стартом Electron при одновременной сборке общего dist, второй был реальным focus/hover дефектом. Исправленные файлы повторены последовательно. Две новые commercial harness ошибки (неподдерживаемый dynamic import в evaluate и неоднозначная подпись theme) тоже исправлены; финальный набор использует реальные IPC. Красные журналы сохранены, повторы не суммируются как новые тесты.

Два packaged SKIP находятся в startup-failure.spec.ts: повреждённая SQLite и база от более новой версии. Эти сценарии намеренно проверяют исходный старт Electron, в полном source-прогоне оба прошли. Весь финальный packaged набор проверен без пересборки runtime между группами, их ID не пересекаются; отдельно проверена полнота множества файлов. [RESULT.json](RESULT.json) содержит cases, skip reasons, точные stats и источники. [SIGNATURES.json](SIGNATURES.json) фиксирует действительный Windows NotSigned у трёх установщиков.

Бенчмарк на этой машине: 100000 строк dataset 0,42 с, стратегии 0,32/0,90/0,39 с; SQLite 75000 balances plan 0,79 с, проведение 22960 строк/73 документов 17,74 с, отмена 15,82 с, RSS до 702 МиБ. [PERFORMANCE.json](PERFORMANCE.json). Это синтетические измерения, не универсальная гарантия для любого XLSX.

**Единственный финальный комплект:** `local-work/stages/20261102-commercial/artifacts-release`; manifest `artifacts-release.json`. Остальные `artifacts`, `artifacts-final`, `artifacts-msi`, `verification-final` — промежуточные. Все финальные установщики без Authenticode подписи.

| Файл | SHA256 |
|---|---|
| StoreFlow-Setup-5.4.0.exe | 23E323D66B7CC3EEEAEB1CF8871C3821C5DD13A2650E5B6F8400CCFDDFE5B2B5 |
| StoreFlow-Portable-5.4.0.exe | 5DED876C512A9087A0BF5437B6CAA4227962F97546AE93FE1AF682B42128708A |
| StoreFlow Business Manager 5.4.0.msi | 6D69D3A53C6CC717E692FA1F9BB73E8F03AB20E81D4815264AE3AD39C73056F4 |
| app.asar | B77DC25BFE00377C4D99805EAF465347381B3507E4C3C85F0677F51144F80EAE |

## 9. Документация

[AUDIT_REPORT](../../docs/AUDIT_REPORT.md), [LICENSE_SYSTEM](../../docs/LICENSE_SYSTEM.md), [INTEGRATIONS](../../docs/INTEGRATIONS.md), [BACKUP_AND_RECOVERY](../../docs/BACKUP_AND_RECOVERY.md), [TEST_REPORT](../../docs/TEST_REPORT.md), [RELEASE_NOTES](../../docs/RELEASE_NOTES.md), [UI_CHANGES](../../docs/UI_CHANGES.md), [USER_GUIDE](../../docs/USER_GUIDE.md), [DEVELOPMENT](../../docs/DEVELOPMENT.md), [ARCHITECTURE](../../docs/ARCHITECTURE.md), [USER_MANUAL_RU.md](../../docs/USER_MANUAL_RU.md), [USER_MANUAL_RU.html](../../docs/USER_MANUAL_RU.html), [CHANGELOG](../../CHANGELOG.md), [README](../../README.md), [HANDOFF](../../HANDOFF.md), [индекс промптов](../../prompts/storeflow/README.md). Полное руководство: 14 глав, 24 примера.

Этот итоговый отчёт находится вне desktop package: он фиксирует результаты проверки уже созданного пакета. Документы внутри ASAR намеренно не переписываются результатами последующего теста.

## 10. GitHub и сохранность

Репозиторий: [Artik-HP/Excel-Business-Installer_Windows](https://github.com/Artik-HP/Excel-Business-Installer_Windows). Ветка: `codex/storeflow-commercial-5-4`. Целевая ветка draft PR: `feature/storeflow-expansion`, без merge. Точные commit/push/PR фиксируются после публикации в `local-work/stages/20261102-commercial/publication.json` и сообщении владельцу; они не подменяются исходным baseline hash.

Рабочие AppData/main/example не использовались в тестах, CURRENT остаётся на выбранной 0.4.9. Исходные посторонние untracked `audit-evidence/20261023-prompt-reconciliation/delta-*/verify` не удаляются и не включаются в commit. Исходники, тесты и evidence предыдущих 5.2/5.3 входят в ветку и не теряются. Exact staged credential scan: [PUBLICATION_SCAN.json](PUBLICATION_SCAN.json); он не заменяет ручной review и не доказывает отсутствие всех возможных секретов.

Source/Git snapshots: `local-work/archives/20261102-commercial-initial` и `local-work/archives/20261102-commercial-final`. Ключи, профили, живые БД, runtime dependencies и бинарные комплекты не входят в SOURCE.zip. Серверные исходники входят; server node_modules исключены.

## 11. Оставшиеся ограничения

Нет production HTTPS licensing, владельческого signing material в клиенте, реального сертификата Windows, платежей и коммерческой эксплуатации. Нет live 1С/GitHub/Vercel/Slack/Linear/Northflank/Neon/Docker/AI приёмки. Границы 1С, Slack, GitHub и Neon приведены выше. Большие новые панели преимущественно RU. Копии пока локальные без encryption. Чистая Windows установка/upgrade/uninstall, проверка на другом компьютере, аппаратный DPI/экранный диктор и все версии Excel не выполнены. Оставшаяся moderate minimatch цепочка требует совместимого обновления glob API; принудительный major override не применён. Полный независимый security audit финального commit не завершён. Автономная лицензия не обещает контроль над администратором устройства.

## 12. Следующие улучшения

1. Production инфраструктура License Manager: собственный ключ, защищённое хранение/восстановление, HTTPS, наблюдение и согласованные условия тарифов; затем подписанная клиентская пересборка.
2. Чистая Windows install/upgrade/uninstall и данные-копии старых профилей, реальный Office, независимая security/UX приёмка точного commit.
3. Live contracts провайдеров и выбор конкретной конфигурации 1С; после этого двусторонние операции/CommerceML и журнал конфликтов.
4. Автоматические Slack business events с очередью/retry/dedup, off-device encrypted backups, дополнительные локализации и provider pagination.
5. Совместимое устранение оставшейся glob/minimatch цепочки и SBOM, performance профилирование реальных больших книг.
