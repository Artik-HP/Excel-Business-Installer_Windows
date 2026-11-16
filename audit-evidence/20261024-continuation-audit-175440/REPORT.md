# StoreFlow 0.4.3 — продолжение аудита 24.10.2026

Разрешённый технический объём завершён. Статус: COMPLETE_WITH_UNRESOLVED_DEPENDENCY_ADVISORIES. Применён PROMPT.md, совпадающий с prompts/storeflow/STOREFLOW_AUDIT_CONTINUATION_PROMPT_2026-10-24.md. Прямое поручение владельца: обновить прежний промпт по актуальному HANDOFF.md и начать выполнение. Старые этапы не исполнялись повторно как новые функции. Новый подтверждённый риск поставляемого Electron остаётся открытым: зависимости запрещено обновлять первоначальным прямым заданием.

Исходный HEAD: 7d171b30e361a2d8928e647a0ff17fb3cb7f0810, feature/storeflow-expansion, версия 0.4.3/schema11. BASELINE.json фиксирует 2851 прежний файл, 44 staged файла с SHA-256 cached patch 160eaf315ac8e08f0c2527887741eb53dc3d77d7f5a5888f355f31bbe77bbd4d. Снимок initial содержит 480 source/config/test/docs/prompts файлов, реально извлечён и проверен. Рабочая AppData БД — только hash/metadata, не SQL/копия/приложение.

## Воспроизведено и исправлено

1. IntegrationStore.read после отказа переименования повреждённых настроек в .corrupt-* возвращал пустой набор. Следующее save перезаписывало отвергнутый оригинал. Два красных теста: повреждённый JSON и неподдерживаемая schema с восстанавливаемыми полями; EPERM подставлен только в операцию quarantine, следующая запись реально выполнялась. Теперь операция отказывает до записи. Исходные байты остаются на месте.
2. Имя .corrupt-Date.now() допускало замену прежней копии при одинаковой временной метке. Красный тест сохранил только один из двух разных оригиналов. Добавлен randomUUID; обе копии сохраняются.

Исходные отказы: logs/integration-recovery-red.txt/json. После исправления 64 связанных теста PASS. Две мутации в отдельных минимальных копиях текущего source возвращают ровно 2 и 1 ожидаемый отказ; корневой source SHA-256 неизменен во время мутаций. См. logs/mutations.json и probes/mutations.cjs.

## Подтверждённые предметные результаты

- Root typecheck/lint/unit: PASS, 114 файлов/1731 тест. Новый test/trade-continuation.test.ts содержит 5 независимых проверок T1–T3, новый integration-store-recovery — 3 проверки сохранности.
- T1: архивирование второй точки после сохранения комплекта откатывает весь post, повтор после реактивации проводит ровно один раз; source XLSX hash прежний.
- T2: календарные leap/year/DST границы и сумма независимых store/network расчётов — PASS.
- T3: 60 месяцев в обратном порядке, независимые network векторы, отсутствие исполнения формулы и сохранность исходных таблиц — PASS.
- Синтетическая история 25000 строк ×60 месяцев, 1575000 ячеек: store25000 продуктов/746мс, network5000/667мс, расхождений0. Это замер текущего запуска, не проверка всех предельных сочетаний и не файлового/UI экспорта такого размера.

## Отказы baseline и границы выводов

Первый baseline: typecheck/lint PASS, unit1720 PASS/3 FAIL. Два SQLite restore отказали в длинном TEMP. probes/path-probe.mjs воспроизводит отказ backup при временном имени252 символа и успех при240; соответствующие23 теста и последующий полный1731 прошли с коротким TEMP внутри stage. Исправлена обвязка probes/gates.ps1. Реальная поддержка произвольных длинных SQLite-путей не добавлялась.

Третий отказ — единичный EPERM при rename integrations.json в setup Telegram; повтор прошёл. Причина этого отдельного системного отказа не установлена; найденные выше детерминированные ошибки quarantine — другие сценарии, они не объявляются исправлением первоначального EPERM.

Первый полный UI дал179 PASS/1 FAIL: все assertions U04 про скрытый столбец прошли, timeout возник в afterEach/app.close. Трасса сохранена. U04 затем прошёл5 повторов подряд, полный финальный dev UI180/180 и packaged178+2 dev-only skips прошли. Причина первого единичного timeout не доказана; ожидания/таймауты теста не ослаблялись.

## Итоговая локальная приёмка

| Проверка | Итог |
|---|---|
| Root и clean typecheck/lint/unit | PASS, каждый1731 тест/114 файлов |
| Clean npm ci по lock-файлу | PASS544 установленных пакета; зависимости не обновлялись |
| Полный dev UI | PASS180/180, без skip/flaky/errors,9.6мин |
| Полный packaged UI | PASS178,2 предусмотренных dev-only skip, без flaky/unexpected/errors,9.1мин |
| U04 repeat | PASS5/5 |
| NSIS/portable/MSI сборка без publish/install | PASS; фактические подписи NotSigned |
| Verify-package и отдельный root build→package | PASS160 compiled/29docs/README |
| Strict freeze/root/export/ASAR/external docs | PASS483 source,29docs включая COMMERCIAL_PLAN |
| Portable/unpacked smoke | PASS/runId, оба exit0, снимки внутри stage |
| Read-only MSI inspection | PASS version0.4.3.0,Win10/11x64 condition,UI/shortcut tables; не установка |
| Source snapshots/CRC/hash/bundle/реальное извлечение | PASS initial480/freeze483/final483 |
| Delta forward/reverse на отдельной копии | PASS4changed/3added/0removed |
| Финальная граница данных/HEAD/index/старых файлов | PASS, неожиданных изменений0;2851 прежний файл,2847 неизменны и4 ожидаемо изменены |

Все команды, коды и времена: logs/final-gates.json, clean-summary.json и clean-short-summary.json. Сводка — FINAL_RESULT.json, подробности — VERIFICATION.md. После QA обновлены только два непоставляемых текста: HANDOFF и уточнение запрета зависимостей в новом промпте. Runtime/compiled/поставляемые документы остаются на проверенном freeze; это отражено в final source snapshot и delta.

## Новый открытый риск зависимостей

Полный npm audit сообщает3 affected package entries: electron high, undici high, fast-uri moderate. `--omit=dev` даёт0, но Electron44.7.0 объявлен devDependency и реально находится в EXE. Такой ноль не является проверкой безопасности поставленного runtime.

Официальный [GHSA-jr5w-w6x2-84p9](https://github.com/electron/electron/security/advisories/GHSA-jr5w-w6x2-84p9) от22.10 включает44.7.0: скомпрометированные intermediate eMudhra блокируются начиная с44.9.1. StoreFlow использует net.fetch для сетевых интеграций, поэтому риск применим к их TLS при предпосылках advisory. Эксплуатация не проводилась, утечка не заявляется. Предложен44.9.3, опубликованный21.10; установка/изменение зависимостей НЕ выполнялось. Исходное прямое задание запрещает обновления. Конкретное исключение для владельца — DEPENDENCY_DECISION.md. Новый проверенный комплект остаётся44.7.0 и не содержит mitigation.

## Артефакты и сохранность

Новый комплект: local-work/stages/20261024-continuation-audit-175440/artifacts-final; manifest artifacts.json рядом. CURRENT сохранён на прежнем next-stage комплекте; новая сборка сама не выбрана. main/example,6 manifest artifacts выбранного комплекта,106 защищённых bot-файлов,HEAD/ветка и исходный cached patch160eaf315ac8e08f0c2527887741eb53dc3d77d7f5a5888f355f31bbe77bbd4d совпадают. Исходный index patch дополнительно сохранён в originals/INDEX_BEFORE.patch без применения.

Рабочая AppData SQLite: SHA256561badf68dba686d66fe7a0b6de8db00065da177e4e76e05b9ee55edcb11f519,471040байт,mtime2026-10-16T22:21:13.504Z,WAL/SHM нет. Только hash/metadata, не SQL/копия/приложение. Собственных процессов из stage не осталось. Защита Windows, системный ярлык, рабочая установка, index/commit/push/ветка не менялись.

| Новый артефакт | SHA-256 |
|---|---|
| Setup0.4.3 | EBC1FE5BBCDD02FEFB197E53B2DF72F20B0A7B78156175772239D9BD20F2DC6D |
| Portable0.4.3 | 346EB5A926E4799E0F3E2D3A08F304200612BD99B886663D5EF540780C50F27F |
| MSI0.4.3 | 794FACA6E394088BCC3E8F43DFFA8AF48BAFF33748111568B3A22E8CA57C56B4 |
| app.asar | C8A4ED7743E2CB58A1FC12C3F06B3F32F44CC282FBC2D8F9BC87EA21D4FFF7E8 |
| unpacked EXE | CC3E011802F52CF58F0D789A98C7E4631ED372FBDD8DA5A8178F749161DAB07F |

Снимки source/Git — local-work/archives/20261024-continuation-audit-175440-{initial,freeze,final}. Финальный SOURCE.zip SHA256c2287a3a8620a9a577fb513b20a8e3cc29e95b51aa41f410eecc74ad34e72856. Они реально извлечены/проверены, но не включают живые профили/БД и не являются off-device backup. Новый архив evidence/logs/screenshots — local-work/archives/20261024-continuation-audit-175440-evidence; подтверждение — его VERIFIED.json. Исторические доказательства сохранены.

## Оценка по прежним весам

**73.5/100**:24.5+20.5+10.5+10+8 при весах25/25/20/15/15. Историческая74.5 используется только как сопоставление критериев. -1 по сохранности/безопасности за новый подтверждённый advisory поставляемого Electron без mitigation. Повторные локальные PASS не компенсируют этот риск и не дают баллов за remote CI/чистую ОС/подпись. Основные операции24.5; сохранность20.5; доставка10.5; интеграции10; воспроизводимость8. Это экспертная доказательная оценка, не гарантия отсутствия ошибок.

## Файлы и остатки

Из прежних source-файлов изменены только CHANGELOG.md,HANDOFF.md,prompts/storeflow/README.md,src/core/integrations/store.ts. Добавлены актуальный промпт и2 тестовых файла. Полный проверенный STAGE_DELTA.patch — отдельная альтернатива восстановления, к рабочему дереву повторно не применять. Полный состав — patch-verification.json; новые evidence/probes находятся в этой папке.

Установка/upgrade/uninstall,clean Windows10/11,подпись/SmartScreen,remote CI,реальный Office/облака/TLS attack,SMB/power-loss/экранный диктор NOT TESTED. Byte-for-byte воспроизводимость пакетов второй упаковкой не установлена. Отдельные продуктовые направления T1–T3/Q1–Q10 сохранены в REMAINING.md; автоматического расширения бизнеса и зависимости других продуктов нет.
