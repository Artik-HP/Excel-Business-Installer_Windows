# Полный аудит работоспособности и готовности StoreFlow 0.3.0

Дата: 16 октября 2026 года, Europe/Kyiv. Проверялось текущее рабочее дерево на HEAD `1c1edc2`, включая имевшиеся незакоммиченные изменения. Это независимая оценка текущего состояния; результаты прежних аудитов не засчитывались как новый успешный запуск.

## 1. Общая оценка программы

**80 / 100 баллов. Стадия по заданной шкале: Release Candidate.**

**Готовность к коммерческому использованию: НЕТ для полноценного выпуска.** Контролируемый пилот основного локального учёта допустим на копии данных при отключении рискованных сценариев переноса. Высокая доля зелёных тестов не отменяет риск частичного изменения файлов при ошибке и отсутствие приёмки установки текущего выпуска.

| Показатель | Результат | Как рассчитан |
|---|---:|---|
| Общая готовность | 80% | Сумма весов семи категорий ниже |
| Функциональная исправность проверенных возможностей | 96.05% | (108 работающих + 0.5 × 3 частичных) / 114 проверенных |
| Покрытие проверками функционального перечня | 85.71% | 114 / 133; непроверенные и отсутствующие не засчитаны как прошедшие функциональный тест |
| Реализация подтверждённых требований | 91.43% | 64 эквивалентов / 70; 1 за полную, 0.5 за частичную, 0 за отсутствующую реализацию |
| Unit V8: исполнение функций | 49.27% | 1725 / 3501 функций, включая callbacks; это отдельная метрика кода |
| Unit V8: ветви / statements / строки | 58.64% / 65.79% / 66.73% | E2E не инструментированы V8, результаты не суммировались |

Функциональный перечень содержит 133 сгруппированных возможностей и команд: ✅ 108, 🟡 3, ❌ 3, ⚪ 14, 🔵 5. Один пункт может охватывать несколько проверенных вариантов; он не равен одной JS-функции, кнопке или тесту. Коэффициент 0.5 для частичных пунктов принят заранее как простая оценочная модель, а не измеренная частота отказов. Поэтому исправность выше нельзя читать как вероятность безотказной работы в эксплуатации. Числа полностью пересчитываются из [readiness-metrics.json](audit-evidence/20261016-readiness/readiness-metrics.json).

### Фактические запуски

| Проверка | Новый результат | Доказательство |
|---|---|---|
| TypeScript | PASS, exit 0 | [typecheck.log](audit-evidence/20261016-readiness/typecheck.log) |
| ESLint | FAIL: 7 ошибок в существующих audit-evidence/20261016-claude-verify | [lint.log](audit-evidence/20261016-readiness/lint.log) |
| Модульные/интеграционные тесты | 945/945, 55 файлов, 0 падений | [vitest.json](audit-evidence/20261016-readiness/vitest.json) |
| V8 coverage | Собран отдельным повтором; те же тесты не считаются новыми уникальными | [coverage.log](audit-evidence/20261016-readiness/coverage.log) |
| Electron E2E из текущего dist | 83 PASS, 0 FAIL, 0 skipped | [playwright.json](audit-evidence/20261016-readiness/playwright.json) |
| Electron E2E свежего упакованного EXE | 83 PASS, 0 FAIL, 0 skipped | [playwright-packaged.json](audit-evidence/20261016-readiness/playwright-packaged.json) |
| Независимые негативные проверки | 7 PASS / 4 FAIL из 11; 4 красных сценария представляют 2 корневых дефекта | [independent-probes.json](audit-evidence/20261016-readiness/independent-probes.json) |
| Все функции выражений и операции очистки | 72/72: 52 выражения + 20 операций, отдельные ожидаемые результаты | [helper-probes.json](audit-evidence/20261016-readiness/helper-probes.json) |
| npm ls | PASS, установленные зависимости согласованы | [npm-ls.log](audit-evidence/20261016-readiness/npm-ls.log) |
| npm audit (все зависимости) | 0 известных advisory, 603 зависимости по метаданным аудита | [npm-audit.json](audit-evidence/20261016-readiness/npm-audit.json) |
| Обычная сборка приложения | PASS; предупреждение о JS chunk 788.70 kB | [build.log](audit-evidence/20261016-readiness/build.log) |
| Штатная build:win | FAIL до упаковки на lint | [build-win-gate.log](audit-evidence/20261016-readiness/build-win-gate.log) |
| Прямой electron-builder: NSIS + Portable + MSI | PASS, exit 0; исходники не исправлялись ради прохождения gate | [packaging.log](audit-evidence/20261016-readiness/packaging.log) |
| Проверка состава пакета | 126 compiled-файлов совпадают, 19 документов внутри/снаружи ASAR согласованы | [package-verification.json](audit-evidence/20261016-readiness/package-verification.json) |
| Реальный Portable smoke | PASS, отдельная временная база, запуск/окно/завершение | [portable-smoke.log](audit-evidence/20261016-readiness/portable-smoke.log) |
| Нагрузка 50k товаров / 20k продаж | PASS | [load-results.json](audit-evidence/20261016-readiness/load-results.json) |
| Benchmark 10k/100k/500k/1M | Операции copy/filter/XLSX выполнены; команда в целом FAIL на запрещённом keyed update 1M | [bench-transfer.log](audit-evidence/20261016-readiness/bench-transfer.log) |

В штатных unit/E2E нет skipped; список всех выполненных названий тестов сохранён в JSON и логах. Повторные unit-запуски для coverage/трассировки и второй E2E на packaged не увеличивают количество уникальных 945 и 83. Дополнительные 72 точечные проверки и 11 негативных сценариев приведены отдельно. Наличие вызова IPC не равно проверке всех его результатов.

### Среда, сохранность и границы

- Windows 11 Домашняя x64, версия 10.0.26300, около 15.7 GiB доступной физической RAM; Node 24.21.0, npm 11.19.0, Electron 44.7.0. [platform.json](audit-evidence/20261016-readiness/platform.json). Это одна конкретная среда, не матрица совместимости.
- Пользовательская база не использовалась. Тесты создавали синтетические SQLite и файлы во временных каталогах. Fault injection подменяла rename только внутри отдельного тестового процесса и только для его синтетического второго результата.
- Исходная незакоммиченная работа сохранена; начальные статусы и SHA-256 — [baseline-git-status.txt](audit-evidence/20261016-readiness/baseline-git-status.txt), [baseline-hashes.json](audit-evidence/20261016-readiness/baseline-hashes.json). Проверка отсутствия изменений — [preservation.json](audit-evidence/20261016-readiness/preservation.json).
- Скриншоты, которые штатные E2E записывают в docs/screenshots, после прогона возвращены в исходное состояние; новые копии находятся только в каталоге доказательств. load-results.json также восстановлен. Исходники, тесты приложения, зависимости и конфигурация не исправлялись.
- Настоящие Google/Microsoft/Telegram/платные модели не вызывались. Указание Telegram/модели в имени E2E относится к loopback-серверу. OAuth в реальном браузере/аккаунте, реальная доставка и биллинг не подтверждены.
- Чистых Windows 10/11 VM, сертификата, физического принтера/сканера и стенда отказов питания нет. Установка/обновление/удаление текущих EXE/MSI, ярлыки и запуск после перезагрузки не засчитывались. Конфигурацию сборки не принимаем за результат этих проверок.
- Специализированный Codex Security Standard Scan не стартовал: "The selected scan target changed while the scan was starting. Try again." Повторный или подменный scan не создавался. npm audit, существующие регрессии и обзор границ IPC не заменяют завершённый независимый security scan. Нет основания заявлять отсутствие всех уязвимостей.
- Первая попытка подключения аудит-трассировщика packaged E2E остановилась до запуска тестов из-за экранирования Windows-пути в NODE_OPTIONS. Путь исправлен только в окружении аудитора, затем выполнен полный прогон; это не дефект приложения. Трассировщик также записал firstWindow timeout для намеренно безоконного фонового запуска: такой запуск не имеет окна, сам background E2E прошёл. Поэтому IPC-трасса частичная, а её отсутствие не считается падением функции. История — [playwright-packaged-setup-failed.log](audit-evidence/20261016-readiness/playwright-packaged-setup-failed.log). Первый набор helper-проб также содержал ошибочные параметры тестовых fixtures/ожидание INT, они исправлены по публичным схемам; не засчитаны как дефекты продукта ([helper-probes-invalid-fixtures.json](audit-evidence/20261016-readiness/helper-probes-invalid-fixtures.json)).

## 2. Инвентаризация и архитектура

Проанализированы AST всех 175 TS/TSX-исходников и перечень 71 тестового файла: 55 unit/integration + 16 UI spec. Обнаружены 168 IPC-действий, 550 JSX-мест управляющих элементов и 231 место кнопки. У всех кнопок есть onClick либо родительская форма; это статическая связность, не автоматическое доказательство их правильной работы. Полные карты: [inventory.json](audit-evidence/20261016-readiness/inventory.json), [IPC_MAP.md](audit-evidence/20261016-readiness/IPC_MAP.md), [UI_MAP.md](audit-evidence/20261016-readiness/UI_MAP.md).

18 разделов: Главная, Товары, Склады и остатки, Продажи, Магазины, Поставщики, Закупки, Прайс-листы, Excel, Конструктор переноса, Аналитика, Отчёты, Документы, Автоматизация, Интеграции, История операций, AI-помощник, Настройки. Права роли ограничивают меню и IPC.

```mermaid
flowchart LR
  UI[React renderer: 18 разделов] --> Bridge[preload: ограниченный IPC]
  Bridge --> Main[Electron main: права, диалоги, DPAPI, PDF]
  Main --> Worker[worker / Service: очередь и модули]
  Worker --> Ledger[Ledger: товары, остатки, проводки, партии]
  Worker --> Tables[Excel / table / transfer / clean / expr]
  Worker --> Business[Purchasing / Pricelists / Analysis / Reports / Documents]
  Worker --> Workflow[Workflow / Assistant]
  Ledger --> DB[(SQLite: WAL, FK, миграции)]
  Business --> DB
  Workflow --> DB
  Tables --> Files[Табличные файлы / резервные копии]
  Main --> Connections[OAuth / REST / уведомления / модель]
```

Renderer не выполняет SQL/доступ к файловой системе напрямую. Основные права, файловые диалоги и секреты находятся в main; core обеспечивает учётные транзакции; worker обслуживает тяжёлые операции. Деньги — целые копейки, количества — тысячные доли. Изменение SQLite атомарно в пределах транзакции; несколько файлов результата не объединены в транзакцию файловой системы — это отдельная обнаруженная проблема.

Прочитаны AGENTS.md, README, CHANGELOG, архитектура, матрица/планы, коммерческие границы, инструкции подключения/фона/подписи/сборки, прежние отчёты. Старые отчёты и снимки оценивались как исторические утверждения. Поиск TODO/FIXME не обнаружил отдельного надёжного списка оставшихся работ: основная незавершённость явно перечислена в требованиях/ограничениях, а не помечена TODO. Прямое построчное семантическое доказательство всех 3501 функций не выполнено и не заявляется.

### Таблица функциональных проверок

Статус ✅ означает корректный результат для конкретных исполненных сценариев. Он не означает проверку каждой комбинации входных данных. В таблице `test/lots*.test.ts` и подобные записи обозначают семейство файлов, а соответствующие фактические тесты доступны в vitest.json. Ссылки на JSON без пути относятся к этому каталогу доказательств.

| ID | Модуль / функция | Статус | Доказательство / граница проверки | Критичность |
|---|---|---|---|---|
| F001 | Каталог и справочники: Создание и редактирование товара, расширенная карточка | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/ui/stock.spec.ts; test/ui/app.spec.ts | Высокая |
| F002 | Каталог и справочники: Архивирование товара и запрет операций с архивным товаром | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/ui/stock.spec.ts; test/ui/app.spec.ts | Высокая |
| F003 | Каталог и справочники: Проверка пустого названия, дубликата артикула и неверной цены | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/ui/stock.spec.ts; test/ui/app.spec.ts | Высокая |
| F004 | Каталог и справочники: Поиск по названию, SKU и штрихкоду; фильтр категории, сортировка, страницы | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/ui/stock.spec.ts; test/ui/app.spec.ts | Высокая |
| F005 | Каталог и справочники: Массовое изменение розничных цен | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/ui/stock.spec.ts; test/ui/app.spec.ts | Высокая |
| F006 | Каталог и справочники: Создание, редактирование и отключение магазина или склада | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/ui/stock.spec.ts; test/ui/app.spec.ts | Высокая |
| F007 | Каталог и справочники: Карточка поставщика и проверка её полей | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/ui/stock.spec.ts; test/ui/app.spec.ts | Высокая |
| F008 | Каталог и справочники: Несколько поставщиков товара, цена и код поставщика | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/ui/stock.spec.ts; test/ui/app.spec.ts | Высокая |
| F009 | Каталог и справочники: История цен товара и поставщика | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/ui/stock.spec.ts; test/ui/app.spec.ts | Высокая |
| F010 | Учёт и проводки: Остатки отдельно по точкам; средневзвешенная себестоимость | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/lots*.test.ts; test/ui/stock.spec.ts; independent-probes.json:R06 | Высокая |
| F011 | Учёт и проводки: Поступление нескольких позиций | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/lots*.test.ts; test/ui/stock.spec.ts; independent-probes.json:R06 | Высокая |
| F012 | Учёт и проводки: Многопозиционная продажа и контроль доступного остатка | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/lots*.test.ts; test/ui/stock.spec.ts; independent-probes.json:R06 | Высокая |
| F013 | Учёт и проводки: Скидки и проверка превышения стоимости позиции | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/lots*.test.ts; test/ui/stock.spec.ts; independent-probes.json:R06 | Высокая |
| F014 | Учёт и проводки: Списание и возврат поставщику | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/lots*.test.ts; test/ui/stock.spec.ts; independent-probes.json:R06 | Высокая |
| F015 | Учёт и проводки: Инвентаризация, излишек/недостача и обязательная причина | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/lots*.test.ts; test/ui/stock.spec.ts; independent-probes.json:R06 | Высокая |
| F016 | Учёт и проводки: Перемещение между точками и товар в пути | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/lots*.test.ts; test/ui/stock.spec.ts; independent-probes.json:R06 | Высокая |
| F017 | Учёт и проводки: Подтверждение приёмки перемещения, защита от повторной приёмки | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/lots*.test.ts; test/ui/stock.spec.ts; independent-probes.json:R06 | Высокая |
| F018 | Учёт и проводки: Частичный возврат продажи с исходной себестоимостью | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/lots*.test.ts; test/ui/stock.spec.ts; independent-probes.json:R06 | Высокая |
| F019 | Учёт и проводки: Запрет возврата сверх проданного | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/lots*.test.ts; test/ui/stock.spec.ts; independent-probes.json:R06 | Высокая |
| F020 | Учёт и проводки: Идемпотентность UUID и отказ при том же UUID с другими данными | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/lots*.test.ts; test/ui/stock.spec.ts; independent-probes.json:R06 | Высокая |
| F021 | Учёт и проводки: Атомарность документа при ошибке второй позиции | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/lots*.test.ts; test/ui/stock.spec.ts; independent-probes.json:R06 | Высокая |
| F022 | Учёт и проводки: Неизменяемость проведённой истории | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/lots*.test.ts; test/ui/stock.spec.ts; independent-probes.json:R06 | Высокая |
| F023 | Учёт и проводки: Резервирование, свободный остаток, снятие резерва | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/lots*.test.ts; test/ui/stock.spec.ts; independent-probes.json:R06 | Высокая |
| F024 | Учёт и проводки: Журнал движений и остаток после движения | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/lots*.test.ts; test/ui/stock.spec.ts; independent-probes.json:R06 | Высокая |
| F025 | Учёт и проводки: Учёт партий и физический отбор FIFO | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/lots*.test.ts; test/ui/stock.spec.ts; independent-probes.json:R06 | Высокая |
| F026 | Учёт и проводки: FEFO и запрет продажи просроченной партии | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/lots*.test.ts; test/ui/stock.spec.ts; independent-probes.json:R06 | Высокая |
| F027 | Учёт и проводки: Уникальные серийные номера и контроль количества | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/lots*.test.ts; test/ui/stock.spec.ts; independent-probes.json:R06 | Высокая |
| F028 | Учёт и проводки: Возврат и перемещение исходных партий/серий | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/lots*.test.ts; test/ui/stock.spec.ts; independent-probes.json:R06 | Высокая |
| F029 | Учёт и проводки: Поиск партий, сроки годности и история партии | ✅ РАБОТАЕТ | test/ledger.test.ts; test/stock.test.ts; test/lots*.test.ts; test/ui/stock.spec.ts; independent-probes.json:R06 | Высокая |
| F030 | Закупки и прайсы: Расчёт заказа по продажам, запасам, резервам, пути и ожидаемым поставкам | ✅ РАБОТАЕТ | test/reorder.test.ts; test/purchasing.test.ts; test/pricelist.test.ts; test/ui/purchasing.spec.ts; test/ui/pricelist.spec.ts | Высокая |
| F031 | Закупки и прайсы: Минимальная партия, упаковка, срок поставки и бюджет | ✅ РАБОТАЕТ | test/reorder.test.ts; test/purchasing.test.ts; test/pricelist.test.ts; test/ui/purchasing.spec.ts; test/ui/pricelist.spec.ts | Высокая |
| F032 | Закупки и прайсы: Заказ поставщику: черновик, утверждение, отметка отправки с подтверждением | ✅ РАБОТАЕТ | test/reorder.test.ts; test/purchasing.test.ts; test/pricelist.test.ts; test/ui/purchasing.spec.ts; test/ui/pricelist.spec.ts | Высокая |
| F033 | Закупки и прайсы: Частичная приёмка заказа, цена накладной и закрытие | ✅ РАБОТАЕТ | test/reorder.test.ts; test/purchasing.test.ts; test/pricelist.test.ts; test/ui/purchasing.spec.ts; test/ui/pricelist.spec.ts | Высокая |
| F034 | Закупки и прайсы: Сверка заказа с накладной из файла | ✅ РАБОТАЕТ | test/reorder.test.ts; test/purchasing.test.ts; test/pricelist.test.ts; test/ui/purchasing.spec.ts; test/ui/pricelist.spec.ts | Высокая |
| F035 | Закупки и прайсы: Сравнение цен и выбор поставщика | ✅ РАБОТАЕТ | test/reorder.test.ts; test/purchasing.test.ts; test/pricelist.test.ts; test/ui/purchasing.spec.ts; test/ui/pricelist.spec.ts | Высокая |
| F036 | Закупки и прайсы: Импорт прайса: анализ, сопоставление, подтверждение похожего товара | ✅ РАБОТАЕТ | test/reorder.test.ts; test/purchasing.test.ts; test/pricelist.test.ts; test/ui/purchasing.spec.ts; test/ui/pricelist.spec.ts | Высокая |
| F037 | Закупки и прайсы: Ручные курсы валют, правила наценки и округление | ✅ РАБОТАЕТ | test/reorder.test.ts; test/purchasing.test.ts; test/pricelist.test.ts; test/ui/purchasing.spec.ts; test/ui/pricelist.spec.ts | Высокая |
| F038 | Закупки и прайсы: Применение прайса, история и откат импорта | ✅ РАБОТАЕТ | test/reorder.test.ts; test/purchasing.test.ts; test/pricelist.test.ts; test/ui/purchasing.spec.ts; test/ui/pricelist.spec.ts | Высокая |
| F039 | Аналитика и документы: KPI, сравнение периодов, выручка, категории и магазины | ✅ РАБОТАЕТ | test/analysis.test.ts; test/reportbuilder.test.ts; test/documents.test.ts; test/barcode.test.ts; test/ui/analytics.spec.ts; test/ui/documents.spec.ts | Высокая |
| F040 | Аналитика и документы: Стандартные отчёты каталога, продаж, остатков и движений | ✅ РАБОТАЕТ | test/analysis.test.ts; test/reportbuilder.test.ts; test/documents.test.ts; test/barcode.test.ts; test/ui/analytics.spec.ts; test/ui/documents.spec.ts | Высокая |
| F041 | Аналитика и документы: ABC/XYZ, Парето и матрица классификации | ✅ РАБОТАЕТ | test/analysis.test.ts; test/reportbuilder.test.ts; test/documents.test.ts; test/barcode.test.ts; test/ui/analytics.spec.ts; test/ui/documents.spec.ts | Высокая |
| F042 | Аналитика и документы: Оборачиваемость, неликвид, низкая маржа и стоимость запасов | ✅ РАБОТАЕТ | test/analysis.test.ts; test/reportbuilder.test.ts; test/documents.test.ts; test/barcode.test.ts; test/ui/analytics.spec.ts; test/ui/documents.spec.ts | Высокая |
| F043 | Аналитика и документы: Финансы, динамика цен и план-факт закупок | ✅ РАБОТАЕТ | test/analysis.test.ts; test/reportbuilder.test.ts; test/documents.test.ts; test/barcode.test.ts; test/ui/analytics.spec.ts; test/ui/documents.spec.ts | Высокая |
| F044 | Аналитика и документы: Конструктор отчётов: группировки, показатели, отбор, диаграммы | ✅ РАБОТАЕТ | test/analysis.test.ts; test/reportbuilder.test.ts; test/documents.test.ts; test/barcode.test.ts; test/ui/analytics.spec.ts; test/ui/documents.spec.ts | Высокая |
| F045 | Аналитика и документы: Сохранённые представления, повторное открытие и экспорт | ✅ РАБОТАЕТ | test/analysis.test.ts; test/reportbuilder.test.ts; test/documents.test.ts; test/barcode.test.ts; test/ui/analytics.spec.ts; test/ui/documents.spec.ts | Высокая |
| F046 | Аналитика и документы: Профиль компании и логотип в документах | ✅ РАБОТАЕТ | test/analysis.test.ts; test/reportbuilder.test.ts; test/documents.test.ts; test/barcode.test.ts; test/ui/analytics.spec.ts; test/ui/documents.spec.ts | Высокая |
| F047 | Аналитика и документы: Накладные, акты, заказ, КП, счёт, прайс, ценники и отчёт руководству | ✅ РАБОТАЕТ | test/analysis.test.ts; test/reportbuilder.test.ts; test/documents.test.ts; test/barcode.test.ts; test/ui/analytics.spec.ts; test/ui/documents.spec.ts | Высокая |
| F048 | Аналитика и документы: Выпуск с номером, неизменяемый журнал и защита от устаревшего превью | ✅ РАБОТАЕТ | test/analysis.test.ts; test/reportbuilder.test.ts; test/documents.test.ts; test/barcode.test.ts; test/ui/analytics.spec.ts; test/ui/documents.spec.ts | Высокая |
| F049 | Аналитика и документы: PDF офлайн: извлечение текста, колонтитулы, страницы и размеры этикеток | ✅ РАБОТАЕТ | test/analysis.test.ts; test/reportbuilder.test.ts; test/documents.test.ts; test/barcode.test.ts; test/ui/analytics.spec.ts; test/ui/documents.spec.ts | Высокая |
| F050 | Аналитика и документы: Экспорт печатных документов в XLSX | ✅ РАБОТАЕТ | test/analysis.test.ts; test/reportbuilder.test.ts; test/documents.test.ts; test/barcode.test.ts; test/ui/analytics.spec.ts; test/ui/documents.spec.ts | Высокая |
| F051 | Аналитика и документы: EAN-13, EAN-8, UPC-A, Code 128 и QR; проверка кодирования/декодирования | ✅ РАБОТАЕТ | test/analysis.test.ts; test/reportbuilder.test.ts; test/documents.test.ts; test/barcode.test.ts; test/ui/analytics.spec.ts; test/ui/documents.spec.ts | Высокая |
| F052 | Файлы и инструменты данных: XLSX: чтение/запись, листы, даты, cached results и нативные типы ячеек | ✅ РАБОТАЕТ | test/table-*.test.ts; test/xlsx-*.test.ts; test/excel*.test.ts; test/ui/legacy.spec.ts; test/ui/transfer.spec.ts; helper-probes.json | Высокая |
| F053 | Файлы и инструменты данных: Потоковый XLSX: разреженные строки, shared strings, прогресс и лимиты | ✅ РАБОТАЕТ | test/table-*.test.ts; test/xlsx-*.test.ts; test/excel*.test.ts; test/ui/legacy.spec.ts; test/ui/transfer.spec.ts; helper-probes.json | Высокая |
| F054 | Файлы и инструменты данных: XLSM: чтение значений с предупреждением о макросах | ✅ РАБОТАЕТ | test/table-*.test.ts; test/xlsx-*.test.ts; test/excel*.test.ts; test/ui/legacy.spec.ts; test/ui/transfer.spec.ts; helper-probes.json | Высокая |
| F055 | Файлы и инструменты данных: XLS/BIFF и XLSB: действительное чтение бинарных книг | ✅ РАБОТАЕТ | test/table-*.test.ts; test/xlsx-*.test.ts; test/excel*.test.ts; test/ui/legacy.spec.ts; test/ui/transfer.spec.ts; helper-probes.json | Высокая |
| F056 | Файлы и инструменты данных: CSV/TSV/TXT: кодировки, разделители, кавычки, пустые поля и ведущие нули | ✅ РАБОТАЕТ | test/table-*.test.ts; test/xlsx-*.test.ts; test/excel*.test.ts; test/ui/legacy.spec.ts; test/ui/transfer.spec.ts; helper-probes.json | Высокая |
| F057 | Файлы и инструменты данных: JSON: чтение/запись с точными длинными значениями | ✅ РАБОТАЕТ | test/table-*.test.ts; test/xlsx-*.test.ts; test/excel*.test.ts; test/ui/legacy.spec.ts; test/ui/transfer.spec.ts; helper-probes.json | Высокая |
| F058 | Файлы и инструменты данных: HTML-таблицы: чтение/запись и экранирование | ✅ РАБОТАЕТ | test/table-*.test.ts; test/xlsx-*.test.ts; test/excel*.test.ts; test/ui/legacy.spec.ts; test/ui/transfer.spec.ts; helper-probes.json | Высокая |
| F059 | Файлы и инструменты данных: SQL INSERT: безопасный импорт и экспорт без исполнения запросов | ✅ РАБОТАЕТ | test/table-*.test.ts; test/xlsx-*.test.ts; test/excel*.test.ts; test/ui/legacy.spec.ts; test/ui/transfer.spec.ts; helper-probes.json | Высокая |
| F060 | Файлы и инструменты данных: ODS: чтение табличных данных | ✅ РАБОТАЕТ | test/table-*.test.ts; test/xlsx-*.test.ts; test/excel*.test.ts; test/ui/legacy.spec.ts; test/ui/transfer.spec.ts; helper-probes.json | Высокая |
| F061 | Файлы и инструменты данных: Редактор: постраничные ячейки, добавление строк/столбцов и удаление строк | ✅ РАБОТАЕТ | test/table-*.test.ts; test/xlsx-*.test.ts; test/excel*.test.ts; test/ui/legacy.spec.ts; test/ui/transfer.spec.ts; helper-probes.json | Высокая |
| F062 | Файлы и инструменты данных: Сохранение рабочей копии без изменения исходного файла | ✅ РАБОТАЕТ | test/table-*.test.ts; test/xlsx-*.test.ts; test/excel*.test.ts; test/ui/legacy.spec.ts; test/ui/transfer.spec.ts; helper-probes.json | Высокая |
| F063 | Файлы и инструменты данных: Отмена/повтор с сохранением типов ячеек | ✅ РАБОТАЕТ | test/table-*.test.ts; test/xlsx-*.test.ts; test/excel*.test.ts; test/ui/legacy.spec.ts; test/ui/transfer.spec.ts; helper-probes.json | Высокая |
| F064 | Файлы и инструменты данных: 20 операций очистки; чистый preview, применение и история | ✅ РАБОТАЕТ | test/table-*.test.ts; test/xlsx-*.test.ts; test/excel*.test.ts; test/ui/legacy.spec.ts; test/ui/transfer.spec.ts; helper-probes.json | Высокая |
| F065 | Файлы и инструменты данных: Проверки качества: обязательные, уникальность, идентификаторы и аномалии | ✅ РАБОТАЕТ | test/table-*.test.ts; test/xlsx-*.test.ts; test/excel*.test.ts; test/ui/legacy.spec.ts; test/ui/transfer.spec.ts; helper-probes.json | Высокая |
| F066 | Файлы и инструменты данных: 52 функции выражений, десятичные расчёты и календарные даты | ✅ РАБОТАЕТ | test/table-*.test.ts; test/xlsx-*.test.ts; test/excel*.test.ts; test/ui/legacy.spec.ts; test/ui/transfer.spec.ts; helper-probes.json | Высокая |
| F067 | Файлы и инструменты данных: Фильтры И/ИЛИ/НЕ, сравнения и регулярные выражения с ограничениями | ✅ РАБОТАЕТ | test/table-*.test.ts; test/xlsx-*.test.ts; test/excel*.test.ts; test/ui/legacy.spec.ts; test/ui/transfer.spec.ts; helper-probes.json | Высокая |
| F068 | Файлы и инструменты данных: Автосопоставление столбцов и ручное подтверждение сомнительных совпадений | ✅ РАБОТАЕТ | test/table-*.test.ts; test/xlsx-*.test.ts; test/excel*.test.ts; test/ui/legacy.spec.ts; test/ui/transfer.spec.ts; helper-probes.json | Высокая |
| F069 | Файлы и инструменты данных: Шесть режимов переноса: copy, move, merge, update, appendNew, replace | ✅ РАБОТАЕТ | test/table-*.test.ts; test/xlsx-*.test.ts; test/excel*.test.ts; test/ui/legacy.spec.ts; test/ui/transfer.spec.ts; helper-probes.json | Высокая |
| F070 | Файлы и инструменты данных: Проверка без записи и отчёт было → стало | ✅ РАБОТАЕТ | test/table-*.test.ts; test/xlsx-*.test.ts; test/excel*.test.ts; test/ui/legacy.spec.ts; test/ui/transfer.spec.ts; helper-probes.json | Высокая |
| F071 | Файлы и инструменты данных: Обычный откат завершённого переноса с проверкой изменённых результатов | ✅ РАБОТАЕТ | test/table-*.test.ts; test/xlsx-*.test.ts; test/excel*.test.ts; test/ui/legacy.spec.ts; test/ui/transfer.spec.ts; helper-probes.json | Высокая |
| F072 | Файлы и инструменты данных: Шаблоны импорта/переноса и журнал результатов | ✅ РАБОТАЕТ | test/table-*.test.ts; test/xlsx-*.test.ts; test/excel*.test.ts; test/ui/legacy.spec.ts; test/ui/transfer.spec.ts; helper-probes.json | Высокая |
| F073 | Файлы и инструменты данных: Отмена обработки и следующие операции после отмены | ✅ РАБОТАЕТ | test/table-*.test.ts; test/xlsx-*.test.ts; test/excel*.test.ts; test/ui/legacy.spec.ts; test/ui/transfer.spec.ts; helper-probes.json | Высокая |
| F074 | Файлы и инструменты данных: XML: обычные таблицы читаются, один родитель с повторяющимися детьми теряет его поля | 🟡 ЧАСТИЧНО РАБОТАЕТ | independent-probes.json:R01,R02; src/core/table/xml.ts:21,145 | Высокая |
| F075 | Файлы и инструменты данных: Разбиение по столбцу: обычный запуск работает; поздний I/O-сбой оставляет часть результатов | 🟡 ЧАСТИЧНО РАБОТАЕТ | independent-probes.json:R03,R04,R05; src/core/table/transfer.ts:345,765 | Высокая |
| F076 | Сохранность: Восстановление перезаписанных файлов через журнал после неуспешного split-переноса | ❌ НЕ РАБОТАЕТ | independent-probes.json:R11; src/core/modules/transfer.ts:215,264 | Высокая |
| F077 | Планируемые табличные возможности: Запись в ODS | 🔵 НЕ РЕАЛИЗОВАНО | docs/REQUIREMENTS_MATRIX.md:T4,T9,T10,T11; src/core/table/formats.ts:507 | Средняя |
| F078 | Планируемые табличные возможности: Редактирование прямоугольного диапазона ячеек | 🔵 НЕ РЕАЛИЗОВАНО | docs/REQUIREMENTS_MATRIX.md:T4,T9,T10,T11; src/core/table/formats.ts:507 | Средняя |
| F079 | Планируемые табличные возможности: Переименование, дублирование и перестановка листов в книге | 🔵 НЕ РЕАЛИЗОВАНО | docs/REQUIREMENTS_MATRIX.md:T4,T9,T10,T11; src/core/table/formats.ts:507 | Средняя |
| F080 | Планируемые табличные возможности: Пользовательские стили, пересчёт формул и условное форматирование книги | 🔵 НЕ РЕАЛИЗОВАНО | docs/REQUIREMENTS_MATRIX.md:T4,T9,T10,T11; src/core/table/formats.ts:507 | Средняя |
| F081 | Автоматизация и помощник: Сценарии вручную, по интервалу и ежедневному расписанию | ✅ РАБОТАЕТ | test/workflow*.test.ts; test/assistant*.test.ts; test/ui/automation.spec.ts; test/ui/assistant.spec.ts; test/ui/background.spec.ts | Высокая |
| F082 | Автоматизация и помощник: Новый файл в папке, ожидание окончания копирования и пропуск старых файлов | ✅ РАБОТАЕТ | test/workflow*.test.ts; test/assistant*.test.ts; test/ui/automation.spec.ts; test/ui/assistant.spec.ts; test/ui/background.spec.ts | Высокая |
| F083 | Автоматизация и помощник: Очередь, повтор ошибки, отмена и пошаговый журнал | ✅ РАБОТАЕТ | test/workflow*.test.ts; test/assistant*.test.ts; test/ui/automation.spec.ts; test/ui/assistant.spec.ts; test/ui/background.spec.ts | Высокая |
| F084 | Автоматизация и помощник: Подтверждение/отклонение меняющих цены шагов | ✅ РАБОТАЕТ | test/workflow*.test.ts; test/assistant*.test.ts; test/ui/automation.spec.ts; test/ui/assistant.spec.ts; test/ui/background.spec.ts | Высокая |
| F085 | Автоматизация и помощник: Отчёт/backup/черновики закупки/анализ прайса/условие/уведомление как шаги | ✅ РАБОТАЕТ | test/workflow*.test.ts; test/assistant*.test.ts; test/ui/automation.spec.ts; test/ui/assistant.spec.ts; test/ui/background.spec.ts | Высокая |
| F086 | Автоматизация и помощник: Импорт/экспорт workflow, шаблоны и уведомления | ✅ РАБОТАЕТ | test/workflow*.test.ts; test/assistant*.test.ts; test/ui/automation.spec.ts; test/ui/assistant.spec.ts; test/ui/background.spec.ts | Высокая |
| F087 | Автоматизация и помощник: Фоновый процесс без видимого окна, один экземпляр и повторное открытие UI | ✅ РАБОТАЕТ | test/workflow*.test.ts; test/assistant*.test.ts; test/ui/automation.spec.ts; test/ui/assistant.spec.ts; test/ui/background.spec.ts | Высокая |
| F088 | Автоматизация и помощник: Локальный помощник RU/UK/EN: запрос → план → preview | ✅ РАБОТАЕТ | test/workflow*.test.ts; test/assistant*.test.ts; test/ui/automation.spec.ts; test/ui/assistant.spec.ts; test/ui/background.spec.ts | Высокая |
| F089 | Автоматизация и помощник: Действие помощника после подтверждения, защита от повторного применения | ✅ РАБОТАЕТ | test/workflow*.test.ts; test/assistant*.test.ts; test/ui/automation.spec.ts; test/ui/assistant.spec.ts; test/ui/background.spec.ts | Высокая |
| F090 | Автоматизация и помощник: Неизвестный/опасный запрос без изменения данных | ✅ РАБОТАЕТ | test/workflow*.test.ts; test/assistant*.test.ts; test/ui/automation.spec.ts; test/ui/assistant.spec.ts; test/ui/background.spec.ts | Высокая |
| F091 | Внешние контуры: REST download/upload и сохранённая синхронизация через реальный loopback HTTP | ✅ РАБОТАЕТ | test/connections.test.ts; test/integrations*.test.ts; test/ui/connections.spec.ts; test/ui/integrations.spec.ts | Высокая |
| F092 | Внешние контуры: Шифрование тестовых токенов Windows safeStorage и отсутствие plaintext в UI | ✅ РАБОТАЕТ | test/connections.test.ts; test/integrations*.test.ts; test/ui/connections.spec.ts; test/ui/integrations.spec.ts | Высокая |
| F093 | Внешние контуры: Telegram/webhook: локальный тестовый сервер, payload, ошибки и workflow | ✅ РАБОТАЕТ | test/connections.test.ts; test/integrations*.test.ts; test/ui/connections.spec.ts; test/ui/integrations.spec.ts | Высокая |
| F094 | Внешние контуры: OpenAI-совместимый протокол: локальный сервер, схема ответа и выбор модели | ✅ РАБОТАЕТ | test/connections.test.ts; test/integrations*.test.ts; test/ui/connections.spec.ts; test/ui/integrations.spec.ts | Высокая |
| F095 | Внешние контуры: Google Sheets / OneDrive / OAuth PKCE на настоящих аккаунтах | ⚪ НЕ ПРОВЕРЕНО | test/connections.test.ts; test/integrations.test.ts; docs/CONNECTIONS.md; живые аккаунты не использовались | Высокая |
| F096 | Внешние контуры: Фактическая доставка сообщения через настоящий Telegram | ⚪ НЕ ПРОВЕРЕНО | test/connections.test.ts; test/integrations.test.ts; docs/CONNECTIONS.md; живые аккаунты не использовались | Высокая |
| F097 | Внешние контуры: Платная/внешняя AI-модель и её реальные ответы | ⚪ НЕ ПРОВЕРЕНО | test/connections.test.ts; test/integrations.test.ts; docs/CONNECTIONS.md; живые аккаунты не использовались | Высокая |
| F098 | Сохранность и доступ: Создание владельца, вход по PIN и сохранение входного барьера после перезапуска | ✅ РАБОТАЕТ | test/users.test.ts; test/permissions.test.ts; test/migrations.test.ts; test/backup-retention.test.ts; test/ui/auth.spec.ts; test/ui/app.spec.ts; independent-probes.json:R07,R08 | Высокая |
| F099 | Сохранность и доступ: Роли продавца/наблюдателя/менеджера и запрет IPC за пределами прав | ✅ РАБОТАЕТ | test/users.test.ts; test/permissions.test.ts; test/migrations.test.ts; test/backup-retention.test.ts; test/ui/auth.spec.ts; test/ui/app.spec.ts; independent-probes.json:R07,R08 | Высокая |
| F100 | Сохранность и доступ: Восстановление PIN, защита последнего владельца и автоблокировка | ✅ РАБОТАЕТ | test/users.test.ts; test/permissions.test.ts; test/migrations.test.ts; test/backup-retention.test.ts; test/ui/auth.spec.ts; test/ui/app.spec.ts; independent-probes.json:R07,R08 | Высокая |
| F101 | Сохранность и доступ: Повреждённый users.json закрывает доступ | ✅ РАБОТАЕТ | test/users.test.ts; test/permissions.test.ts; test/migrations.test.ts; test/backup-retention.test.ts; test/ui/auth.spec.ts; test/ui/app.spec.ts; independent-probes.json:R07,R08 | Высокая |
| F102 | Сохранность и доступ: Backup открытой SQLite и восстановление с сохранением предыдущего состояния | ✅ РАБОТАЕТ | test/users.test.ts; test/permissions.test.ts; test/migrations.test.ts; test/backup-retention.test.ts; test/ui/auth.spec.ts; test/ui/app.spec.ts; independent-probes.json:R07,R08 | Высокая |
| F103 | Сохранность и доступ: Отказ от повреждённой копии без потери текущего каталога | ✅ РАБОТАЕТ | test/users.test.ts; test/permissions.test.ts; test/migrations.test.ts; test/backup-retention.test.ts; test/ui/auth.spec.ts; test/ui/app.spec.ts; independent-probes.json:R07,R08 | Высокая |
| F104 | Сохранность и доступ: Миграции старой синтетической базы и копия перед миграцией | ✅ РАБОТАЕТ | test/users.test.ts; test/permissions.test.ts; test/migrations.test.ts; test/backup-retention.test.ts; test/ui/auth.spec.ts; test/ui/app.spec.ts; independent-probes.json:R07,R08 | Высокая |
| F105 | Сохранность и доступ: Проверка целостности SQLite и связности учётных данных | ✅ РАБОТАЕТ | test/users.test.ts; test/permissions.test.ts; test/migrations.test.ts; test/backup-retention.test.ts; test/ui/auth.spec.ts; test/ui/app.spec.ts; independent-probes.json:R07,R08 | Высокая |
| F106 | Сохранность и доступ: Отдельная демо-база без изменения рабочей синтетической базы | ✅ РАБОТАЕТ | test/users.test.ts; test/permissions.test.ts; test/migrations.test.ts; test/backup-retention.test.ts; test/ui/auth.spec.ts; test/ui/app.spec.ts; independent-probes.json:R07,R08 | Высокая |
| F107 | Сохранность и доступ: Данные и настройки после штатного перезапуска | ✅ РАБОТАЕТ | test/users.test.ts; test/permissions.test.ts; test/migrations.test.ts; test/backup-retention.test.ts; test/ui/auth.spec.ts; test/ui/app.spec.ts; independent-probes.json:R07,R08 | Высокая |
| F108 | Сохранность и доступ: Сохранённый COMMIT и откат незавершённой транзакции после process.exit | ✅ РАБОТАЕТ | test/users.test.ts; test/permissions.test.ts; test/migrations.test.ts; test/backup-retention.test.ts; test/ui/auth.spec.ts; test/ui/app.spec.ts; independent-probes.json:R07,R08 | Высокая |
| F109 | Сохранность и доступ: Ротация errors.log и ограничение ежедневных резервных копий | ✅ РАБОТАЕТ | test/users.test.ts; test/permissions.test.ts; test/migrations.test.ts; test/backup-retention.test.ts; test/ui/auth.spec.ts; test/ui/app.spec.ts; independent-probes.json:R07,R08 | Высокая |
| F110 | UI и запуск: 18 разделов меню, доступность навигации на низком экране | ✅ РАБОТАЕТ | test/ui/app.spec.ts; test/ui/bigtable.spec.ts; test/ui/purchasing.spec.ts; scaling.png; portable-smoke.log; package-verification.json | Средняя |
| F111 | UI и запуск: Светлая/тёмная тема и RU/UK/EN | ✅ РАБОТАЕТ | test/ui/app.spec.ts; test/ui/bigtable.spec.ts; test/ui/purchasing.spec.ts; scaling.png; portable-smoke.log; package-verification.json | Средняя |
| F112 | UI и запуск: Виртуализация тысячи строк и прокрутка с клавиатуры | ✅ РАБОТАЕТ | test/ui/app.spec.ts; test/ui/bigtable.spec.ts; test/ui/purchasing.spec.ts; scaling.png; portable-smoke.log; package-verification.json | Средняя |
| F113 | UI и запуск: Отсутствие общего горизонтального overflow при 1024 px и zoom 125% | ✅ РАБОТАЕТ | test/ui/app.spec.ts; test/ui/bigtable.spec.ts; test/ui/purchasing.spec.ts; scaling.png; portable-smoke.log; package-verification.json | Средняя |
| F114 | UI и запуск: Перетаскивание таблицы и подтверждения опасных действий | ✅ РАБОТАЕТ | test/ui/app.spec.ts; test/ui/bigtable.spec.ts; test/ui/purchasing.spec.ts; scaling.png; portable-smoke.log; package-verification.json | Средняя |
| F115 | UI и запуск: Запуск текущей сборки Electron и сохранение состояния | ✅ РАБОТАЕТ | test/ui/app.spec.ts; test/ui/bigtable.spec.ts; test/ui/purchasing.spec.ts; scaling.png; portable-smoke.log; package-verification.json | Средняя |
| F116 | UI и запуск: Сборка NSIS/Portable/MSI прямым electron-builder | ✅ РАБОТАЕТ | test/ui/app.spec.ts; test/ui/bigtable.spec.ts; test/ui/purchasing.spec.ts; scaling.png; portable-smoke.log; package-verification.json | Средняя |
| F117 | UI и запуск: Состав app.asar и совпадение 126 compiled-файлов с текущим dist | ✅ РАБОТАЕТ | test/ui/app.spec.ts; test/ui/bigtable.spec.ts; test/ui/purchasing.spec.ts; scaling.png; portable-smoke.log; package-verification.json | Средняя |
| F118 | UI и запуск: Реальный запуск Portable в режиме smoke с отдельной временной базой | ✅ РАБОТАЕТ | test/ui/app.spec.ts; test/ui/bigtable.spec.ts; test/ui/purchasing.spec.ts; scaling.png; portable-smoke.log; package-verification.json | Средняя |
| F119 | UI и запуск: Глобальные пользовательские горячие клавиши заявленного плана | 🔵 НЕ РЕАЛИЗОВАНО | docs/REQUIREMENTS_MATRIX.md:U1; src/renderer | Низкая |
| F120 | Непроверенные условия: Мастер NSIS: выбор пути, флажок ярлыка и ярлык Пуск | ⚪ НЕ ПРОВЕРЕНО | В данном аудите нет чистой VM/сертификата/оборудования; это отсутствие подтверждения, а не установленная поломка | Высокая |
| F121 | Непроверенные условия: Установка и удаление MSI на чистой системе | ⚪ НЕ ПРОВЕРЕНО | В данном аудите нет чистой VM/сертификата/оборудования; это отсутствие подтверждения, а не установленная поломка | Высокая |
| F122 | Непроверенные условия: Обновление старой установленной версии до текущей без потери данных | ⚪ НЕ ПРОВЕРЕНО | В данном аудите нет чистой VM/сертификата/оборудования; это отсутствие подтверждения, а не установленная поломка | Высокая |
| F123 | Непроверенные условия: Удаление с сохранением данных и очисткой ярлыков | ⚪ НЕ ПРОВЕРЕНО | В данном аудите нет чистой VM/сертификата/оборудования; это отсутствие подтверждения, а не установленная поломка | Высокая |
| F124 | Непроверенные условия: Запуск после перезагрузки Windows и регистрация Task Scheduler установленной версии | ⚪ НЕ ПРОВЕРЕНО | В данном аудите нет чистой VM/сертификата/оборудования; это отсутствие подтверждения, а не установленная поломка | Высокая |
| F125 | Непроверенные условия: Windows 10 и другая чистая Windows 11 | ⚪ НЕ ПРОВЕРЕНО | В данном аудите нет чистой VM/сертификата/оборудования; это отсутствие подтверждения, а не установленная поломка | Высокая |
| F126 | Непроверенные условия: Подписанный сертификатом выпуск, timestamp и проверка доверия Windows | ⚪ НЕ ПРОВЕРЕНО | В данном аудите нет чистой VM/сертификата/оборудования; это отсутствие подтверждения, а не установленная поломка | Высокая |
| F127 | Непроверенные условия: Реальный принтер, сканер и экранный диктор | ⚪ НЕ ПРОВЕРЕНО | В данном аудите нет чистой VM/сертификата/оборудования; это отсутствие подтверждения, а не установленная поломка | Высокая |
| F128 | Непроверенные условия: Потеря питания/отказ диска и длительный непрерывный прогон | ⚪ НЕ ПРОВЕРЕНО | В данном аудите нет чистой VM/сертификата/оборудования; это отсутствие подтверждения, а не установленная поломка | Высокая |
| F129 | Непроверенные условия: Полный успешный удалённый CI именно для текущего рабочего дерева | ⚪ НЕ ПРОВЕРЕНО | В данном аудите нет чистой VM/сертификата/оборудования; это отсутствие подтверждения, а не установленная поломка | Высокая |
| F130 | Непроверенные условия: Завершённый специализированный Codex Security scan | ⚪ НЕ ПРОВЕРЕНО | В данном аудите нет чистой VM/сертификата/оборудования; это отсутствие подтверждения, а не установленная поломка | Высокая |
| F131 | Команды и документация: Стандартная команда npm run build:win и её lint-gate | ❌ НЕ РАБОТАЕТ | lint.log; build-win-gate.log; eslint.config.mjs | Высокая |
| F132 | Команды и документация: Полный стандартный benchmark 10k/100k/500k/1M с записью итогового JSON | ❌ НЕ РАБОТАЕТ | bench-transfer.log; scripts/bench-transfer.ts:135 | Средняя |
| F133 | Команды и документация: Согласованная документация возможностей текущей 0.3.0 | 🟡 ЧАСТИЧНО РАБОТАЕТ | README.md:37; docs/REQUIREMENTS_MATRIX.md:T1,T6; COMMERCIAL_RELEASE.md | Средняя |

### Все 52 выражения и 20 операций очистки

Каждая строка ниже реально запускалась с отдельным ожидаемым результатом в helper-probes.mjs. Для очистки дополнительно проверялось, что входная таблица не меняется. Это минимальный позитивный случай; более широкие ошибки/пустые/некорректные значения покрыты соответствующими существующими unit-файлами, но исчерпывающие комбинации не заявляются.

| Вид | Функция/операция | Статус | Конкретная проверка |
|---|---|---|---|
| expression | UPPER | ✅ | UPPER("чай") → ЧАЙ |
| expression | LOWER | ✅ | LOWER("ЧАЙ") → чай |
| expression | PROPER | ✅ | PROPER("чАЙ мИР") → Чай Мир |
| expression | TRIM | ✅ | TRIM("  a   b ") → a b |
| expression | CLEAN | ✅ | CLEAN("A" & [control] & "B") → AB |
| expression | LEN | ✅ | LEN("чай") → 3 |
| expression | LEFT | ✅ | LEFT("00123",2) → 00 |
| expression | RIGHT | ✅ | RIGHT("00123",2) → 23 |
| expression | MID | ✅ | MID("00123",3,2) → 12 |
| expression | SUBSTITUTE | ✅ | SUBSTITUTE("a-b","-","+") → a+b |
| expression | CONCAT | ✅ | CONCAT("00","7") → 007 |
| expression | REPT | ✅ | REPT("a",3) → aaa |
| expression | PAD | ✅ | PAD("7",3) → 007 |
| expression | DIGITS | ✅ | DIGITS("A-12 B3") → 123 |
| expression | NORMALIZE | ✅ | NORMALIZE("  Ａ  ") → A |
| expression | CONTAINS | ✅ | CONTAINS("ЧАЙ","чай") → TRUE |
| expression | STARTSWITH | ✅ | STARTSWITH("ЧАЙ","ч") → TRUE |
| expression | ENDSWITH | ✅ | ENDSWITH("ЧАЙ","й") → TRUE |
| expression | REGEXMATCH | ✅ | REGEXMATCH("AB12","[0-9]+") → TRUE |
| expression | REGEXEXTRACT | ✅ | REGEXEXTRACT("AB12","([0-9]+)") → 12 |
| expression | REGEXREPLACE | ✅ | REGEXREPLACE("a1b2","[0-9]","#") → a#b# |
| expression | SPLIT | ✅ | SPLIT("a;b;c",";",2) → b |
| expression | TEXT | ✅ | TEXT(7,2) → 7.00 |
| expression | ROUND | ✅ | ROUND(1.005,2) → 1.01 |
| expression | FLOOR | ✅ | FLOOR(-1.5) → -2 |
| expression | CEIL | ✅ | CEIL(-1.5) → -1 |
| expression | INT | ✅ | INT(-1.5) → -2 |
| expression | ABS | ✅ | ABS(-5) → 5 |
| expression | MOD | ✅ | MOD(7,3) → 1 |
| expression | POWER | ✅ | POWER(2,3) → 8 |
| expression | MIN | ✅ | MIN(3,1,2) → 1 |
| expression | MAX | ✅ | MAX(3,1,2) → 3 |
| expression | SUM | ✅ | SUM(0.1,0.2) → 0.3 |
| expression | AVG | ✅ | AVG(1,2,3) → 2 |
| expression | NUM | ✅ | NUM("12,5") → 12.5 |
| expression | IF | ✅ | IF(TRUE,"yes",1/0) → yes |
| expression | IFERROR | ✅ | IFERROR(1/0,7) → 7 |
| expression | COALESCE | ✅ | COALESCE("",0,3) → 0 |
| expression | AND | ✅ | AND(TRUE,1>0) → TRUE |
| expression | OR | ✅ | OR(FALSE,TRUE) → TRUE |
| expression | NOT | ✅ | NOT(FALSE) → TRUE |
| expression | ISBLANK | ✅ | ISBLANK("") → TRUE |
| expression | ISNUMBER | ✅ | ISNUMBER("12,5") → TRUE |
| expression | TODAY | ✅ | TODAY() → 2026-10-16 |
| expression | DATE | ✅ | DATE(2024,2,29) → 2024-02-29 |
| expression | PARSEDATE | ✅ | PARSEDATE("29.02.2024") → 2024-02-29 |
| expression | YEAR | ✅ | YEAR("2024-02-29") → 2024 |
| expression | MONTH | ✅ | MONTH("2024-02-29") → 2 |
| expression | DAY | ✅ | DAY("2024-02-29") → 29 |
| expression | ADDDAYS | ✅ | ADDDAYS("2024-02-28",1) → 2024-02-29 |
| expression | DATEDIFF | ✅ | DATEDIFF("2024-03-01","2024-02-28") → 2 |
| expression | FORMATDATE | ✅ | FORMATDATE("2024-02-29","DD.MM.YYYY") → 29.02.2024 |
| clean | trim | ✅ | Проверены результат и неизменность входной таблицы; параметры в helper-probes.mjs |
| clean | case | ✅ | Проверены результат и неизменность входной таблицы; параметры в helper-probes.mjs |
| clean | stripChars | ✅ | Проверены результат и неизменность входной таблицы; параметры в helper-probes.mjs |
| clean | removeEmptyRows | ✅ | Проверены результат и неизменность входной таблицы; параметры в helper-probes.mjs |
| clean | removeEmptyColumns | ✅ | Проверены результат и неизменность входной таблицы; параметры в helper-probes.mjs |
| clean | dedupe | ✅ | Проверены результат и неизменность входной таблицы; параметры в helper-probes.mjs |
| clean | toNumber | ✅ | Проверены результат и неизменность входной таблицы; параметры в helper-probes.mjs |
| clean | toDate | ✅ | Проверены результат и неизменность входной таблицы; параметры в helper-probes.mjs |
| clean | toText | ✅ | Проверены результат и неизменность входной таблицы; параметры в helper-probes.mjs |
| clean | padLeft | ✅ | Проверены результат и неизменность входной таблицы; параметры в helper-probes.mjs |
| clean | split | ✅ | Проверены результат и неизменность входной таблицы; параметры в helper-probes.mjs |
| clean | merge | ✅ | Проверены результат и неизменность входной таблицы; параметры в helper-probes.mjs |
| clean | compute | ✅ | Проверены результат и неизменность входной таблицы; параметры в helper-probes.mjs |
| clean | fill | ✅ | Проверены результат и неизменность входной таблицы; параметры в helper-probes.mjs |
| clean | renameColumn | ✅ | Проверены результат и неизменность входной таблицы; параметры в helper-probes.mjs |
| clean | deleteColumns | ✅ | Проверены результат и неизменность входной таблицы; параметры в helper-probes.mjs |
| clean | moveColumn | ✅ | Проверены результат и неизменность входной таблицы; параметры в helper-probes.mjs |
| clean | replace | ✅ | Проверены результат и неизменность входной таблицы; параметры в helper-probes.mjs |
| clean | filter | ✅ | Проверены результат и неизменность входной таблицы; параметры в helper-probes.mjs |
| clean | sort | ✅ | Проверены результат и неизменность входной таблицы; параметры в helper-probes.mjs |

## 3. Подтверждённые проблемы

### P1 / высокая — AUD-01. Частичная перезапись split-результатов при позднем сбое; штатного восстановления нет

**Место:** src/core/table/transfer.ts:345,765,795; src/core/table/formats.ts:516; src/core/modules/transfer.ts:215,264.

**Воспроизведение:** запустить `node audit-evidence/20261016-readiness/independent-probes.mjs`. R03 показывает корректное разбиение. R04 заставляет rename второго результата выбросить EACCES: первый новый CSV остаётся после ошибки. R05 заранее создаёт два оригинала: первый уже заменён новым CSV, второй остаётся прежним. R11 проходит через настоящий Service.execute и журнал: status=failed, outputs=[], backup=null, transferRollback отвечает «Откатить можно только завершённый перенос». При этом на диске остаются 2 копии оригиналов.

**Причина:** close() переименовывает каждый временный файл сразу; обработчик ошибки вызывает abort() временных файлов, но не восстанавливает уже опубликованные результаты. Метаданные backup/outputs попадают в журнал только при полном успехе. Счётчик created не используется для компенсации.

**Последствия:** операция сообщает об отказе, хотя часть выбранных файлов уже изменилась. Автоматическая повторная попытка может обработать смесь старых и новых результатов. Исходный файл-источник в пробах не менялся, копии оригиналов физически сохранились; это не потеря всей базы и не доказательство безвозвратной утраты данных. Но восстановление требует ручного поиска копий, интерфейс не помогает.

**Решение:** сначала полностью подготовить/проверить все временные результаты; до первой публикации устойчиво сохранить manifest исходных/резервных/целевых путей и хешей. При отказе компенсировать уже опубликованные файлы либо явно поддерживать состояние partial с безопасным восстановлением. Проверить сбой второго rename, закрытие процесса между публикациями и повторный запуск восстановления. Просто подавить исключение или разрешить rollback без достоверного manifest недостаточно. **Блокер коммерческого выпуска сценария многофайлового переноса.**

### P1 / средняя — AUD-02. XML тихо теряет поля родителя при повторяющихся вложенных элементах

**Место:** src/core/table/xml.ts:21,145. **Доказательство:** R01 проходит для обычного списка записей, R02 падает на семантическом сохранении данных.

**Вход:**

```xml
<root><item><id>001</id><part><n>10</n></part><part><n>20</n></part></item></root>
```

**Фактическая матрица:** `[["n"],["10"],["20"]]`. Поле id=001 исчезает, ошибки/предупреждения нет.

**Причина:** findRecords выбирает наибольший повторяющийся массив part как уровень записей, поэтому родитель item вообще не попадает в flattenXml. Поддержка повторяющихся составных полей в flattenXml не спасает неверно выбранный уровень.

**Последствия:** неверная структура/число строк при импорте XML, потеря ключей и возможное ошибочное сопоставление. Это не отказ всего XML: обычные плоские документы работают.

**Решение:** дать явный выбор уровня/пути записей либо предпочитать корневой контейнер с сохранением полей родителя, сигнализировать неоднозначность. Добавить регрессии для одной/нескольких записей, вложенных массивов разной длины и round-trip ключей.

### P1 / средняя — AUD-03. Стандартная Windows-сборка заблокирована lint

**Место:** eslint.config.mjs:3; package.json:build:win; audit-evidence/20261016-claude-verify/{electron-probe.mjs,explore.mts,gap-probe.mts,list-actions.mts,xlsx-million.mts,xlsx-read.mts}.

**Воспроизведение:** `npm run lint` или `npm run build:win`. Семь ошибок: неиспользуемые body, randomUUID, url, e, r, _ и explicit any. Они существовали до текущего аудита. ESLint сканирует старые диагностические артефакты, поскольку audit-evidence не исключён. build:win останавливается до упаковки; новый аудиторский код не является причиной этих семи ошибок.

**Последствия:** документированная команда выпуска непроходима на данном рабочем дереве. Прямая упаковка electron-builder выполнена успешно, поэтому неисправность gate отделена от способности сформировать установщик.

**Решение:** осознанно исключить одноразовые evidence-артефакты из продуктового lint либо привести их к lint-правилам; сохранить проверку src/test/scripts и повторить штатную build:win с нулевым кодом. В рамках аудита конфигурация/чужие файлы не изменялись.

### P2 / средняя — AUD-04. Стандартный benchmark заведомо падает на своём наборе 1M

**Место:** scripts/bench-transfer.ts:135; ограничение src/core/table/transfer.ts:185.

**Воспроизведение:** `npm run bench:transfer` без аргументов. Для 1M CSV copy, filter и XLSX запись выполняются; затем скрипт запускает keyed update с целью в 1M строк, получает документированный отказ «больше 500000 строк» и выходит с кодом 1. Итоговый bench-results.json не записывается.

**Причина:** проверка `rows <= 1_000_000` разрешает обе разные операции, хотя keyed limit равен 500000.

**Последствия:** полный проверочный сценарий красный, машинный итог недоступен, хотя поддержанные операции исправны. **Это не доказательство поломки CSV-переноса миллиона строк.**

**Решение:** для keyed update применять MAX_KEYED_ROWS, отдельной негативной проверкой подтверждать понятный отказ сверх лимита и сохранять завершённые замеры даже при ошибке.

### P2 / средняя — AUD-05. Документация противоречит текущим возможностям

**Место:** README.md (список форматов); docs/REQUIREMENTS_MATRIX.md:T1,T6; docs/KNOWN_LIMITATIONS.md (помечен историческим); docs/COMMERCIAL_RELEASE.md.

README в начале обещает XLS/XLSB, а ниже утверждает, что они не читаются. Матрица T6 по-прежнему отмечена как отсутствующая поддержка; T1 описывает старый непотоковый XLSX. Свежие legacy.spec.ts, xlsx unit и commercial-документ подтверждают действительное чтение и потоковую реализацию. Некоторые счётчики тестов и ограничения относятся к 0.2.0.

**Последствия:** пользователь не может однозначно определить доступные форматы и лимиты, инженер — обязательный перечень приёмки. Отчёт не выдаёт исторические статусы за текущее состояние.

**Решение:** согласовать README, матрицу и руководство с 0.3.0, вынести исторические сведения явно, различить редактор 50k, потоковый перенос и keyed target 500k; обновить ссылки на фактические результаты.

### Нереализованное по подтверждённым планам и известные ограничения

- T4: записи ODS нет. Чтение работает; XLSM-макросы не выполняются и не сохраняются.
- T9: прямоугольное редактирование диапазона не реализовано, обычная правка ячеек и undo/redo работают.
- T10: нет управления листами (переименовать/дублировать/переставить). Выбор существующего листа есть.
- T11: нет полноценного пользовательского форматирования, пересчёта формул, валидации и условного форматирования книги. Экспорт оформляет шапку; cached results читаются.
- G7: «место хранения» — текст, не отдельная модель адресных ячеек.
- U1: нет заявленных глобальных горячих клавиш.
- Нет автоматического обновления и шифрования SQLite. Документация открыто ограничивает эти возможности; самостоятельный штраф как за невыполненное требование не начислен, потому что они не заявлены обязательной функцией 0.3.0. Роли защищают действия в UI, не файл БД от владельца Windows.
- Нет фискализации/РРО/ПРРО и юридически обязательной отчётности. Это исключено требованиями; отсутствие не снижает оценку. Слова «отправлен заказ» обозначают статус, не фактическую отправку поставщику.
- Нативный API каждого конкретного CRM/POS/маркетплейса не обещается универсальным REST-провайдером. Потребуется отдельная приёмка схемы конкретного сервиса.

Непредоставленные сертификаты/аккаунты/VM, ошибка запуска security-инструмента и непроверенные условия перечислены отдельно; они не записаны как воспроизведённые поломки программы.

## 4. Производительность и устойчивость

| Сценарий | Новый замер |
|---|---:|
| XLSX write/read 10k | 315 / 204 ms |
| Импорт 10k / snapshot | 512 / 10 ms |
| XLSX write/read 50k | 1190 / 555 ms |
| Импорт 50k / snapshot | 4735 / 100 ms |
| 20k проводок продаж | 27 979 ms |
| KPI на 50k товаров и 20k продаж | 101 ms |
| Полный отчёт XLSX на 50k | 4195 ms |
| CSV copy/map/compute 1M | 8.03 s; 1 000 000 вставлено, 0 ошибок строк |
| CSV filter dry-run 1M | 6.16 s; 390 000 выбрано |
| CSV → XLSX 1M | 21.45 s; 1 000 000 вставлено |
| Keyed update 500k | 3.84 s; 500 000 без изменений |

Это замеры одной машины под одновременной нагрузкой аудита, без SLA. RSS комплексного load достиг 1535 MB; benchmark в одном долгом процессе сообщил до 2274 MB на 1M. Его peakRssMB отражает процесс/предыдущие этапы и не является изолированным пиком каждого алгоритма. Число строк проверялось результатом операции, но сравнение каждой ячейки миллионов строк отдельным oracle не выполнялось. Тестов на 4–8 GB RAM нет. Лимит keyed-цели 500k — установленное ограничение, а не авария на 1M.

Штатный рестарт и отдельная имитация аварийного process.exit подтвердили сохранность SQLite. Это не испытание внезапного отключения питания, битого диска, антивирусной блокировки всех файлов и не многодневный soak. Параллельные экземпляры и фоновый режим покрыты UI/регрессиями в изолированных каталогах.

## 5. Установка, обновление, подпись

Новый каталог сборки: `C:\Users\artik\AppData\Local\Temp\StoreFlow-readiness-20261016-39073480`. Прежние release-файлы не заменялись. Команда прямой упаковки: `npx electron-builder --config electron-builder.cjs --win nsis portable msi --x64` с STOREFLOW_BUILD_OUT на новый C:-каталог. Обычная npm run build выполнена до неё. Генерация лицензий в рамках обходной упаковки не запускалась повторно, чтобы не переписывать пользовательскую документацию; существующие файлы вошли и проверены по байтам. Это диагностическая сборка, не опубликованный коммерческий релиз.

| Файл | Размер, байт | Подпись | SHA-256 |
|---|---:|---|---|
| StoreFlow Business Manager 0.3.0.msi | 135233536 | NotSigned | 81FEEA96DA5716D391C455E34F1209F9CF32E483B0D64C8AF38FE908F561CFC1 |
| StoreFlow-Portable-0.3.0.exe | 121018950 | NotSigned | 83F1D577CD17E7AC3A572BC20B2CC6710EFB096C3892E4072C395F54448EAA42 |
| StoreFlow-Setup-0.3.0.exe | 121156297 | NotSigned | CBC871167E5A5D0735CD2684A9B4B9286AA9B0F62547FADFFEC85BBE225FF228 |

Сборка MSI прошла штатно без установки MSI; проверка содержимого app.asar и UI относится к win-unpacked из той же сборки, а не к результату выполнения msiexec. Portable реально запускался. NSIS мастер/ярлыки/обновление/удаление, MSI installation и Task Scheduler установленной версии в этой сессии не проходились. Исторические отчёты о прохождении 0.2.0/старой 0.3.0 не перенесены на изменённый код.

Ключи/сертификат не искались и не раскрывались. NotSigned — измеренный факт. Наличие конфигурации signing не даёт подтверждения подписи и репутации SmartScreen.

## 6. Распределение 100 баллов

Все семь категорий применимы; веса не перераспределялись. Полные баллы начислены только за проверенные подкритерии. За отсутствующую приёмку баллы не начислены, но она не объявлена поломкой.

| Категория | Максимум | Получено | Не получено |
|---|---:|---:|---:|
| Основные функции программы | 35 | 33 | 2 |
| Стабильность и целостность данных | 20 | 15.5 | 4.5 |
| Импорт, экспорт и обработка данных | 15 | 12.5 | 2.5 |
| Интерфейс и удобство использования | 10 | 8 | 2 |
| Установка, запуск и обновление | 10 | 5 | 5 |
| Безопасность и конфигурация | 5 | 3 | 2 |
| Тесты и техническая документация | 5 | 3 | 2 |
| **Итого** | **100** | **80** | **20** |

### Основные функции программы: 33/35

| Контрольная проверка | Вес | Зачтено |
|---|---:|---:|
| Каталог, точки и поставщики | 4 | 4 |
| Проводки и возвраты | 8 | 8 |
| Партии, серии, резервы | 4 | 4 |
| Закупки и прайс-листы | 6 | 6 |
| Аналитика и документы | 7 | 7 |
| Автоматизация, помощник и внешние контуры | 6 | 4 |

Локальные сценарии подтверждены. Из 6 баллов последнего блока подтверждены workflow 2, локальный помощник 1, локальные реализации протоколов 1; ещё 2 требуют настоящих внешних сервисов.

### Стабильность и целостность данных: 15.5/20

| Контрольная проверка | Вес | Зачтено |
|---|---:|---:|
| Атомарность SQLite и идемпотентность | 7 | 7 |
| Backup/restore и миграции | 5 | 5 |
| Многофайловый перенос при позднем сбое | 4 | 0.5 |
| Аварийное восстановление | 2 | 1 |
| Ротация логов и автокопий | 2 | 2 |

−3.5: отказавший split может оставить перезаписанный файл без штатного отката; копии на диске дают только ручной путь восстановления. −1: проверено завершение процесса, но не питание/диск/долгая эксплуатация.

### Импорт, экспорт и обработка данных: 12.5/15

| Контрольная проверка | Вес | Зачтено |
|---|---:|---:|
| Форматы и корректность значений | 5 | 4.5 |
| Очистка, качество и выражения | 3 | 3 |
| Редактор и расширенные операции с книгой | 3 | 1.5 |
| Шесть режимов переноса и сопоставление | 3 | 2.5 |
| Нагрузочные операции | 1 | 1 |

−0.5: XML теряет поля родителя. −1.5: диапазоны, управление листами, пользовательское форматирование и пересчёт формул отсутствуют; обычный редактор работает. −0.5: перенос в БД ограничен мастером каталога/остатков/продаж, а не произвольной схемой. Сбой многофайловой записи учтён в целостности повторно не штрафуется.

### Интерфейс и удобство использования: 8/10

| Контрольная проверка | Вес | Зачтено |
|---|---:|---:|
| Навигация, темы, локализация | 4 | 4 |
| Формы, предупреждения и управление | 3 | 2.5 |
| Компактный экран и клавиатура | 2 | 1.5 |
| Полная приёмка доступности | 1 | 0 |

−0.5: отсутствуют заявленные горячие клавиши. −0.5: проверены ограниченные размеры/масштаб, не все DPI и долгие переводы. −1: нет проверки реальным экранным диктором и полной ручной клавиатурной приёмки всех 550 JSX-мест.

### Установка, запуск и обновление: 5/10

| Контрольная проверка | Вес | Зачтено |
|---|---:|---:|
| Electron/упакованный EXE/Portable: реальный запуск | 3 | 3 |
| NSIS, Portable, MSI и проверка пакета | 2 | 2 |
| Стандартная release-команда | 1 | 0 |
| Установка, обновление, удаление и данные | 3 | 0 |
| Windows 10 и перезагрузка чистой ОС | 1 | 0 |

−1: build:win падает на lint; прямой packaging это не исправляет. −3: полный жизненный цикл установки 0.3.0 в этой сессии не выполнен. −1: нет нужных чистых ОС. Наличие EXE/MSI не доказывает эти сценарии.

### Безопасность и конфигурация: 3/5

| Контрольная проверка | Вес | Зачтено |
|---|---:|---:|
| Живой npm audit зависимостей | 1 | 1 |
| Sandbox/IPC/роли/валидация/Windows vault | 2 | 2 |
| Независимый специализированный security scan | 1 | 0 |
| Подписанный выпуск и доверие ОС | 1 | 0 |

−1: сканер завершил старт ошибкой, полного security-заключения нет. −1: реальные артефакты NotSigned; конфигурация подписи есть, сертификат отсутствует. Это дефициты приёмки, а не доказанные эксплуатируемые уязвимости.

### Тесты и техническая документация: 3/5

| Контрольная проверка | Вес | Зачтено |
|---|---:|---:|
| Модульные/интеграционные/E2E и воспроизводимые пробы | 2 | 2 |
| Глубина покрытия | 1 | 0.5 |
| Актуальность документации | 1 | 0.5 |
| Успешный удалённый release CI | 1 | 0 |

−0.5: функции 49.27%, ветви 58.64% по unit V8; E2E не объединены с этим покрытием. −0.5: README/матрица содержат противоречащие текущему коду сведения. −1: удалённый CI текущего состояния не выполнялся и локальный gate красный.

## 7. Реализация подтверждённых требований

Основа расчёта: 68 идентифицированных строк требований из матрицы и 2 дополнительные явные возможности коммерческого плана (фон и конфигурация подписи). Исторические статусы обновлены аналитически по текущим исходникам/прогонам. Метрика отвечает «написана ли требуемая возможность», а не «пригодна ли она к выпуску»: наличие реализации установщика засчитано здесь, но неизвестная корректность его установки не принесла баллов приёмки. Воспроизведённые ошибки XML/переноса снижают исправность/готовность; сам факт существования реализации этих требований не обнуляется.

Полных требований: 60; частичных: 8; отсутствующих: 2. Формула: (60 + 0.5 × 8) / 70 = **91.43%**. Эта равновесная метрика дана для воспроизводимости; важность учтена отдельно в шкале 100 баллов.

Частичные: I9 — воспроизводимый выпуск пока не проходит; T4 — ODS только чтение; T9 — нет диапазонов; X1 — в БД ограниченный мастер; G5 — ограниченные варианты частичной приёмки/отгрузки; G7 — адресное хранение текстом; U1 — нет горячих клавиш; Q2 — противоречивая документация. T10/T11 — отсутствующие расширенные операции с книгой. SG1 — именно конфигурация подписи; успешная подпись реальным сертификатом — отдельная непроверенная приёмка.

| ID | Подтверждённое требование | Реализация | Доля |
|---|---|---|---:|
| I1 | Чекбокс «Создать ярлык на рабочем столе» в мастере, по умолчанию вкл. | Есть | 1 |
| I2 | Ярлык в «Пуск» | Есть | 1 |
| I3 | Иконка приложения, ярлык → установленный EXE | Есть | 1 |
| I4 | Удаление убирает ярлыки; данные не удаляются без согласия | Есть | 1 |
| I5 | Обновление поверх без потери данных и ярлыка | Есть | 1 |
| I6 | Установка без прав администратора | Есть | 1 |
| I7 | Языки установщика RU/UK/EN | Есть | 1 |
| I8 | MSI | Есть | 1 |
| I9 | Воспроизводимая сборка через CI | Частично | 0.5 |
| T1 | XLSX читать/писать | Есть | 1 |
| T2 | CSV/TSV/TXT, кодировки UTF-8/BOM/1251, разделители, кавычки, ведущие нули | Есть | 1 |
| T3 | JSON, XML, HTML-таблицы | Есть | 1 |
| T4 | ODS | Частично | 0.5 |
| T5 | XLSM | Есть | 1 |
| T6 | XLS, XLSB | Есть | 1 |
| T7 | SQL-данные (импорт/экспорт) | Есть | 1 |
| T8 | PDF-экспорт отчётов | Есть | 1 |
| T9 | Редактирование: ячейки, диапазоны, строки/столбцы, undo/redo, поиск/замена, сортировка, фильтр | Частично | 0.5 |
| T10 | Несколько листов, переименование/дублирование/порядок | Нет | 0 |
| T11 | Форматирование, формулы, валидация, условное форм., закрепление | Нет | 0 |
| T12 | Очистка: дубликаты, пустые, пробелы, регистр, спецсимволы, типы, split/merge столбцов, вычисляемые, пропуски, аномалии, проверка артикулов/штрихкодов | Есть | 1 |
| T13 | Защита от formula injection при экспорте CSV/XLSX | Есть | 1 |
| X1 | Перенос между форматами (20 вариантов) | Частично | 0.5 |
| X2 | Условия: =,>,<,диапазон,пусто,содержит,начинается,regex,даты,нет во второй, цена изменилась, остаток<минимума; AND/OR/NOT, вложенные группы, шаблоны | Есть | 1 |
| X3 | Mapping: авто (точное/нормализованное/нечёткое с оценкой), ручной | Есть | 1 |
| X4 | Dry run, предпросмотр до/после, конфликты, резервная копия оригинала, откат, лог, отчёт пропусков/ошибок | Есть | 1 |
| X5 | Операции: copy / move / merge / update / replace — разные последствия | Есть | 1 |
| G1 | Поля товара: оптовая цена, производитель, макс./страховой запас, упаковка, срок годности, местоположение, изображение | Есть | 1 |
| G2 | Доп. поставщики товара, цена поставщика, код поставщика | Есть | 1 |
| G3 | Резервирование/снятие резерва | Есть | 1 |
| G4 | Товар в пути, ожидаемые поставки, прогнозируемый остаток | Есть | 1 |
| G5 | Недостача/излишек, частичная приёмка/отгрузка | Частично | 0.5 |
| G6 | Неизменяемая история, корректирующие операции | Есть | 1 |
| G7 | Склады vs магазины, места хранения | Частично | 0.5 |
| G8 | Партии, серийные номера, сроки годности | Есть | 1 |
| Z1 | Карточка поставщика (телефон, email, адрес, валюта, условия, срок, минимум заказа и т.д.) | Есть | 1 |
| Z2 | Расчёт заказа: ROP, позиция запаса, цель, продажи 7/30/60/90, срок, страховой запас, MOQ, кратность, бюджет | Есть | 1 |
| Z3 | Заказ поставщику: черновик, статусы, экспорт XLSX/CSV/PDF | Есть | 1 |
| Z4 | Сравнение цен, разбивка между поставщиками, частичные поставки, сверка с накладной | Есть | 1 |
| Z5 | Отправка требует подтверждения; без внешних сервисов | Есть | 1 |
| R1 | Массовая загрузка, определение структуры/заголовков | Есть | 1 |
| R2 | Сопоставление, новые/отсутствующие, изменение цен %, лучшая цена | Есть | 1 |
| R3 | Правила наценки, пересчёт розницы, валюта и курс на дату | Есть | 1 |
| R4 | История цен, файл обновления | Есть | 1 |
| A1 | ABC, XYZ, матрица, оборачиваемость, неликвид, без движения, топ, низкая маржа, сроки | Есть | 1 |
| A2 | Продажи по периодам/категориям/брендам/магазинам, сравнение периодов | Есть | 1 |
| A3 | Финансы: стоимость остатков, рентабельность, динамика цен, план-факт закупок | Есть | 1 |
| A4 | Конструктор отчётов | Есть | 1 |
| A5 | Dashboard: КПИ, дельта к прошлому периоду, графики (линия/столбцы/круг/комбо/тепловая/Парето) | Есть | 1 |
| W1 | Workflow: триггеры (время, файл в папке, вручную), шаги, условия, retry, очередь, история, уведомления, импорт/экспорт | Есть | 1 |
| W2 | Опасные шаги — только после подтверждения | Есть | 1 |
| B1 | Потоковая обработка CSV до 1 млн строк, прогресс, отмена | Есть | 1 |
| B2 | Виртуализация таблицы | Есть | 1 |
| D1 | Миграции | Есть | 1 |
| D2 | Новые сущности: заказы, история цен, правила, автоматизации, отчёты, пользователи, настройки | Есть | 1 |
| D3 | Backup/restore/integrity | Есть | 1 |
| D4 | Экспорт/импорт БД | Есть | 1 |
| M1 | Заказ, накладная, приход, акт списания, акт инвентаризации, перемещение, прайс, КП, счёт, ценники, этикетки, отчёт руководству | Есть | 1 |
| M2 | Реквизиты, логотип, нумерация, штрихкод/QR | Есть | 1 |
| M3 | Юридическое соответствие | Есть | 1 |
| N1 | Каркас интеграций; Telegram, REST (опционально); Google/OneDrive/CRM/POS — экран настройки, отключены | Есть | 1 |
| N2 | AI: локальный планировщик запросов → проверяемый план → предпросмотр → применение | Есть | 1 |
| U1 | 17 разделов, тёмная/светлая, горячие клавиши, drag&drop | Частично | 0.5 |
| U2 | RU/UK/EN | Есть | 1 |
| S1 | Пути, XML, CSV-инъекции, лимиты, секреты | Есть | 1 |
| S2 | Пользователи/роли | Есть | 1 |
| Q1 | Тесты A–I | Есть | 1 |
| Q2 | README, CHANGELOG, руководства, ограничения | Частично | 0.5 |
| BG1 | Отдельный фоновый процесс и Task Scheduler | Есть | 1 |
| SG1 | Конфигурация настоящей подписи и timestamping | Есть | 1 |

## 8. Что необходимо для 100 баллов

Потенциальный прирост — прогноз по текущей шкале после исправления и успешной повторной проверки. Это не обещание баллов. Пункты не дублируют друг друга и в сумме составляют 20 недостающих баллов. Новые найденные дефекты могут изменить итог.

| Приоритет | Конкретная работа и критерий приёмки | Возможный прирост |
|---|---|---:|
| P1 | Устойчивый многофайловый commit/manifest/компенсация; R04/R05/R11 зелёные, crash между публикациями безопасно восстанавливается | +3.5 |
| P1 | Исправить lint охват/артефакты и пройти именно стандартную build:win | +1.0 |
| P1 | Исправить выбор XML-записей; R02 сохраняет id, неоднозначность видима | +0.5 |
| P1 | Чистые VM: NSIS и MSI установка, ярлыки вкл/выкл, обновление 0.2→0.3 с seed-данными, удаление с сохранением данных | +3.0 |
| P1 | Подписать текущие EXE/MSI настоящим сертификатом, проверить timestamp и подпись полученного файла | +1.0 |
| P1 | Реальные разрешённые Google/Microsoft, Telegram и AI; ошибки авторизации/сети и перезапуск синхронизации | +2.0 |
| P1/P2 | Завершить независимый security scan текущего дерева; устранить и перепроверить его подтверждённые findings | +1.0 |
| P2 | Windows 10/другая Win11 и reboot; Task Scheduler после входа, полный выход/повторный запуск | +1.0 |
| P2 | Soak и стенд отказа питания/диска, восстановление копий на другом профиле Windows | +1.0 |
| P2 | Успешный удалённый CI с точной ревизией, E2E и установщиками; benchmark должен завершаться и сохранять JSON | +1.0 |
| P2 | Дополнить проверки непокрытых ветвей/действий, особенно ошибок чтения/записи, без тестов ради счётчика | +0.5 |
| P2 | Привести README/матрицу/руководство к 0.3.0; автоматизировать проверки расхождений версий и форматов | +0.5 |
| P2/P3 | Горячие клавиши; DPI/длинные переводы; screen-reader и клавиатурная приёмка всех типов форм | +2.0 |
| P3 | Диапазоны, операции с листами, пользовательское форматирование/формулы в рамках явно подтверждённого плана | +1.5 |
| P3 | Расширить безопасный перенос таблица↔БД за пределы текущих трёх импортных схем либо сузить требование X1 | +0.5 |
| **Итого** | | **+20.0** |

ODS-запись и адресное хранение остаются в проценте реализации широкого плана; нельзя прибавлять за них баллы повторно поверх уже распределённых весов. Если владелец официально исключит расширенные P3-возможности из требований релиза, нужно заново зафиксировать scope и веса, а не незаметно поднять оценку.

## 9. Финальный вердикт

Программа находится на этапе **Release Candidate по числовой шкале, 80/100**. Основное локальное ядро работоспособно: каталог, движения, продажи и возвраты, партии/серии/резервы, закупки, прайсы, отчёты, PDF, очистка/перенос и локальный помощник подтверждены исполнявшимися сценариями. 945 unit/integration и 83 E2E проходят как из dist, так и на свежем упакованном EXE; это существенная техническая база, но не завершённая коммерческая приёмка.

**Передавать продукт клиентам как полностью готовый и безопасный для единственного экземпляра рабочих данных сейчас нельзя.** Главный установленный риск — частичная перезапись результатов переноса без штатного восстановления после отказа; отдельно XML может тихо потерять ключи. Для ограниченного сопровождаемого пилота используйте копии данных, предварительно проверяйте результат XML и исключите перезапись нескольких выходных файлов в одном переносе. Приложение не заменяет фискальное/регламентированное бухгалтерское ПО — это соответствует его заявленному назначению.

Три задачи с максимальным эффектом: **(1)** закрыть атомарность/восстановление многофайловых переносов и тихую XML-потерю; **(2)** получить проходящую стандартную release-команду, подписанные дистрибутивы и воспроизводимый CI; **(3)** выполнить приёмку полного цикла установки/обновления/удаления на чистых ОС и живых интеграций с разрешёнными аккаунтами.

До 100 не хватает **20 баллов**. Эта разница включает и фактические дефекты, и явно названные дефициты проверки, и подтверждённые незавершённые требования. Оценка не является гарантией отсутствия неизвестных ошибок и не заменяет приёмку на копии реальных клиентских данных.

## Приложение A. Все IPC-действия: следы выполнения и точки контрактов

Всего 168. В свежих unit-трассах и packaged E2E зафиксированы 157 различных действий (93.45%); успешный ответ хотя бы раз — 156. Таблица ниже — **наблюдаемость вызовов**, не отдельная доля функциональной исправности и не гарантия assertions для каждого поля ответа. Отказы включают намеренные негативные/роль-запрещённые проверки. Ноль вызовов не означает отсутствие прямого unit-теста метода: часть ядра тестируется без Service.execute. Для каждого UI-контрола местоположение и обработчик доступны в UI_MAP.md; все 550 не помечались автоматически зелёными.

| Действие | Контракт | Обработчик/граница | Успешные / отклонённые вызовы | Наблюдаемость |
|---|---|---|---:|---|
| kpiCompare | src/shared/analysis.ts:52 | src/core/modules/analysis.ts:6 | 19 / 1 | Вызов подтверждён |
| abcXyz | src/shared/analysis.ts:53 | src/core/modules/analysis.ts:7 | 11 / 0 | Вызов подтверждён |
| turnover | src/shared/analysis.ts:65 | src/core/modules/analysis.ts:8 | 2 / 0 | Вызов подтверждён |
| deadStock | src/shared/analysis.ts:66 | src/core/assistant/index.ts:184, src/core/assistant/model.ts:103, src/core/modules/analysis.ts:9 | 5 / 0 | Вызов подтверждён |
| lowMargin | src/shared/analysis.ts:71 | src/core/modules/analysis.ts:10 | 5 / 0 | Вызов подтверждён |
| heatmap | src/shared/analysis.ts:78 | src/core/modules/analysis.ts:11 | 3 / 0 | Вызов подтверждён |
| financial | src/shared/analysis.ts:79 | src/core/modules/analysis.ts:12 | 2 / 0 | Вызов подтверждён |
| reportCatalog | src/shared/analysis.ts:80 | src/core/modules/analysis.ts:13 | 6 / 0 | Вызов подтверждён |
| reportRun | src/shared/analysis.ts:81 | src/core/modules/analysis.ts:14 | 26 / 9 | Вызов подтверждён |
| reportViews | src/shared/analysis.ts:82 | src/core/modules/analysis.ts:15 | 6 / 0 | Вызов подтверждён |
| reportViewSave | src/shared/analysis.ts:83 | src/core/modules/analysis.ts:16 | 5 / 1 | Вызов подтверждён |
| reportViewDelete | src/shared/analysis.ts:88 | src/core/modules/analysis.ts:18 | 2 / 0 | Вызов подтверждён |
| reportExport | src/shared/analysis.ts:89 | src/core/modules/analysis.ts:19 | 2 / 0 | Вызов подтверждён |
| assistantPlan | src/shared/assistant.ts:75 | src/core/modules/assistant.ts:5 | 20 / 0 | Вызов подтверждён |
| assistantExport | src/shared/assistant.ts:86 | src/core/modules/assistant.ts:6 | 4 / 0 | Вызов подтверждён |
| assistantApply | src/shared/assistant.ts:88 | src/core/modules/assistant.ts:12 | 4 / 2 | Вызов подтверждён |
| session | src/shared/auth.ts:25 | src/main.ts:462, src/core/modules/transfer.ts:121 | 7 / 0 | Вызов подтверждён |
| login | src/shared/auth.ts:26 | src/main.ts:464 | 20 / 0 | Вызов подтверждён |
| logout | src/shared/auth.ts:27 | src/main.ts:473 | 7 / 0 | Вызов подтверждён |
| userList | src/shared/auth.ts:28 | src/main.ts:477 | 29 / 0 | Вызов подтверждён |
| userCreate | src/shared/auth.ts:30 | src/main.ts:479 | 16 / 1 | Вызов подтверждён |
| userSetPin | src/shared/auth.ts:31 | src/main.ts:499 | 1 / 0 | Вызов подтверждён |
| userSetRole | src/shared/auth.ts:32 | src/main.ts:505 | 1 / 1 | Вызов подтверждён |
| userSetActive | src/shared/auth.ts:33 | src/main.ts:512 | 2 / 1 | Вызов подтверждён |
| userRemove | src/shared/auth.ts:34 | src/main.ts:519 | 0 / 0 | Нет трассы вызова |
| userRecover | src/shared/auth.ts:36 | src/main.ts:527 | 1 / 1 | Вызов подтверждён |
| protectionOff | src/shared/auth.ts:41 | Специальный dispatch main / helper; см. IPC_MAP.md | 1 / 1 | Вызов подтверждён |
| authAudit | src/shared/auth.ts:43 | src/core/modules/auth.ts:5 | 0 / 1 | Только отказ; позитивный ответ не подтверждён |
| connectionSyncList | src/shared/connections.ts:41 | src/main.ts:100 | 14 / 0 | Вызов подтверждён |
| connectionSyncSave | src/shared/connections.ts:42 | src/main.ts:104 | 1 / 0 | Вызов подтверждён |
| connectionSyncRun | src/shared/connections.ts:47 | src/main.ts:102 | 1 / 0 | Вызов подтверждён |
| connectionList | src/shared/connections.ts:51 | src/main.ts:128 | 15 / 0 | Вызов подтверждён |
| connectionSave | src/shared/connections.ts:52 | src/main.ts:130 | 1 / 0 | Вызов подтверждён |
| connectionSecret | src/shared/connections.ts:53 | src/main.ts:132 | 1 / 0 | Вызов подтверждён |
| connectionAuthorize | src/shared/connections.ts:54 | src/main.ts:134 | 0 / 0 | Нет трассы вызова |
| connectionDisconnect | src/shared/connections.ts:55 | src/main.ts:136 | 0 / 0 | Нет трассы вызова |
| connectionInspect | src/shared/connections.ts:56 | src/main.ts:138 | 1 / 0 | Вызов подтверждён |
| connectionDownload | src/shared/connections.ts:57 | src/main.ts:140 | 1 / 0 | Вызов подтверждён |
| connectionUpload | src/shared/connections.ts:58 | src/main.ts:156 | 1 / 0 | Вызов подтверждён |
| snapshot | src/shared/contracts.ts:214 | src/core/service.ts:212 | 393 / 1 | Вызов подтверждён |
| productSave | src/shared/contracts.ts:223 | src/core/service.ts:214 | 3876 / 3 | Вызов подтверждён |
| productSearch | src/shared/contracts.ts:224 | src/core/service.ts:216 | 8 / 0 | Вызов подтверждён |
| bulkPrice | src/shared/contracts.ts:225 | src/core/service.ts:235 | 0 / 0 | Нет трассы вызова |
| storeSave | src/shared/contracts.ts:226 | src/core/service.ts:240 | 40 / 1 | Вызов подтверждён |
| supplierSave | src/shared/contracts.ts:234 | src/core/service.ts:242 | 29 / 2 | Вызов подтверждён |
| post | src/shared/contracts.ts:256 | src/core/service.ts:244 | 100 / 4 | Вызов подтверждён |
| returnSale | src/shared/contracts.ts:285 | src/core/service.ts:246 | 1 / 0 | Вызов подтверждён |
| receiveTransfer | src/shared/contracts.ts:293 | src/core/service.ts:248 | 1 / 0 | Вызов подтверждён |
| lines | src/shared/contracts.ts:294 | src/core/service.ts:252 | 1 / 0 | Вызов подтверждён |
| settings | src/shared/contracts.ts:295 | src/core/service.ts:254, src/renderer/App.tsx:765 | 23 / 3 | Вызов подтверждён |
| excelOpen | src/shared/contracts.ts:304 | src/core/service.ts:284 | 18 / 0 | Вызов подтверждён |
| cancel | src/shared/contracts.ts:308 | src/core/service.ts:281 | 0 / 0 | Нет трассы вызова |
| excelEdit | src/shared/contracts.ts:309 | src/core/service.ts:297 | 3 / 0 | Вызов подтверждён |
| excelRows | src/shared/contracts.ts:316 | src/core/service.ts:299 | 9 / 0 | Вызов подтверждён |
| excelAppend | src/shared/contracts.ts:321 | src/core/service.ts:316 | 2 / 0 | Вызов подтверждён |
| excelExport | src/shared/contracts.ts:327 | src/core/service.ts:318 | 6 / 2 | Вызов подтверждён |
| excelCombine | src/shared/contracts.ts:335 | src/core/service.ts:324 | 4 / 1 | Вызов подтверждён |
| excelValidate | src/shared/contracts.ts:341 | src/core/service.ts:293 | 2 / 0 | Вызов подтверждён |
| excelCommit | src/shared/contracts.ts:349 | src/core/service.ts:295 | 2 / 0 | Вызов подтверждён |
| templateSave | src/shared/contracts.ts:358 | src/core/service.ts:336 | 1 / 0 | Вызов подтверждён |
| export | src/shared/contracts.ts:362 | src/core/service.ts:345, src/renderer/WorkflowEditor.tsx:68, src/core/workflow/steps.ts:314 | 30 / 0 | Вызов подтверждён |
| excelSave | src/shared/contracts.ts:368 | src/core/service.ts:352 | 0 / 0 | Нет трассы вызова |
| backup | src/shared/contracts.ts:372 | src/core/service.ts:358, src/renderer/WorkflowEditor.tsx:78, src/core/modules/transfer.ts:254 | 1 / 3 | Вызов подтверждён |
| restore | src/shared/contracts.ts:373 | src/core/service.ts:375 | 1 / 0 | Вызов подтверждён |
| backups | src/shared/contracts.ts:374 | src/core/service.ts:378 | 2 / 0 | Вызов подтверждён |
| demo | src/shared/contracts.ts:375 | src/core/service.ts:384 | 12 / 0 | Вызов подтверждён |
| assistant | src/shared/contracts.ts:376 | src/core/service.ts:409, src/renderer/App.tsx:762 | 1 / 0 | Вызов подтверждён |
| demoReset | src/shared/contracts.ts:382 | src/core/service.ts:395 | 1 / 1 | Вызов подтверждён |
| companyGet | src/shared/documents.ts:205 | src/core/modules/documents.ts:6 | 5 / 0 | Вызов подтверждён |
| companySave | src/shared/documents.ts:206 | src/core/modules/documents.ts:7 | 16 / 0 | Вызов подтверждён |
| companyLogo | src/shared/documents.ts:208 | src/core/modules/documents.ts:8 | 3 / 2 | Вызов подтверждён |
| companyLogoClear | src/shared/documents.ts:209 | src/core/modules/documents.ts:10 | 2 / 0 | Вызов подтверждён |
| docBuild | src/shared/documents.ts:211 | src/core/modules/documents.ts:11 | 47 / 3 | Вызов подтверждён |
| docCreate | src/shared/documents.ts:213 | src/core/modules/documents.ts:13 | 13 / 2 | Вызов подтверждён |
| docJournal | src/shared/documents.ts:214 | src/core/modules/documents.ts:14 | 5 / 0 | Вызов подтверждён |
| docCancel | src/shared/documents.ts:218 | src/core/modules/documents.ts:15 | 2 / 2 | Вызов подтверждён |
| docSources | src/shared/documents.ts:220 | src/core/modules/documents.ts:16 | 9 / 0 | Вызов подтверждён |
| docHtml | src/shared/documents.ts:225 | src/core/modules/documents.ts:17 | 2 / 1 | Вызов подтверждён |
| docXlsx | src/shared/documents.ts:227 | src/core/modules/documents.ts:19 | 4 / 1 | Вызов подтверждён |
| docPdf | src/shared/documents.ts:229 | Специальный dispatch main / helper; см. IPC_MAP.md | 13 / 1 | Вызов подтверждён |
| integrations | src/shared/integrations.ts:92 | src/main.ts:395, src/renderer/App.tsx:370 | 28 / 0 | Вызов подтверждён |
| integrationSave | src/shared/integrations.ts:93 | src/main.ts:397 | 6 / 2 | Вызов подтверждён |
| integrationSecretSet | src/shared/integrations.ts:111 | src/main.ts:401 | 4 / 1 | Вызов подтверждён |
| integrationSecretClear | src/shared/integrations.ts:115 | src/main.ts:405 | 1 / 0 | Вызов подтверждён |
| integrationTest | src/shared/integrations.ts:117 | Специальный dispatch main / helper; см. IPC_MAP.md | 3 / 0 | Вызов подтверждён |
| lotBalances | src/shared/lots.ts:45 | src/core/modules/stock.ts:60 | 6 / 0 | Вызов подтверждён |
| lotMovements | src/shared/lots.ts:54 | src/core/modules/stock.ts:61 | 7 / 0 | Вызов подтверждён |
| rates | src/shared/pricelist.ts:72 | src/core/modules/pricelist.ts:5 | 3 / 0 | Вызов подтверждён |
| rateSave | src/shared/pricelist.ts:73 | src/core/modules/pricelist.ts:6 | 12 / 2 | Вызов подтверждён |
| rateDelete | src/shared/pricelist.ts:80 | src/core/modules/pricelist.ts:7 | 1 / 0 | Вызов подтверждён |
| markups | src/shared/pricelist.ts:81 | src/core/modules/pricelist.ts:9 | 5 / 0 | Вызов подтверждён |
| markupSave | src/shared/pricelist.ts:82 | src/core/modules/pricelist.ts:10 | 8 / 3 | Вызов подтверждён |
| markupDelete | src/shared/pricelist.ts:92 | src/core/modules/pricelist.ts:11 | 2 / 0 | Вызов подтверждён |
| pricelistProfile | src/shared/pricelist.ts:93 | src/core/modules/pricelist.ts:12 | 4 / 0 | Вызов подтверждён |
| pricelistAnalyze | src/shared/pricelist.ts:94 | src/core/modules/pricelist.ts:13 | 30 / 0 | Вызов подтверждён |
| pricelistRows | src/shared/pricelist.ts:101 | src/core/modules/pricelist.ts:17 | 32 / 0 | Вызов подтверждён |
| pricelistDecide | src/shared/pricelist.ts:109 | src/core/modules/pricelist.ts:25 | 4 / 2 | Вызов подтверждён |
| pricelistApply | src/shared/pricelist.ts:122 | src/core/modules/pricelist.ts:26 | 15 / 3 | Вызов подтверждён |
| pricelistClose | src/shared/pricelist.ts:127 | src/core/modules/pricelist.ts:28 | 0 / 0 | Нет трассы вызова |
| pricelistExport | src/shared/pricelist.ts:128 | src/core/modules/pricelist.ts:29 | 1 / 0 | Вызов подтверждён |
| pricelistRuns | src/shared/pricelist.ts:129 | src/core/modules/pricelist.ts:35 | 4 / 0 | Вызов подтверждён |
| pricelistRollback | src/shared/pricelist.ts:132 | src/core/modules/pricelist.ts:36 | 3 / 3 | Вызов подтверждён |
| purchasePlan | src/shared/purchasing.ts:35 | src/core/modules/purchasing.ts:5 | 6 / 0 | Вызов подтверждён |
| purchases | src/shared/purchasing.ts:49 | src/core/modules/purchasing.ts:6 | 23 / 0 | Вызов подтверждён |
| purchase | src/shared/purchasing.ts:55 | src/core/modules/purchasing.ts:7 | 12 / 1 | Вызов подтверждён |
| purchaseSave | src/shared/purchasing.ts:57 | src/core/modules/purchasing.ts:8 | 30 / 8 | Вызов подтверждён |
| purchaseApprove | src/shared/purchasing.ts:65 | src/core/modules/purchasing.ts:9 | 13 / 1 | Вызов подтверждён |
| purchaseReopen | src/shared/purchasing.ts:67 | src/core/modules/purchasing.ts:10 | 1 / 1 | Вызов подтверждён |
| purchaseSend | src/shared/purchasing.ts:69 | src/core/modules/purchasing.ts:11 | 8 / 3 | Вызов подтверждён |
| purchaseReceive | src/shared/purchasing.ts:71 | src/core/modules/purchasing.ts:12 | 9 / 6 | Вызов подтверждён |
| purchaseCancel | src/shared/purchasing.ts:81 | src/core/modules/purchasing.ts:13 | 1 / 1 | Вызов подтверждён |
| purchaseClose | src/shared/purchasing.ts:86 | src/core/modules/purchasing.ts:14 | 2 / 1 | Вызов подтверждён |
| purchaseDelete | src/shared/purchasing.ts:88 | src/core/modules/purchasing.ts:15 | 1 / 1 | Вызов подтверждён |
| purchaseExport | src/shared/purchasing.ts:89 | src/core/modules/purchasing.ts:16 | 2 / 0 | Вызов подтверждён |
| purchaseReconcile | src/shared/purchasing.ts:91 | src/core/modules/purchasing.ts:22 | 7 / 1 | Вызов подтверждён |
| priceCompare | src/shared/purchasing.ts:103 | src/core/modules/purchasing.ts:54 | 6 / 0 | Вызов подтверждён |
| availability | src/shared/stock.ts:17 | src/core/modules/stock.ts:63 | 13 / 0 | Вызов подтверждён |
| reservations | src/shared/stock.ts:18 | src/core/modules/stock.ts:64 | 34 / 0 | Вызов подтверждён |
| reservationCreate | src/shared/stock.ts:26 | src/core/modules/stock.ts:82 | 10 / 8 | Вызов подтверждён |
| reservationRelease | src/shared/stock.ts:35 | src/core/modules/stock.ts:83 | 3 / 0 | Вызов подтверждён |
| stockMovements | src/shared/stock.ts:36 | src/core/modules/stock.ts:84 | 38 / 0 | Вызов подтверждён |
| productSuppliers | src/shared/stock.ts:45 | src/core/modules/stock.ts:85 | 13 / 1 | Вызов подтверждён |
| productSupplierSave | src/shared/stock.ts:46 | src/core/modules/stock.ts:86 | 17 / 1 | Вызов подтверждён |
| productSupplierDelete | src/shared/stock.ts:58 | src/core/modules/stock.ts:87 | 1 / 0 | Вызов подтверждён |
| priceHistory | src/shared/stock.ts:59 | src/core/modules/stock.ts:89 | 6 / 0 | Вызов подтверждён |
| backgroundStatus | src/shared/system.ts:5 | Специальный dispatch main / helper; см. IPC_MAP.md | 24 / 3 | Вызов подтверждён |
| backgroundSet | src/shared/system.ts:6 | Специальный dispatch main / helper; см. IPC_MAP.md | 0 / 0 | Нет трассы вызова |
| backgroundQuit | src/shared/system.ts:7 | Специальный dispatch main / helper; см. IPC_MAP.md | 0 / 0 | Нет трассы вызова |
| dbInfo | src/shared/system.ts:8 | src/core/modules/system.ts:8 | 48 / 3 | Вызов подтверждён |
| integrityCheck | src/shared/system.ts:9 | src/core/modules/system.ts:52 | 7 / 0 | Вызов подтверждён |
| preferences | src/shared/system.ts:11 | src/core/modules/system.ts:41 | 1 / 0 | Вызов подтверждён |
| excelReopen | src/shared/table.ts:19 | src/core/modules/table.ts:68 | 3 / 1 | Вызов подтверждён |
| excelOpenPath | src/shared/table.ts:25 | src/core/modules/table.ts:79 | 1 / 0 | Вызов подтверждён |
| excelClean | src/shared/table.ts:27 | src/core/modules/table.ts:81 | 13 / 4 | Вызов подтверждён |
| excelCheck | src/shared/table.ts:33 | src/core/modules/table.ts:125 | 2 / 0 | Вызов подтверждён |
| excelUndo | src/shared/table.ts:38 | src/core/modules/table.ts:164 | 7 / 1 | Вызов подтверждён |
| excelRedo | src/shared/table.ts:39 | src/core/modules/table.ts:177 | 2 / 1 | Вызов подтверждён |
| excelDeleteRows | src/shared/table.ts:40 | src/core/modules/table.ts:136 | 1 / 1 | Вызов подтверждён |
| transferOpen | src/shared/transfer.ts:171 | src/core/modules/transfer.ts:115 | 18 / 0 | Вызов подтверждён |
| transferReopen | src/shared/transfer.ts:175 | src/core/modules/transfer.ts:123 | 1 / 1 | Вызов подтверждён |
| transferClose | src/shared/transfer.ts:191 | src/core/modules/transfer.ts:130 | 1 / 0 | Вызов подтверждён |
| transferSuggest | src/shared/transfer.ts:192 | src/core/modules/transfer.ts:134 | 3 / 0 | Вызов подтверждён |
| transferPlan | src/shared/transfer.ts:202 | src/core/modules/transfer.ts:148 | 3 / 0 | Вызов подтверждён |
| transferRun | src/shared/transfer.ts:209 | src/core/modules/transfer.ts:159 | 9 / 2 | Вызов подтверждён |
| transferRuns | src/shared/transfer.ts:218 | src/core/modules/transfer.ts:231 | 11 / 0 | Вызов подтверждён |
| transferRunLog | src/shared/transfer.ts:221 | src/core/modules/transfer.ts:245 | 1 / 0 | Вызов подтверждён |
| transferRollback | src/shared/transfer.ts:222 | src/core/modules/transfer.ts:258 | 3 / 4 | Вызов подтверждён |
| transferReport | src/shared/transfer.ts:223 | src/core/modules/transfer.ts:322 | 3 / 0 | Вызов подтверждён |
| transferTemplates | src/shared/transfer.ts:227 | src/core/modules/transfer.ts:359 | 9 / 0 | Вызов подтверждён |
| transferTemplateSave | src/shared/transfer.ts:228 | src/core/modules/transfer.ts:376 | 2 / 2 | Вызов подтверждён |
| transferTemplateDelete | src/shared/transfer.ts:232 | src/core/modules/transfer.ts:388 | 1 / 0 | Вызов подтверждён |
| workflowList | src/shared/workflow.ts:222 | src/core/modules/workflow.ts:11 | 40 / 1 | Вызов подтверждён |
| workflowSave | src/shared/workflow.ts:223 | src/core/modules/workflow.ts:12 | 6 / 0 | Вызов подтверждён |
| workflowToggle | src/shared/workflow.ts:224 | src/core/modules/workflow.ts:13 | 0 / 0 | Нет трассы вызова |
| workflowDelete | src/shared/workflow.ts:225 | src/core/modules/workflow.ts:14 | 1 / 0 | Вызов подтверждён |
| workflowRun | src/shared/workflow.ts:227 | src/core/modules/workflow.ts:18 | 4 / 0 | Вызов подтверждён |
| workflowRuns | src/shared/workflow.ts:228 | src/core/modules/workflow.ts:19 | 31 / 0 | Вызов подтверждён |
| workflowRunDetail | src/shared/workflow.ts:233 | src/core/modules/workflow.ts:20 | 3 / 0 | Вызов подтверждён |
| workflowApprove | src/shared/workflow.ts:234 | src/core/modules/workflow.ts:21 | 1 / 0 | Вызов подтверждён |
| workflowReject | src/shared/workflow.ts:235 | src/core/modules/workflow.ts:22 | 1 / 0 | Вызов подтверждён |
| workflowCancel | src/shared/workflow.ts:236 | src/core/modules/workflow.ts:23 | 0 / 0 | Нет трассы вызова |
| workflowFolderPick | src/shared/workflow.ts:238 | src/core/modules/workflow.ts:24 | 3 / 0 | Вызов подтверждён |
| workflowFolders | src/shared/workflow.ts:239 | src/core/modules/workflow.ts:26 | 45 / 0 | Вызов подтверждён |
| workflowExport | src/shared/workflow.ts:240 | src/core/modules/workflow.ts:27 | 1 / 0 | Вызов подтверждён |
| workflowImport | src/shared/workflow.ts:241 | src/core/modules/workflow.ts:39 | 3 / 1 | Вызов подтверждён |
| notifications | src/shared/workflow.ts:242 | src/core/modules/workflow.ts:58 | 3 / 0 | Вызов подтверждён |
| notificationsRead | src/shared/workflow.ts:246 | src/core/modules/workflow.ts:59 | 1 / 0 | Вызов подтверждён |
| automationStatus | src/shared/workflow.ts:247 | src/core/modules/workflow.ts:63 | 168 / 8 | Вызов подтверждён |

## Приложение B. Доказательства и повторение

- [readiness-metrics.json](audit-evidence/20261016-readiness/readiness-metrics.json) — точный перечень, статусы, формулы, требования и веса.
- [vitest.json](audit-evidence/20261016-readiness/vitest.json), [coverage.log](audit-evidence/20261016-readiness/coverage.log), [playwright.json](audit-evidence/20261016-readiness/playwright.json), [playwright-packaged.json](audit-evidence/20261016-readiness/playwright-packaged.json) — новые запуски.
- [independent-probes.mjs](audit-evidence/20261016-readiness/independent-probes.mjs) / [independent-probes.json](audit-evidence/20261016-readiness/independent-probes.json) — минимальные безопасные воспроизведения дефектов и проверки SQLite. Их процесс возвращает 0 после сохранения полного отчёта даже при FAIL; статус берётся из summary/results, не из кода процесса.
- [helper-probes.mjs](audit-evidence/20261016-readiness/helper-probes.mjs) / [helper-probes.json](audit-evidence/20261016-readiness/helper-probes.json) — 72 точечных позитивных проверки; статус также из JSON.
- [unit-actions.jsonl](audit-evidence/20261016-readiness/unit-actions.jsonl), [packaged-actions.jsonl](audit-evidence/20261016-readiness/packaged-actions.jsonl), [ipc-runtime-coverage.json](audit-evidence/20261016-readiness/ipc-runtime-coverage.json) — трассы IPC; в них только тестовые данные.
- [inventory.json](audit-evidence/20261016-readiness/inventory.json), [UI_MAP.md](audit-evidence/20261016-readiness/UI_MAP.md), [IPC_MAP.md](audit-evidence/20261016-readiness/IPC_MAP.md) — все исходники, тесты, контракты и JSX-места.
- [build-win-gate.log](audit-evidence/20261016-readiness/build-win-gate.log), [packaging.log](audit-evidence/20261016-readiness/packaging.log), [release-artifacts.json](audit-evidence/20261016-readiness/release-artifacts.json), [package-verification.json](audit-evidence/20261016-readiness/package-verification.json) — сборка, её ограничения и SHA-256.
- [load-results.json](audit-evidence/20261016-readiness/load-results.json), [bench-transfer.log](audit-evidence/20261016-readiness/bench-transfer.log) — нагрузка. benchmark был запущен с cwd каталога доказательств, чтобы не затронуть прежний bench-results.json.
- [preservation.json](audit-evidence/20261016-readiness/preservation.json) — контроль сохранения исходников/документации/тестов и исходных скриншотов.

Отчёт относится к проверенному дереву, а не к последующим изменениям. Рабочая логика приложения не изменялась. Никаких commit/push/deploy/публикаций или сообщений внешним получателям не выполнялось.
