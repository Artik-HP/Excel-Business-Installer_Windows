# StoreFlow: актуальная передача работы — 24.10.2026
## Новейшее продолжение аудита — 24.10.2026

По прямому поручению владельца актуализирован прежний промпт и выполнен отдельный аудит текущей0.4.3: [новый промпт](prompts/storeflow/STOREFLOW_AUDIT_CONTINUATION_PROMPT_2026-10-24.md), [отчёт/проверки/остатки](audit-evidence/20261024-continuation-audit-175440/REPORT.md). Исторический PASS5 не переписывался. Исходник этой передачи сохранён в originals нового evidence.

Исправлены2 воспроизведённые ошибки IntegrationStore: запись прекращается при отказе сохранения отвергнутого файла, копии с одинаковой временной меткой не заменяют друг друга.3 новых red→green теста,2 мутации в отдельных копиях;5 независимых торговых регрессий. Свежая приёмка: root/clean unit1731/114, dev UI180, packaged178+2 dev-only skip, оба smoke, NSIS/portable/MSI build, verify/strict160 compiled/29docs PASS. Первый разовый afterEach timeout U04 сохранён;5 повторов и оба полных финальных набора прошли. Первые SQLite отказы длинного TEMP воспроизведены отдельно; новый короткий TEMP — local-work/stages/ca175440/t (OWNER.json).

Новый комплект — local-work/stages/20261024-continuation-audit-175440/artifacts-final, manifest artifacts.json рядом. CURRENT сохранён на прежнем next-stage/artifacts-final; профили main/example и прежние артефакты не переключались. Одинаковая0.4.3 не означает одинаковые SHA. Снимки source/Git: local-work/archives/20261024-continuation-audit-175440-initial, -freeze и -final; факт проверки — VERIFIED.json. Страховочный архив новых evidence/screenshots — соседний каталог -evidence. Это локальные исходники/доказательства, не backup живых профилей и не off-device копия.

**Новый открытый риск:** npm audit --omit=dev=0 не покрывает поставляемый Electron44.7.0. Официальный GHSA-jr5w-w6x2-84p9 (22.10) касается TLS/скомпрометированных intermediate eMudhra; StoreFlow использует net.fetch. Patched44.9.1+, предложен точный44.9.3, но обновление НЕ выполнено из-за прямого запрета первоначального задания. [Конкретное решение владельца](audit-evidence/20261024-continuation-audit-175440/DEPENDENCY_DECISION.md). Полный npm audit:3 affected entries (electron/undici/fast-uri). Эксплуатация не проверялась. Не объявлять новый пакет безопасным по одному omit-dev=0; перед сетевым распространением требуется устранение этого риска.

Окончательные source/delta/boundary/архивы и сведения о сохранности читать в FINAL_RESULT/AFTER/VERIFICATION нового evidence. HEAD7d171b3 и исходный cached patch160eaf31… сохранены; commit/push/index/установка/публикация не выполнялись. Предыдущая передача ниже сохраняет историю и правила T1–T3.

Основной проект и Git-root: `D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows`.
Родитель `D:/Проекты/bisness-excel-desktop` — контейнер, не второй репозиторий.

## Сначала читать

Последний этап — [24.10: выбор сборки и три торговых дополнения](audit-evidence/20261024-next-stage/REPORT.md), его VERIFICATION/REMAINING/CHECKPOINT. Применён [новый промпт](prompts/storeflow/STOREFLOW_REMAINING_IMPLEMENTATION_PROMPT_2026-10-24.md). Предыдущая версия этой передачи сохранена в `audit-evidence/20261024-next-stage/originals/HANDOFF.md`. Сначала учитывать этот этап, затем исторические ссылки ниже.

1. [AGENTS.md](AGENTS.md) и [START_HERE.md](START_HERE.md).
2. [Индекс промптов](prompts/storeflow/README.md).
3. [Единый актуальный промпт продолжения](prompts/storeflow/STOREFLOW_CONTINUATION_MASTER_PROMPT_2026-10-23.md).
4. [Отчёт сверки семи промптов и исполнения организационных исправлений](audit-evidence/20261023-prompt-reconciliation/REPORT.md), его REVIEW/VERIFICATION/REMAINING.
   Последний runtime-этап — [исправление раннего закрытия](audit-evidence/20261023-early-close/REPORT.md), его VERIFICATION/REMAINING. Прежняя версия этой передачи сохранена в `audit-evidence/20261023-early-close/originals/HANDOFF.md`.
5. Для выбранной функции — текущий код и соответствующий отчёт этапа. Старые запросы внутри документов не являются новым разрешением выполнить их все.

Предыдущая версия этого файла от 20.10.2026 сохранена побайтно в [originals/project/HANDOFF.md](audit-evidence/20261023-prompt-reconciliation/originals/project/HANDOFF.md). Она содержит исторические HEAD/counts/пути и не является нынешним заданием.

## Текущее дерево и сохранённая работа

На исходной точке данного этапа: ветка `feature/storeflow-expansion`, HEAD `7d171b30e361a2d8928e647a0ff17fb3cb7f0810`, версия 0.4.2. Поверх HEAD находятся незакоммиченные изменения. Они включают рабочие сеансы, recovery, workflow, локальный запуск, тесты и промпты. Перед новым изменением заново проверить git status с untracked, процессы и baseline. Чистый checkout HEAD эти доработки не воспроизводит.

Снимок именно исходников/конфигураций/тестов/docs/prompts текущего дерева и Git: [local-work/archives/20261024-next-stage-final](local-work/archives/20261024-next-stage-final). Исходная точка этапа — `20261024-next-stage-initial`. Прежние early-close и prompt-reconciliation архивы сохранены. SOURCE.zip включает выбранные untracked; MANIFEST.json задаёт точные файлы и исключения; REPOSITORY.bundle сохраняет историю и refs. TRACKED.patch — отдельная альтернатива для tracked-правок, он не применяется поверх уже восстановленного SOURCE.zip. Результат реальной проверки извлечения находится в VERIFIED.json внутри снимка. Не считать архив проверенным до наличия успешного VERIFIED.json.

Это локальный снимок исходников, не независимая внешняя копия и не backup живой пользовательской БД/профилей. Восстанавливать только в новый каталог. Повторная проверка:

```powershell
node scripts/storeflow-source-snapshot.cjs --check local-work/archives/20261024-next-stage-final
```

## Запуск и данные

- [local-work/CURRENT.json](local-work/CURRENT.json) выбирает bundle и профили относительными путями.
- Первая операция 24.10 — успешный выбор `local-work/stages/20261023-early-close/artifacts-final` (0.4.2) с сохранением профилей. Новый торговый runtime — 0.4.3; актуальный выбранный комплект определяют CURRENT и последний REPORT, после приёмки новой сборки он может быть обновлён. Перед запуском сверять manifest и EXE/ASAR; одинаковая версия у старых комплектов не означает одинаковое содержимое.
- Корневой «Запустить StoreFlow.lnk» / [OPEN_STOREFLOW.ps1](OPEN_STOREFLOW.ps1) используют `local-work/profiles/main`. Отдельный ярлык примера — `local-work/profiles/example`.
- В меню Пуск добавлен отдельный вход **StoreFlow — локальная версия** к тому же launcher. Старый **StoreFlow Business Manager** сохранён и относится к прежнему комплекту в `Temp/storeflow-claude-verify-20261018`; это другой запуск, без локального профиля main.
- XLSX примера и результат — `local-work/example/in` и `local-work/example/out`. Путь не удлинять: установленный Excel 12.0 ранее отказал на 235 символах.
- `%APPDATA%/storeflow-desktop/storeflow.sqlite` — отдельная рабочая база. Её не открывать приложением/SQLite/тестами, не копировать в стенд; допустимы metadata/hash до и после. Старый контрольный SHA-256 `561badf68dba686d66fe7a0b6de8db00065da177e4e76e05b9ee55edcb11f519` — ориентир, не основание автоматически восстанавливать иной пользовательский файл.

Для проверки собственного EXE использовать отдельный STOREFLOW_TEST_DATA вместе с --verify либо поддерживаемый --smoke. Пользовательские процессы по имени не завершать. Для main/example проверки без запуска: OPEN_STOREFLOW.ps1 -Check / -Example -Check.

## Что уже реализовано

| Функция | Исторический результат и действующая спецификация |
|---|---|
| incoming, закупка по магазину, непокрытый дефицит | [procurement handoff](audit-evidence/20261022-storeflow-procurement/HANDOFF.md) |
| Самодостаточный .sftsession, Save/Save As/Open | [sessions handoff](audit-evidence/20261022-storeflow-sessions/HANDOFF.md), S01–S16 |
| Автосохранение, поколения, recovery, сохранение draft и lifecycle | [autosave handoff](audit-evidence/20261022-storeflow-autosave-recovery/HANDOFF.md), A1–A24; [контрольный ремонт A→B→A](audit-evidence/20261022-storeflow-recheck/HANDOFF.md) |
| Recipe → стабильный XLSX → предложение → отдельный XLSX → история/retry | [trade workflow handoff](audit-evidence/20261023-storeflow-trade-workflow/HANDOFF.md), W1–W14 |
| Проверка launcher только чтением, атомарный выбор/возврат сборки, сохранение профилей | [launcher handoff](audit-evidence/20261023-storeflow-launcher/HANDOFF.md), test/local-launcher.test.ts |
| Перенос материалов из AI_BOT и сокращение путей | [карта расположений](audit-evidence/20261023-paths-changes-audit/PATH_MAP.md) |
| Раннее закрытие до готовности обработчика сохранения | [новый runtime-этап](audit-evidence/20261023-early-close/REPORT.md); отдельный комплект `local-work/stages/20261023-early-close/artifacts-final` |

Эти строки не являются свежей повторной приёмкой каждой функции. Прежние полные unit/UI/Office проверки имеют свои журналы и границы. Новые результаты организационного ремонта записываются отдельно в VERIFICATION текущего этапа.

## Пути, архивы, старые материалы

Все новые материалы StoreFlow — внутри проекта: промпты `prompts/storeflow`, этапы `local-work/stages`, архивы `local-work/archives`, компактные доказательства `audit-evidence`. Прежний внешний каталог `storeflow-safety-snapshots` теперь расположен в [local-work/archives/storeflow-safety-snapshots](local-work/archives/storeflow-safety-snapshots).

Исторические резервные ZIP также сохранены в папках этапов и audit-evidence; утверждение «все архивы только в archives» неверно. [Полный каталог](audit-evidence/20261023-paths-changes-audit/all-archives-and-patches.csv) и [последующая политика сохранения внешних материалов](audit-evidence/20261023-prompt-reconciliation/EXTERNAL_RETENTION.md) отделяют их от новых выходных путей.

Ранее выявленные 75 каталогов StoreFlow в Temp оставлены. Реестр перепроверяется в текущем этапе; ничего оттуда не удаляется автоматически. Telegram-бот и общие исторические журналы в AI_BOT — отдельный продукт/контекст. Его runtime и зависимости не менять.

## Ближайшие задачи и ограничения

В этапе 24.10 реализуется первый законченный объём T1–T3: план → персистентные черновики → отдельное атомарное проведение; даты/полученная часть поступления; XYZ/описательная сезонность по месячным столбцам. Подробные пользовательские правила — docs/TRADING_NEXT_20261024.md, фактические результаты — последний REPORT. Миграция схемы 11 создаёт только хранилище черновиков и использует прежнюю pre-migration копию. После открытия профиля 0.4.3 возврат EXE к схеме 10 сам по себе данные не откатывает. Рабочая AppData БД в проверках по-прежнему только metadata/hash.

Организационный этап завершён по [STOREFLOW_AUDIT_RECONCILIATION_PROMPT_2026-10-23.md](prompts/storeflow/STOREFLOW_AUDIT_RECONCILIATION_PROMPT_2026-10-23.md). Статус R1–R12 и границы — в его REPORT/REMAINING. Затем по мастер-промпту выполнен отдельный runtime-этап раннего quit.

Раннее закрытие воспроизведено и исправлено: main ожидает готовности preload-подписки, запрос не теряется, повторная доставка не запускает сохранение снова. Настоящий 20-секундный timeout сохраняет предупреждение. [Исходное OPEN_ISSUES](audit-evidence/20261023-storeflow-launcher/OPEN_ISSUES.md) не переписывалось. Новая сборка отдельная; пока работает пользовательский процесс прежнего комплекта, CURRENT и профили не меняются. Полные фактические результаты и порядок выбора после штатного закрытия — в новом REPORT/VERIFICATION.

Много отдельных датированных партий на stock-строку, автоматическое влияние сезонности на закупку, деньги/маржа, совместный план, полный Excel calculator/macros, SCM, signed clean Windows и реальные внешние интеграции остаются отдельными направлениями. Первые объёмы T1–T3 не заменяют их полной реализации. Q1–Q10/fuzzy без решения владельца не изменять.

Commit/push, reset/clean/stash/смена ветки, установка/обновление/публикация, изменение старого системного ярлыка и реальные внешние/платные действия в текущий этап не входят. Исторические patch уже применены. Продолжать от фактического dirty-дерева, нового baseline и последнего доказанного checkpoint.
