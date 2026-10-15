// Reporting only: no application files or user data are opened for mutation.
import fs from "node:fs";
import path from "node:path";
const out = "audit-evidence/20261015-technical";
const features = [];
let group = "";
function add(status, name, source, evidence, result) {
  features.push({
    id: `F${String(features.length + 1).padStart(3, "0")}`,
    group,
    status,
    name,
    source,
    evidence,
    result,
  });
}
function checked(
  name,
  source,
  test,
  result = "Положительные локальные сценарии пройдены",
) {
  add("checked", name, source, test, result);
}
function partial(name, source, test, result) {
  add("partial", name, source, test, result);
}
function absent(name, source, result) {
  add("absent", name, source, "Анализ реализации/реестра", result);
}
function unverified(name, source, result) {
  add("unverified", name, source, "Проверка не выполнена", result);
}
const unit = (name) => `test/${name}.test.ts; final-unit-results.json`;
const ui = "ui-packaged.log; test/ui";
const regression = "test/audit-independent.test.ts; final-unit-results.json";
group = "Справочники и склад";
checked(
  "Товары: создание/редактирование/архив/поиск",
  "src/core/ledger.ts; src/renderer/Forms.tsx",
  unit("ledger"),
);
checked(
  "Магазины/склады и поставщики",
  "src/core/ledger.ts; src/renderer/Forms.tsx",
  unit("ledger"),
);
checked(
  "Остатки по товарам и точкам",
  "src/core/ledger.ts; src/renderer/Stock.tsx",
  unit("stock"),
);
checked(
  "Поступления и закупочная себестоимость",
  "src/core/ledger.ts",
  unit("ledger"),
);
checked(
  "Продажи и запрет отрицательного остатка",
  "src/core/ledger.ts",
  unit("ledger"),
);
checked(
  "Возврат продажи с исходной себестоимостью",
  "src/core/ledger.ts; src/core/lots.ts",
  unit("lots"),
);
checked("Возврат поставщику", "src/core/ledger.ts", unit("ledger"));
checked("Списания", "src/core/ledger.ts", unit("stock"));
checked(
  "Инвентаризация и корректирующие движения",
  "src/core/ledger.ts",
  unit("stock"),
);
checked(
  "Перемещения между точками/транзит/приёмка",
  "src/core/ledger.ts",
  unit("stock"),
);
checked(
  "Входящий транзит в доступности точки",
  "src/core/ledger.ts",
  unit("stock"),
);
checked(
  "История движения и фильтры документов",
  "src/core/modules/stock.ts; src/renderer/Stock.tsx",
  unit("stock"),
);
checked(
  "Резервирование и освобождение остатков",
  "src/core/availability.ts; src/renderer/Stock.tsx",
  unit("stock"),
);
checked(
  "Атомарность многопозиционных проводок",
  "src/core/ledger.ts; src/core/lots.ts",
  unit("lots"),
);
checked("Идемпотентность проведения", "src/core/ledger.ts", unit("ledger"));
checked(
  "Неизменяемость проведённых документов",
  "src/core/ledger.ts",
  unit("ledger"),
);
checked(
  "Целые копейки/тысячные количества",
  "src/core/numbers.ts; src/core/database.ts",
  unit("ledger"),
);
checked(
  "Средневзвешенная финансовая себестоимость",
  "src/core/ledger.ts; src/core/lots.ts",
  unit("lots"),
);
checked(
  "Учёт партий и остатки партий",
  "src/core/lots.ts; src/renderer/Lots.tsx",
  unit("lots"),
);
checked(
  "Серии: уникальность, транзит, возврат",
  "src/core/lots.ts",
  unit("lots"),
);
checked(
  "Срок годности/запрет продажи просроченного",
  "src/core/lots.ts",
  unit("lots"),
);
checked("FEFO и FIFO физического отбора", "src/core/lots.ts", unit("lots"));
checked("Возврат в исходные партии", "src/core/lots.ts", unit("lots"));
checked(
  "Предупреждения по срокам/история партий",
  "src/core/lots.ts; src/renderer/Lots.tsx",
  unit("lots"),
);
partial(
  "Прослеживаемость серии в GUI",
  "src/renderer/Lots.tsx; src/core/lots.ts",
  ui,
  "Движения есть; нет общей карточки серии и сквозного поиска",
);
absent(
  "Поиск по номеру партии/серии",
  "src/shared/lots.ts; src/core/lots.ts; src/renderer/Lots.tsx",
  "Есть store/product, нет фильтра по строке кода/серии",
);
partial(
  "Большие списки партий/движений",
  "src/core/lots.ts; src/renderer/Lots.tsx",
  unit("lots"),
  "Лимиты списка 1000 и истории 200 без полной GUI-пагинации",
);
group = "Закупки и прайсы";
checked(
  "Предложения поставщиков и подбор",
  "src/core/purchasing.ts; src/renderer/Purchasing.tsx",
  unit("purchasing"),
);
checked(
  "Заказ поставщику: жизненный цикл",
  "src/core/purchasing.ts",
  unit("purchasing"),
);
checked(
  "Частичная приёмка заказа",
  "src/core/purchasing.ts",
  unit("purchasing"),
);
checked(
  "Сверка накладной и заказа",
  "src/core/purchasing.ts",
  unit("purchasing"),
);
checked(
  "Расчёт пополнения/минимум/бюджет",
  "src/core/reorder.ts",
  unit("reorder"),
);
checked(
  "Прайс: предпросмотр/сопоставление/импорт",
  "src/core/pricelist.ts; src/renderer/Pricelists.tsx",
  unit("pricelist"),
);
checked("Прайс: история и откат", "src/core/pricelist.ts", unit("pricelist"));
checked(
  "Валюта и правила наценки/округления",
  "src/core/markup.ts",
  unit("markup"),
);
group = "Аналитика и документы";
checked(
  "KPI и сравнение периодов",
  "src/core/analysis.ts; src/renderer/Analytics.tsx",
  unit("analysis"),
);
checked("ABC/XYZ", "src/core/analysis.ts", unit("analysis"));
checked("Оборачиваемость", "src/core/analysis.ts", unit("analysis"));
checked("Неликвиды и низкая маржа", "src/core/analysis.ts", unit("analysis"));
checked("Финансовая сводка", "src/core/analysis.ts", unit("analysis"));
checked("Тепловые карты", "src/core/analysis.ts", unit("analysis"));
checked(
  "Математика графиков/границы выборки",
  "src/renderer/chartmath.ts",
  unit("chartmath"),
);
checked(
  "Конструктор отчёта: поля/фильтры/группировки",
  "src/core/reportbuilder.ts",
  unit("reportbuilder"),
);
checked(
  "Сохранённые представления отчёта",
  "src/core/reportbuilder.ts",
  unit("reportbuilder"),
);
checked(
  "Отчёты XLSX/CSV из бизнес-модели",
  "src/core/excel.ts; src/core/reportbuilder.ts",
  unit("reportbuilder"),
);
checked(
  "Документы: immutable snapshot/журнал",
  "src/core/modules/documents.ts",
  unit("documents"),
);
checked(
  "Генерация PDF и предпросмотр",
  "src/main/main.ts; src/renderer/Documents.tsx",
  ui,
);
checked(
  "Шаблоны документов/реквизиты/логотип",
  "src/core/modules/documents.ts",
  unit("documents"),
);
checked(
  "Штрихкоды и QR на этикетках",
  "src/renderer/Barcode.tsx",
  unit("barcode"),
);
checked(
  "Печать/сохранение PDF через GUI",
  "src/renderer/Documents.tsx; src/main/main.ts",
  ui,
  "Проверено создание файлов; физический принтер не использовался",
);
group = "Excel и табличные файлы";
checked(
  "Чтение XLS (BIFF, включая Windows-1251)",
  "src/core/table/legacy.ts",
  unit("excel-commercial"),
);
checked("Чтение XLSB", "src/core/table/legacy.ts", unit("excel-commercial"));
checked(
  "Чтение XLSX",
  "src/core/table/xlsx-stream.ts",
  unit("excel-commercial"),
);
checked(
  "Чтение значений XLSM",
  "src/core/table/formats.ts",
  unit("table-formats"),
);
checked("Чтение ODS", "src/core/table/ods.ts", unit("table-formats"));
checked(
  "CSV/TSV/TXT: разделители/кавычки",
  "src/core/table/csv.ts",
  unit("table-csv"),
);
checked(
  "Кодировки UTF-8/UTF-16/1251 и выбор",
  "src/core/table/encoding.ts",
  unit("table-csv"),
);
checked(
  "JSON: таблицы и объекты",
  "src/core/table/json.ts",
  unit("table-formats"),
);
checked(
  "XML: ограниченный табличный формат",
  "src/core/table/xml.ts",
  unit("table-formats"),
);
checked(
  "HTML: таблицы без исполнения script",
  "src/core/table/html.ts",
  unit("table-formats"),
);
checked(
  "SQL: табличный import без исполнения SQL",
  "src/core/table/sql.ts",
  unit("table-formats"),
);
checked(
  "Экспорт XLSX/CSV/TSV/TXT/JSON/XML/HTML/SQL",
  "src/core/table/formats.ts",
  unit("table-formats"),
);
checked(
  "Потоковый XLSX/shared strings через диск",
  "src/core/table/xlsx-stream.ts",
  "xlsx-million.log; test/excel-commercial.test.ts",
  "1 млн строк, peak RSS 147 МиБ; не полная книга в RAM",
);
checked(
  "Прогресс и отмена чтения/переноса",
  "src/core/table/xlsx-stream.ts; src/core/modules/transfer.ts",
  unit("excel-commercial"),
);
partial(
  "Очень большие книги в обычном редакторе",
  "src/core/table/sheet.ts; src/renderer/Workbook.tsx",
  unit("table-engine"),
  "Редактор ограничен 50 000 строк; streaming доступен переносу",
);
checked(
  "Пустые/повреждённые/обрезанные файлы",
  "src/core/table/formats.ts; src/core/table/xlsx-stream.ts",
  unit("excel-commercial"),
);
checked(
  "Лимиты ZIP/XML/DTD/размеров",
  "src/core/table/xlsx-stream.ts; src/core/table/xml.ts",
  unit("excel-commercial"),
);
checked(
  "Разреженные строки/пустые ячейки/rich text",
  "src/core/table/xlsx-stream.ts",
  unit("excel-commercial"),
);
partial(
  "Чтение Excel-формул",
  "src/core/table/xlsx-stream.ts; src/core/table/legacy.ts",
  unit("excel-commercial"),
  "Только cached values; uncached отклоняются",
);
absent(
  "Пересчёт формул Excel",
  "src/core/table/formats.ts; src/core/table/xlsx-stream.ts",
  "Движка пересчёта нет",
);
absent(
  "Сохранение формул/макросов/оформления Excel",
  "src/shared/contracts.ts; src/core/table/formats.ts",
  "Табличная модель значений, не редактирование полной книги",
);
partial(
  "Сохранение типов ячеек при roundtrip",
  "src/shared/contracts.ts; src/core/table/formats.ts",
  regression,
  "AUDIT-XLSX-01: числа/boolean становятся строками",
);
partial(
  "Даты Excel 1900/1904",
  "src/core/table/xlsx-stream.ts",
  `${unit("excel-commercial")}; ${regression}`,
  "Современные/1904 проходят; serial1 неверен, AUDIT-XLSX-02",
);
checked(
  "Неверные числа/даты и обязательные столбцы импорта",
  "src/core/excel.ts",
  unit("excel"),
);
checked(
  "Импорт товаров/прайсов с предпросмотром",
  "src/core/excel.ts; src/renderer/Excel.tsx",
  `${unit("excel")}; ${ui}`,
);
checked(
  "Редактор: ячейки/строки/столбцы/Undo",
  "src/renderer/Workbook.tsx; src/core/modules/table.ts",
  `${unit("table-engine")}; ${ui}`,
);
checked(
  "Очистка: текст/числа/даты/пустые/дубли",
  "src/core/table/clean.ts",
  unit("table-clean"),
);
checked(
  "Выражения и вычисляемые столбцы",
  "src/core/table/expr.ts",
  unit("table-expr"),
);
checked(
  "Правила фильтров и групп условий",
  "src/core/table/rules.ts",
  unit("table-rules"),
);
partial(
  "Безопасность произвольных regex",
  "src/core/table/safe-regex.ts; src/core/table/expr.ts",
  regression,
  "AUDIT-REGEX-01: принятый шаблон превышает watchdog",
);
checked(
  "Сопоставление заголовков/нормализация",
  "src/core/table/matching.ts",
  unit("table-matching"),
);
checked(
  "Разделение и объединение столбцов",
  "src/core/table/tools.ts",
  unit("table-clean"),
);
checked(
  "Конструктор переноса: план/preview/run",
  "src/core/modules/transfer.ts; src/renderer/Transfer.tsx",
  `${unit("transfer-module")}; ${ui}`,
);
checked(
  "Режимы append/update/merge и конфликты",
  "src/core/table/transfer.ts",
  unit("table-transfer"),
);
checked(
  "Атомарная запись результата/backup/отмена",
  "src/core/table/transfer.ts; src/core/modules/transfer.ts",
  unit("transfer-module"),
);
partial(
  "Потоковость всех алгоритмов переноса",
  "src/core/table/transfer.ts",
  unit("table-transfer"),
  "Чтение потоковое; сортировки/merge/dedup хранят состояние",
);
partial(
  "Откат переноса после restore",
  "src/core/modules/transfer.ts",
  regression,
  "Локальный штатный откат есть; восстановленный manifest не доверенный, AUDIT-RESTORE-01",
);
group = "Подключения и AI";
partial(
  "Google Sheets API: чтение/запись матриц",
  "src/core/connections/providers.ts",
  `${unit("connections")}; ${regression}`,
  "API реален, локальный транспорт; AUDIT-DATA-01 обрезает широкую строку",
);
checked(
  "OAuth: PKCE/state/loopback/refresh/revoke",
  "src/core/connections/oauth.ts",
  unit("connections"),
  "Локальные протокольные сценарии; не реальный consent",
);
unverified(
  "Google: живой consent/read/write/refresh",
  "src/core/connections/providers.ts; src/core/connections/oauth.ts",
  "Тестовый Google аккаунт/ресурс не авторизован",
);
partial(
  "OneDrive: Graph browse/download/upload",
  "src/core/connections/providers.ts",
  unit("connections"),
  "Локальные HTTP fixtures; первая страница, буфер до 200 МБ",
);
absent(
  "Graph pagination/delta/resumable upload",
  "src/core/connections/providers.ts",
  "Нет обхода @odata.nextLink/upload sessions/delta",
);
unverified(
  "OneDrive: живой tenant/account/consent",
  "src/core/connections/providers.ts; src/core/connections/oauth.ts",
  "Тестовый Microsoft аккаунт/ресурс не авторизован",
);
partial(
  "Общий REST: JSON matrix/objects и upload",
  "src/core/connections/providers.ts",
  `${unit("connections")}; ${regression}; ${ui}`,
  "Локальный HTTP работает; матрица теряет хвостовые колонки",
);
checked(
  "Реестр подключаемых адаптеров",
  "src/core/connections/providers.ts",
  unit("connections"),
);
absent(
  "Готовые именованные CRM-провайдеры",
  "src/core/connections/providers.ts",
  "Поставляются Google/OneDrive/REST, не адаптер конкретной CRM",
);
absent(
  "Готовые именованные POS-провайдеры",
  "src/core/connections/providers.ts",
  "Общий REST не равен бизнес-интеграции POS",
);
checked(
  "Настройки подключений/локальный обмен GUI",
  "src/renderer/Connections.tsx",
  ui,
);
checked(
  "Сетевые тайм-ауты/429/retry/ограничение redirect",
  "src/core/connections/http.ts",
  unit("connections"),
);
checked(
  "Системное шифрование OAuth/API секретов",
  "src/main/main.ts; src/core/integrations/vault.ts",
  `${unit("connections")}; ${ui}`,
  "safeStorage/DPAPI на текущей ОС; raw tokens не возвращаются renderer",
);
checked(
  "Исходящий webhook POST",
  "src/core/integrations/http.ts",
  unit("integrations"),
  "Локальный сервер, заголовок секрета, ошибки/лимиты",
);
absent(
  "Входящий публичный REST/webhook server",
  "src/core/integrations; src/core/connections",
  "Нет входящего business API/listener",
);
checked(
  "Telegram: sendMessage/уведомления",
  "src/core/integrations/http.ts",
  unit("integrations"),
  "Локальный HTTP/ошибки, 10 с, 20 сообщений/мин",
);
absent(
  "Telegram: входящие команды/update handlers",
  "src/core/integrations",
  "Нет polling/getUpdates/Telegram webhook/команд",
);
unverified(
  "Telegram: фактическая доставка в чат",
  "src/core/integrations/http.ts",
  "Нет отдельного разрешённого тестового чата/token для live-приёмки",
);
checked(
  "AI: OpenAI-compatible HTTP и ошибки",
  "src/core/integrations/model.ts",
  unit("integrations-model"),
  "Локальный сервер; timeout30s/max_tokens300",
);
checked(
  "AI: строгий разбор Intent и разрешённые действия",
  "src/core/modules/assistant.ts; src/core/assistant",
  unit("assistant-parser"),
);
checked(
  "Локальный помощник без внешней модели",
  "src/core/modules/assistant.ts",
  unit("assistant"),
);
unverified(
  "Внешняя платная AI-модель",
  "src/core/integrations/model.ts",
  "Разрешение на платные запросы не запрашивалось/не получено; запросов не было",
);
partial(
  "Exactly-once внешних уведомлений",
  "src/core/workflow/engine.ts; src/core/integrations/http.ts",
  unit("workflow"),
  "Локальная очередь защищена; неопределённый сетевой исход может дать повтор внешней доставки",
);
group = "Автоматизация";
checked(
  "Workflow: редактор/шаги/manual run",
  "src/core/workflow/engine.ts; src/renderer/Automation.tsx",
  `${unit("workflow")}; ${ui}`,
);
checked(
  "Расписания interval/daily/weekly",
  "src/core/workflow/schedule.ts",
  unit("workflow-schedule"),
);
checked(
  "Триггеры файлов/событий и журнал",
  "src/core/workflow/engine.ts",
  unit("workflow"),
);
checked(
  "Отчёт/backup/import/sync шаги",
  "src/core/workflow/steps.ts",
  unit("workflow"),
);
checked(
  "Повтор шага/backoff/отмена/очередь",
  "src/core/workflow/engine.ts",
  unit("workflow"),
);
checked(
  "Single-instance и защита параллельного запуска",
  "src/main/main.ts; src/core/background.ts",
  `${unit("background")}; ${ui}`,
);
partial(
  "Безопасная смена БД при workflow",
  "src/core/service.ts; src/core/workflow/engine.ts",
  regression,
  "AUDIT-RACE-01: callback старого engine использует новую DB",
);
partial(
  "Безопасность автоматически восстановленных заданий",
  "src/core/service.ts; src/core/workflow/engine.ts",
  regression,
  "AUDIT-RESTORE-02: сохранённые enabled workflow/папки запускаются без rebinding",
);
checked(
  "Работа при закрытом окне/живом процессе",
  "src/main/main.ts",
  `${ui}; installed-background.json`,
);
checked(
  "Регистрация/удаление Task Scheduler из GUI",
  "src/core/background.ts; src/main/main.ts",
  "installed-background.json; installed-task.xml",
  "Реальная задача зарегистрирована/прочитана/удалена; installed EXE с временной DB",
);
unverified(
  "Старт после перезагрузки и входа Windows",
  "src/core/background.ts",
  "LogonTrigger создан, реальная перезагрузка/вход не выполнялись",
);
absent(
  "Работа после полного штатного завершения процесса",
  "src/main/main.ts; src/core/background.ts",
  "Scheduler — LogonTrigger, постоянно работающего Service/таймерного запуска нет",
);
absent(
  "Работа после выхода пользователя Windows",
  "src/core/background.ts",
  "InteractiveToken требует интерактивной сессии",
);
absent(
  "Работа до первого входа Windows",
  "src/core/background.ts",
  "Windows Service/неинтерактивная учётная запись не реализованы",
);
group = "Доступ, база и настройки";
checked(
  "PIN/scrypt, роли и capability checks",
  "src/core/auth/users.ts; src/shared/permissions.ts",
  `${unit("users")}; ${unit("permissions")}`,
);
checked(
  "Блокировка/idle/rate limit входа/recovery",
  "src/core/auth/users.ts; src/renderer/Auth.tsx",
  `${unit("users")}; ${ui}`,
);
checked(
  "Ограниченный preload IPC/запрет renderer SQL/FS",
  "src/preload.ts; src/main/main.ts",
  `${unit("permissions")}; ${ui}`,
);
checked(
  "Параметризованные SQL/транзакции/foreign keys",
  "src/core/database.ts; src/core/ledger.ts",
  unit("ledger"),
);
checked(
  "Миграции и перенос старой БД",
  "src/core/migrations.ts; src/core/database.ts",
  unit("migrations"),
  "Локальная synthetic v1 fixture; отсутствует в Git/CI",
);
checked(
  "Live snapshot/backup и восстановление валидной БД",
  "src/core/database.ts; src/core/service.ts",
  unit("migrations"),
  "На временных БД; файловые capabilities учитываются отдельно",
);
partial(
  "Полная диагностика целостности партий",
  "src/core/database.ts",
  regression,
  "AUDIT-DB-01: несовпадение lot_balances не обнаружено",
);
checked(
  "Раздельные demo/working database",
  "src/core/service.ts",
  unit("extended"),
);
checked(
  "Журнал операций/диагностический экспорт",
  "src/core/modules/system.ts; src/renderer/SystemPanel.tsx",
  `${unit("audit")}; ${ui}`,
);
checked(
  "Настройки/тема/локализация RU/UK/EN интерфейса",
  "src/renderer/i18n.ts; src/renderer/App.tsx",
  `${unit("locales")}; ${ui}`,
);
partial(
  "Показ ошибок всех UI-запросов",
  "src/renderer/useQuery.ts; src/renderer/Automation.tsx",
  "Анализ catch/обход экранов",
  "Некоторые catch пусты; ошибка чтения может выглядеть пустым списком",
);
group = "Поставка и CI";
checked(
  "NSIS x64: сборка текущего кода",
  "electron-builder.cjs; build/installer.nsh",
  "build-win.log; package.json (evidence)",
);
checked(
  "Portable x64: сборка и запуск",
  "electron-builder.cjs",
  "build-win.log; launch-minimal-path.json",
);
checked(
  "Целостность пакета/ASAR/размеры/SHA256",
  "scripts/verify-package.mjs",
  "package.json (evidence); artifacts-final.json",
  "120 compiled файлов, 19 bundled docs и README совпадают",
);
checked(
  "Запуск нового unpacked EXE",
  "src/main/main.ts",
  "launch-minimal-path.json; ui-packaged.log",
);
checked(
  "Запуск существующей установленной версии",
  "src/main/main.ts",
  "launch-minimal-path.json; installed-background.json",
  "С --verify и отдельной временной DB",
);
checked(
  "Запуск без внешних Node/Python в PATH",
  "src/main/main.ts",
  "launch-minimal-path.json",
  "3 реальных EXE запущены; не чистая ОС без devtools",
);
unverified(
  "NSIS: повторная установка/обновление/удаление",
  "scripts/verify-release.ps1; build/installer.nsh",
  "Сохранена обнаруженная пользовательская установка; guard остановил приёмку",
);
unverified(
  "NSIS: desktop checkbox on/off и Start Menu",
  "build/installer.nsh; electron-builder.cjs",
  "Отдельный checkbox и логика в коде есть; оба выбора в текущем аудите не установлены",
);
unverified(
  "NSIS: три языка мастера",
  "electron-builder.cjs; build/installer.nsh",
  "RU/UK/EN ресурсы есть; три интерактивных варианта не пройдены",
);
partial(
  "MSI: сборка и валидация",
  "electron-builder.cjs; scripts/audit-msi.cjs",
  "build-msi.log; build-msi-diagnostic-r2.log; msi-tables.json",
  "Стандартная сборка LGHT1105; diagnostic -sval создан, не ICE validated",
);
unverified(
  "MSI: установка/обновление/удаление",
  "scripts/verify-release.ps1",
  "Диагностический пакет не устанавливался поверх пользовательской NSIS-установки",
);
absent(
  "MSI: отдельный desktop checkbox/три языка",
  "audit-evidence/20261015-technical/msi-tables.json",
  "Сгенерированный MSI — ProductLanguage1033, общий ProductFeature; NSIS custom page к MSI не применяется",
);
checked(
  "Конфигурация настоящей подписи с fail-closed",
  "scripts/signing.cjs",
  unit("signing"),
);
absent(
  "Действительная Authenticode-подпись EXE/MSI",
  "scripts/signing.cjs",
  "artifacts-final.json: NotSigned; signer/timestamp отсутствуют",
);
unverified(
  "Чистая Windows 10 x64",
  "electron-builder.cjs",
  "Нет проверенной VM/сессии Windows10; vm-tools.json",
);
unverified(
  "Чистая Windows 11 x64 без devtools",
  "electron-builder.cjs",
  "Использована текущая Windows11 с devtools, не чистая VM",
);
partial(
  "GitHub Actions: green build/release pipeline",
  ".github/workflows/build-windows.yml",
  "ci-current.json; ci-failure-summary.log",
  "Реальный run38795542179: failure/23 tests; build/upload skipped",
);
absent(
  "UI/MSI/ICE/install/signing jobs в CI",
  ".github/workflows/build-windows.yml",
  "Workflow содержит type/lint/unit/audit/NSIS/Portable",
);
partial(
  "Артефакты и диагностика CI",
  ".github/workflows/build-windows.yml",
  "ci-current.json",
  "Upload EXE/blockmap предусмотрен, фактически skipped; нет always() logs/latest.yml",
);
checked(
  "Проверка advisories зависимостей",
  "package-lock.json",
  "npm-audit.json",
  "На момент проверки0 известных advisories; не доказательство отсутствия уязвимостей",
);

const statuses = {
  checked: "✅ Реализовано и проверено",
  partial: "◐ Реализовано частично",
  absent: "❌ Отсутствует или не работает",
  unverified: "⚪ Реализовано, но не удалось протестировать",
};
// Resolve module names from the actual checkout; retain source references in the catalog.
const sourceCorrections = {
  "src/main/main.ts": "src/main.ts",
  "src/renderer/Barcode.tsx": "src/core/documents/barcode.ts",
  "src/core/table/tools.ts":
    "src/core/modules/table.ts; src/core/table/clean.ts",
  "src/core/integrations/vault.ts": "src/core/integrations/store.ts",
  "src/core/integrations/model.ts": "src/core/integrations/providers.ts",
};
for (const f of features) {
  for (const [from, to] of Object.entries(sourceCorrections))
    f.source = f.source.replaceAll(from, to);
}
const counts = Object.fromEntries(
  Object.keys(statuses).map((s) => [
    s,
    features.filter((f) => f.status === s).length,
  ]),
);
const missing = features.flatMap((f) =>
  f.source
    .split("; ")
    .filter((p) => !fs.existsSync(p))
    .map((p) => ({ id: f.id, path: p })),
);
if (missing.length) {
  console.error(JSON.stringify({ missingSourceReferences: missing }, null, 2));
  process.exitCode = 1;
}
const cell = (s) => String(s).replaceAll("|", "\\|").replaceAll("\n", " ");
let lastGroup = "";
const matrix = [
  "| Функция | Реализована | Протестирована | Результат | Доказательства |",
  "|---|---|---|---|---|",
];
for (const f of features) {
  if (f.group !== lastGroup) {
    matrix.push(`| **${f.group}** | | | | |`);
    lastGroup = f.group;
  }
  const tested = f.evidence.startsWith("Анализ")
    ? "Нет, анализ кода"
    : ["checked", "partial"].includes(f.status)
      ? "Да, в указанном объёме"
      : f.name.startsWith("Действительная Authenticode")
        ? "Да, проверены файлы"
        : "Нет";
  matrix.push(
    `| ${f.id}: ${cell(f.name)} | ${f.status === "absent" ? "Нет" : f.status === "partial" ? "Частично" : "Да"} | ${tested} | ${statuses[f.status]}. ${cell(f.result)} | ${cell(f.source)}; ${cell(f.evidence)} |`,
  );
}
const pending = [
  ["Чистая Windows10 x64", "Нет Windows10 тестового окружения"],
  [
    "Чистая Windows11 x64 без devtools",
    "Текущая ОС не чистая; найденные инструменты VM не доступны через PATH",
  ],
  [
    "NSIS установка с desktop checkbox ON",
    "Есть пользовательская установка; не удалялась",
  ],
  ["NSIS установка с desktop checkbox OFF", "То же ограничение"],
  [
    "NSIS обновление и сохранность данных",
    "Не переустанавливалась пользовательская версия",
  ],
  ["NSIS удаление и ярлыки/данные", "Пользовательская установка сохранена"],
  ["NSIS русский мастер установки", "Текущий аудит не выполнял установку"],
  [
    "NSIS украинский мастер установки",
    "Нет отдельного переключения/установочной сессии",
  ],
  ["NSIS английский мастер установки", "Нет отдельной установочной сессии"],
  [
    "MSI установка/ярлыки",
    "Пакет diagnostic -sval; пользовательская NSIS-установка сохранена",
  ],
  ["MSI обновление/данные", "Не выполнялось"],
  ["MSI удаление", "Не устанавливался"],
  [
    "Полная ICE validation",
    "LGHT1105/SMOK1105: system policy, проверки не исполнились",
  ],
  [
    "Подписанный EXE/MSI: chain/publisher/timestamp",
    "Реальной подписи нет; unsigned статус фактически проверен",
  ],
  [
    "SmartScreen/SAC после скачивания на чистой ОС",
    "MOTW/reputation сценарий не воспроизводился",
  ],
  [
    "Google live OAuth/read/write/refresh/revoke",
    "Нет разрешённого тестового аккаунта/ресурса",
  ],
  [
    "OneDrive live OAuth/read/write/refresh/revoke",
    "Нет разрешённого тестового tenant/account/resource",
  ],
  ["Telegram live delivery", "Нет разрешённого тестового чата/token"],
  ["AI live billing/model/API quotas", "Нет разрешения на платные вызовы"],
  [
    "Производственный CRM/POS endpoint",
    "Именованный провайдер не поставляется; производственных ресурсов не трогали",
  ],
  [
    "Перезагрузка Windows → вход → фоновое выполнение",
    "Реальная перезагрузка/вход не проводились",
  ],
  [
    "Сон/пробуждение/пропущенные задания",
    "Реальный power transition не выполнялся",
  ],
  [
    "Удаление с активной фоновой задачей",
    "Не удалялась пользовательская установка",
  ],
  [
    "Физический принтер/сканер",
    "PDF/barcode проверены локально; оборудование не использовалось",
  ],
];
const readiness = [
  "**53/100 — условная инженерная оценка готовности к массовому коммерческому распространению.** Баллы определены по следующей явной шкале; это не процент успешно протестированных строк кода.",
  "",
  "| Критерий | Вес | Баллы | Основание |",
  "|---|---:|---:|---|",
  "| Основные пользовательские операции | 25 | 22 | Большой положительный unit/UI-набор, обычный учёт работает; типы/даты Excel и прослеживаемость ограничены |",
  "| Сохранность, безопасность и восстановление | 25 | 12 | Атомарность/идемпотентность и роли подтверждены; restore, regex, lifecycle, integrity требуют исправлений |",
  "| Доставка и совместимость | 20 | 6 | EXE/Portable собраны и запускаются локально; нет подписи, чистых ОС и новой установочной приёмки, ICE заблокирована |",
  "| Интеграции и фон | 15 | 8 | Реальные технические реализации и локальные протокольные тесты; есть обрезка данных, нет live-приёмки и service-сценариев |",
  "| Воспроизводимость и release CI | 15 | 5 | Рабочая YAML-цепочка существует; текущий реальный run красный, release acceptance отсутствует |",
  "| **Итого** | **100** | **53** | Рекомендация массового выпуска заблокирована независимо от суммы |",
].join("\n");
const summary = [
  `По каталогу обнаружено **${features.length} функциональных сценариев**: ✅ **${counts.checked}** проверены в описанном объёме, ◐ **${counts.partial}** частичные, ❌ **${counts.absent}** отсутствуют/не работают в указанном сценарии, ⚪ **${counts.unverified}** реализованы, но необходимая приёмка не выполнена. Эти числа не равны 168 IPC-командам или 546 JSX-местам и не складываются с ними.`,
  "",
  "**Тесты:** 837 unit passed, 9 unit failed; 81 packaged UI passed; 1 обход18экранов passed; 3 отдельных запуска EXE passed; 1 installed-background lifecycle passed. Итого **923 успешных локальных автоматических сценария и 9 неуспешных** без повторного счёта одного и того же unit. Typecheck/lint/build/load/benchmark считаются командами проверок, а не дополнительными unit-тестами. Отдельно: реальный CI —23failed, не прибавляются к локальным9. Стандартная MSI-команда завершилась ошибкой; ICE и установочная приёмка не считаются пройденными.",
  "",
  "**Подтверждённых P0/critical:0.** Восемь семейств недостатков воспроизведены девятью новыми regression cases. Два из этих семейств восстановления имеют общий security root cause; итоговый security-отчёт содержит2уязвимости medium (restore и ReDoS). Отдельно установлен дефект воспроизводимости CI с двумя причинами. Отсутствие найденных critical не доказывает отсутствие critical в непроверенной области.",
  "",
  `**${pending.length} именованных приёмочных проверок не выполнены/заблокированы** (включая ICE, которая была запущена инструментом, но не исполнила проверки). Это отдельный реестр причин, не количество отсутствующих функций:`,
  "",
  "| Проверка | Причина |",
  "|---|---|",
  ...pending.map(([name, why], i) => `| ${i + 1}. ${name} | ${why} |`),
  "",
  "Сводка машинно сохранена в `summary.json`, полный каталог — в `features.json`. Конкретные неизменённые файлы/хеши — `protected-final.json`; пакет/артефакты — `package.json` и `artifacts-final.json` в каталоге доказательств. Все исходные незакоммиченные изменения сохранены; коммитов, push, deploy и изменения реальных бизнес-данных аудит не выполнял.",
].join("\n");
fs.writeFileSync(
  path.join(out, "features.json"),
  JSON.stringify(features, null, 2) + "\n",
);
fs.writeFileSync(
  path.join(out, "summary.json"),
  JSON.stringify(
    {
      features: features.length,
      ...counts,
      criticalConfirmed: 0,
      defectFamilies: 8,
      localTestsPassed: 923,
      localTestsFailed: 9,
      ciTestsFailed: 23,
      checksNotCompleted: pending.length,
      readiness: 53,
      pending,
    },
    null,
    2,
  ) + "\n",
);
let report = fs.readFileSync("AUDIT_REPORT.md", "utf8");
for (const [marker, content] of [
  ["FUNCTION_MATRIX", matrix.join("\n")],
  ["READINESS", readiness],
  ["FINAL_SUMMARY", summary],
]) {
  const begin = `<!-- ${marker} -->`;
  const end = `<!-- /${marker} -->`;
  const start = report.indexOf(begin);
  if (start === -1) throw new Error("Missing report marker " + marker);
  const closing = report.indexOf(end, start);
  const until = closing === -1 ? start + begin.length : closing + end.length;
  report =
    report.slice(0, start) +
    begin +
    "\n\n" +
    content +
    "\n\n" +
    end +
    report.slice(until);
}
report = report.replace("15–16 октября 2026", "15 октября 2026");
fs.writeFileSync("AUDIT_REPORT.md", report);
console.log(
  JSON.stringify({
    features: features.length,
    counts,
    pending: pending.length,
    readiness: 53,
  }),
);
