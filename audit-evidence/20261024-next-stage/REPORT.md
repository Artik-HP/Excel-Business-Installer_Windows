# StoreFlow 0.4.3: выбор сборки и первый объём трёх направлений

24.10.2026, Europe/Kiev. Прямое поручение: переключить готовую сборку, подготовить новый промпт по остаткам и начать доработку. На выбор направления владелец ответил «1 2 3». Применён [STOREFLOW_REMAINING_IMPLEMENTATION_PROMPT_2026-10-24.md](../../prompts/storeflow/STOREFLOW_REMAINING_IMPLEMENTATION_PROMPT_2026-10-24.md). Источник подробных пользовательских правил — [TRADING_NEXT_20261024.md](../../docs/TRADING_NEXT_20261024.md).

## Что реализовано

**T1. План → учётные черновики → отдельное проведение.** Используется актуальный план сервера с revision. Названия точек явно связываются с активными store ID, товары — по точному SKU. Предпросмотр показывает направления, позиции, количества и доступность в учёте. Сохранение комплекта не меняет баланс/движения/рабочую XLSX. Черновики доступны своему пользователю/режиму и сохраняются при перезапуске. Повтор одного плана не создаёт второго комплекта. Отдельный подтверждённый post использует прежний Ledger.postInside в общей транзакции: нехватка товара, резерв, смена каталога или отказ другого документа откатывает весь комплект. Документы остаются в пути, приёмка отдельная. Новые операции проверяют data+stock, principal и main/worker epoch. Изменение исходных проводок и автоматический пост workflow не добавлялись.

**T2. Дата и неполученный остаток поступления.** Optional Received вычитается из Incoming; принятая часть уже входит в Stock. Optional Due date и явная дата расчёта учитывают только остаток в пределах горизонта включительно. Просроченное и позднее видны отдельно и не покрывают дефицит. Качество/расчёт блокируют неверные количества, over-receipt и недействительную дату положительного остатка. Старый flat incoming сохранён. Полный XLSX содержит новые числовые колонки.

**T3. XYZ/описательная сезонность.** Явно сопоставляются месяцы и столбцы. XYZ требует≥3 наблюдений/положительное среднее; default10/25% согласован с общей Analytics. Сезонность требует≥24 последовательных месяцев. Network складывает месячные векторы точек перед расчётом, а не усредняет классы. UI показывает результаты/причину недоступности, полный XLSX содержит CV,12 индексов и методику. Дата и месячные настройки восстанавливаются из ручного сеанса и recovery; готовые результаты и права плана не восстанавливаются. Автоматическая коррекция закупки по сезонности в этот первый объём не входит.

## Свежая приёмка

| Уровень | Результат |
|---|---|
| Выбор готовой early-close0.4.2 | PASS, applied=true, CURRENT backup сохранён, main/example прежние |
| Typecheck/lint и Windows pipeline | PASS, final attempt2 exit0 |
| Unit | PASS1723 теста/112 файлов, в том числе20 новых |
| Targeted real UI | PASS5/5,20.4с: ledger/restart/post, dated export, monthly manual restore, crash recovery, en/uk |
| Build/verify package | PASS160 compiled,29 docs,README,6 manifest artifacts |
| Frozen/source/docs | PASS480 source; все29 docs включая COMMERCIAL_PLAN совпадают source/ASAR/external; README external |
| Full dev UI | PASS180/180, без skip/flaky/errors,9.7мин |
| Full packaged UI | PASS178/178,2 dev-only skip, без flaky/unexpected/errors |
| Native cold close | PASS3/3, обычный WM_CLOSE собственного окна, exit0, без timeout/дочерних процессов |
| Настоящие даты XLSX | PASS3/3 на compiled reader/planner, включённые границы и поздняя дата, исходные хеши прежние |
| Финальный выбор0.4.3/граница | PASS: applied=true; оба launcher -Check; final AFTER/source --check PASS |

Детали/все исходные отказы: [VERIFICATION](VERIFICATION.md). Матрица требований — [FUNCTION_MATRIX](FUNCTION_MATRIX.md), изменения — [CHANGELOG](CHANGELOG.md), оставшиеся направления и точные границы — [REMAINING](REMAINING.md).

## Архивы и данные

Source-before470: [20261024-next-stage-initial](../../local-work/archives/20261024-next-stage-initial). Frozen final480: [20261024-next-stage-final](../../local-work/archives/20261024-next-stage-final), ZIP SHA-256 `9bb867d9d0b16a3742b5050c7337e276de5a0513b3763feb4cc6af94228275e7`. Обе копии реально восстановлены, CRC/hash/Git bundle проверены. Delta26 changed/10 added/0 removed применён и отменён в отдельной .git-init копии без commit: [patch-verification.json](patch-verification.json). К рабочему проекту повторно не применять.

На baseline было44 staged файла. Их cached patch SHA `160eaf315ac8e08f0c2527887741eb53dc3d77d7f5a5888f355f31bbe77bbd4d` сохранён; новые изменения не добавлялись в index. HEAD `7d171b30e361a2d8928e647a0ff17fb3cb7f0810`, branch feature/storeflow-expansion. Финальная [граница](AFTER.json):2717 старых файлов неизменны,26 ожидаемых изменений, неожиданных0; source480/freeze, профили, bot106, старые артефакты и рабочая БД совпадают. Исходный staged patch неизменен, HEAD/ветка прежние; оставшихся процессов StoreFlow нет. Сводный [FINAL_RESULT.json](FINAL_RESULT.json) фиксирует фактическую приёмку.

AppData SQLite проверяется только metadata/hash: SHA `561badf68dba686d66fe7a0b6de8db00065da177e4e76e05b9ee55edcb11f519`, bytes471040, mtime2026-10-16T22:21:13.504Z, WAL/SHM нет. Приложение/SQL/копия на ней не запускались. main/example в тесты не подключались. Схема11 проверена на синтетической v10 с проверенной pre-migration копией.

## Сборка и запуск

Новый комплект: [artifacts-final](../../local-work/stages/20261024-next-stage/artifacts-final), manifest [artifacts.json](../../local-work/stages/20261024-next-stage/artifacts.json). Версия0.4.3, unsigned, publish never. ASAR SHA `4c3a6060da2a5718eab5e5a376a5837849d31ca607827384337a842cdede7117`, EXE SHA `c1aa9049f568266a7253b201c54e74fe233ae3265b65b5112b6f77e3abca5d13`. Setup/Portable созданы, установщик не запускался.

Готовая early-close0.4.2 выбрана в начале этапа. После полной приёмки runner проверил отсутствие пользовательского StoreFlow и штатным selector выбрал новый комплект0.4.3: [final-selection-applied.txt](final-selection-applied.txt), applied=true. Текущий CURRENT указывает на local-work/stages/20261024-next-stage/artifacts-final; main/example и поля примера сохранены. Оба launcher -Check PASS, локальные ярлыки используют прежний OPEN_STOREFLOW.ps1. Пользовательские профили ради проверки не открывались. Предыдущий выбор сохранён в selection-history; его backup указан в результате selector.

После пользовательского открытия0.4.3 профиль мигрирует до схемы11 со штатной копией. Старый EXE со схемой10 не выполняет обратную миграцию; откат выбора не является откатом данных. Работающие гарантии и ограничения подробно описаны в пользовательской инструкции.
