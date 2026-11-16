// Генератор 01-ISSUES-MATRIX.md: данные о замечаниях лежат здесь, таблица и счётчики строятся из них.
// Запуск: node audit-remediation-results/evidence/make-matrix.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, "..", "01-ISSUES-MATRIX.md");

const STATUS = {
  NOW: "Исправлено сегодня",
  PRIOR: "Исправлено ранее, перепроверено сегодня",
  CODE: "Исправлено ранее; сегодня проверено только чтением кода",
  PART: "Исправлено частично",
  VERIFIEDPART: "Проверено частично (механика на проверочной идентичности), остальное — внешние ресурсы",
  DECISION: "Не исправлено: нужно решение владельца",
  EXTERNAL: "Не исправлено: нужны внешние ресурсы",
  DESIGN: "По замыслу / ограничение, задокументировано",
  FEATURE: "Функция не реализована (не дефект существующего)",
  NOREPRO: "Не воспроизведено",
};

// id | источник | серьёзность | подтверждение | статус | файлы | проверка | результат
const rows = [];
const add = (id, source, sev, confirm, status, files, verify, result) =>
  rows.push({ id, source, sev, confirm, status, files, verify, result });

// ---------------------------------------------------------------- A. Аудит готовности (20261016-readiness)
const R = "readiness";
add("AUD-01", R, "P1", "Воспроизведён в аудите (R04/R05/R11). Сегодня: пробы зелёные", "PRIOR", "src/core/table/transfer.ts, file-transaction.ts, modules/transfer.ts", "independent-probes.mjs повторно на текущей сборке; test/remediation.test.ts", "11/11 проб PASS (было 7/11); тесты зелёные");
add("AUD-02", R, "P1", "Воспроизведён (R02). Сегодня: R01/R02 зелёные", "PRIOR", "src/core/table/xml.ts", "independent-probes R01/R02; test/xml-lists.test.ts, remediation.test.ts", "PASS");
add("AUD-03", R, "P1", "npm run lint падал на файлах evidence; сегодня lint exit 0", "PRIOR", "eslint.config.mjs", "npm run lint (после добавления моей папки evidence в исключения)", "0 ошибок");
add("AUD-04", R, "P2", "bench-transfer падал на keyed 1M; код исправлен (ветка MAX_KEYED_ROWS)", "CODE", "scripts/bench-transfer.ts", "чтение кода; полный прогон 1M не повторялся (минуты и ~2 ГБ ОЗУ)", "Частично проверено: логика предела видна в коде, замер не повторён");
add("AUD-05", R, "P2", "Документы противоречили коду; сегодня найдены устаревшие утверждения в EXCEL_MODULE.md и USER_GUIDE_RU.md", "NOW", "docs/EXCEL_MODULE.md, docs/USER_GUIDE_RU.md, docs/TRADING.md", "grep устаревших утверждений («XLS не читаются», «ODS только чтение»); чтение", "Исправлено; исторические документы (0.2.0) помечены как исторические");
add("F074", R, "P1", "XML терял поля родителя", "PRIOR", "см. AUD-02", "см. AUD-02", "PASS");
add("F075", R, "P1", "Поздний сбой разбиения оставлял часть файлов", "PRIOR", "см. AUD-01", "см. AUD-01", "PASS");
add("F076", R, "P1", "Нельзя восстановить оригиналы по журналу после сбоя разбиения", "PRIOR", "см. AUD-01", "см. AUD-01 (R11)", "PASS");
add("F077", R, "P2", "Запись ODS отсутствовала", "PRIOR", "src/core/table/formats.ts (writeFormats, ODS), modules/table.ts (excelExportBook)", "test/excel-dates-roundtrip.test.ts (ODS: дата записана датой)", "PASS");
add("F078", R, "P3", "Правка прямоугольного диапазона отсутствовала", "PRIOR", "src/core/modules/table.ts (excelEditRange)", "использована в test/excel-dates-roundtrip.test.ts", "PASS");
add("F079", R, "P3", "Переименование/дублирование/порядок листов отсутствовали", "PRIOR", "src/core/modules/table.ts (excelSheet)", "test/excel-dates-roundtrip.test.ts (копия листа сохраняет даты)", "PASS");
add("F080", R, "P3", "Пользовательские стили, пересчёт формул, условное форматирование книги отсутствуют", "FEATURE", "—", "—", "Не реализовано: редактор работает со значениями; торговый модуль умеет сохранять копию исходной XLSX с формулами");
add("F095", R, "P1", "Google/OneDrive: нет живой приёмки", "EXTERNAL", "—", "нужны тестовые аккаунты", "Не проверено");
add("F096", R, "P1", "Telegram: нет живой доставки", "EXTERNAL", "—", "нужен тестовый чат и токен", "Не проверено");
add("F097", R, "P1", "Внешняя AI-модель: нет живых ответов", "EXTERNAL", "—", "нужен платный доступ и разрешение", "Не проверено");
add("F119", R, "P3", "Нет глобальных горячих клавиш плана", "PART", "src/renderer/App.tsx (shortcut)", "E2E «Ctrl+F and Ctrl+R work on the Russian and Ukrainian keyboard layouts»", "Ctrl+F и Ctrl+R работают на RU/UK/EN; других глобальных сочетаний нет");
add("F120", R, "P1", "Мастер NSIS: путь, флажок ярлыка, ярлык «Пуск» не проверены", "VERIFIEDPART", "build/installer.nsh", "evidence/install-test.ps1: тихая установка с `/D=`, ярлыки «Пуск» и рабочего стола, параметр `--no-desktop-shortcut` (03, раздел 7.1)", "NSIS 49/49 на проверочной идентичности; интерактивные окна мастера, три языка и чистая Windows не проверялись");
add("F121", R, "P1", "Установка и удаление MSI на чистой системе", "VERIFIEDPART", "scripts/msi-project.cjs", "evidence/install-test-msi.ps1: `msiexec /i … MSIINSTALLPERUSER=1`, удаление по коду продукта (03, раздел 7.2)", "MSI для текущего пользователя 25/25 на проверочной идентичности; установка для всех пользователей (права администратора), окна WixUI и чистая Windows не проверялись");
add("F122", R, "P1", "Обновление старой версии без потери данных", "VERIFIEDPART", "build/installer.nsh, MSI", "install-test*.ps1: обновление поверх 0.4.2 → 0.4.3 с файлом-меткой в папке данных", "NSIS и MSI: одна запись реестра, версия изменилась, данные и ярлыки сохранены, программа запускается; обновление со старых боевых версий (0.1–0.3) не проверялось");
add("F123", R, "P1", "Удаление с сохранением данных и очисткой ярлыков", "VERIFIEDPART", "build/installer.nsh, MSI", "install-test*.ps1: тихое удаление, проверка папки, записи реестра, ярлыков и файла-метки данных", "Папка, запись реестра и оба ярлыка удалены, данные сохранены (NSIS и MSI); интерактивный вопрос об удалении данных не проверялся");
add("F124", R, "P1", "Запуск после перезагрузки Windows и Планировщик установленной версии", "EXTERNAL", "src/core/background.ts", "нужны перезагрузка и установленная версия", "Не проверено");
add("F125", R, "P1", "Windows 10 и другая чистая Windows 11", "EXTERNAL", "—", "нужны ВМ", "Не проверено");
add("F126", R, "P1", "Подписанный выпуск, метка времени, доверие Windows", "EXTERNAL", "scripts/signing.cjs", "нужен сертификат кода", "Артефакты NotSigned");
add("F127", R, "P2", "Принтер, сканер, экранный диктор", "EXTERNAL", "—", "нужно оборудование", "Не проверено");
add("F128", R, "P2", "Потеря питания, отказ диска, длительный прогон", "EXTERNAL", "—", "нужен стенд", "Не проверено (сбой процесса и записи — проверен тестами)");
add("F129", R, "P1", "Зелёный удалённый CI для текущего дерева", "EXTERNAL", ".github/workflows/build-windows.yml", "нужен push (запрещён без разрешения)", "Не проверено");
add("F130", R, "P2", "Завершённый специализированный Security scan", "EXTERNAL", "—", "инструмент недоступен в этой среде", "Не выполнялся; npm audit и проверки границ — отдельно");
add("F131", R, "P1", "Стандартная команда build:win блокировалась lint", "PRIOR", "eslint.config.mjs, package.json", "typecheck + lint + npm test + build + electron-builder выполнены по отдельности (без npm run licenses)", "Все шаги успешны (см. 03-TEST-RESULTS.md)");
add("F132", R, "P2", "Стандартный benchmark падал на 1M", "CODE", "см. AUD-04", "см. AUD-04", "Частично проверено");
add("F133", R, "P2", "Документация противоречила 0.3.0", "NOW", "см. AUD-05", "см. AUD-05", "Исправлено");
add("I9", R, "P2", "Воспроизводимая сборка через CI", "EXTERNAL", ".github/workflows/build-windows.yml", "локальные сборки воспроизводимы; удалённый запуск невозможен без push", "Не проверено");
add("T4", R, "P2", "Запись ODS", "PRIOR", "см. F077", "см. F077", "PASS");
add("T9", R, "P3", "Редактирование диапазона", "PRIOR", "см. F078", "см. F078", "PASS");
add("T10", R, "P3", "Операции с листами", "PRIOR", "см. F079", "см. F079", "PASS");
add("T11", R, "P3", "Форматирование, формулы, валидация, условное форматирование", "FEATURE", "—", "—", "Не реализовано (см. F080)");
add("X1", R, "P3", "Перенос между всеми форматами и БД ограничен тремя схемами импорта", "DESIGN", "src/core/excel.ts", "—", "Мастер каталога, остатков и продаж; произвольная схема не заявлена");
add("G5", R, "P2", "Недостача/излишек и частичная приёмка перемещения", "DECISION", "src/core/ledger.ts (receiveTransfer)", "закупки принимаются частями; перемещение — целиком", "Нужно решение: куда относить расхождение (списание у получателя или возврат отправителю)");
add("G7", R, "P3", "Место хранения — текст, не адресные ячейки", "FEATURE", "—", "—", "Не реализовано (модель bin и миграция)");
add("U1", R, "P3", "Горячие клавиши и drag&drop плана", "PART", "src/renderer/App.tsx", "см. F119", "Частично");
add("Q2", R, "P3", "README, матрица, руководства противоречивы", "NOW", "см. AUD-05", "см. AUD-05", "Исправлено");
add("SG1", R, "P1", "Конфигурация подписи есть, сертификата нет", "EXTERNAL", "scripts/signing.cjs", "—", "Подпись невозможна без сертификата");

// ---------------------------------------------------------------- B. Аудит 18.10 (20261018-claude-audit)
const C = "claude-audit";
const f = (id, sev, what, files, verify) => add(id, C, sev, what + " (исправлено 18.10)", "PRIOR", files, verify, "PASS (unit 1278/1278, E2E 106/106 на сегодняшней сборке)");
f("F1", "P1", "Перемещение «в пути» исчезало из списка получения после 200 документов", "src/core/service.ts (recentDocuments)", "test/snapshot-lists.test.ts, test/transfers-ledger.test.ts (520 открытых), E2E");
f("F2", "P2", "Поиск не действовал на остатки; хвост свыше 1000 строк терялся молча", "src/core/ledger.ts, src/shared/limits.ts", "test/snapshot-lists.test.ts, E2E");
f("F3", "P1", "Торговый модуль: исходная книга не сохранялась после исключения строк", "src/core/trading/workbook.ts", "test/trading-exclude-export.test.ts");
f("F4", "P2", "Выражения отвергали более трёх вложенных скобок", "src/core/table/expr.ts", "test/table-expr.test.ts");
f("F5", "P1", "«Неликвид» 48 с на 30 000 продаж", "src/core/analysis.ts", "numeric-oracle, scale-probe");
f("F6", "P2", "Закупки группировались по UTC", "src/core/reportbuilder.ts, analysis.ts", "test/report-local-time.test.ts");
f("F7", "P2", "MOD(-7;3) давал −1", "src/core/table/decimal.ts, expr.ts", "test/table-expr.test.ts");
f("F8", "P2", "Проверка формул Excel: диапазоны, константы, русские функции", "src/shared/excel-compatibility.ts", "test/formula-checker.test.ts");
f("F9", "P2", "Один плохой шаблон торговых правил скрывал все", "src/core/modules/trading.ts", "test/trading-templates.test.ts");
f("F10", "P3", "XML: непостоянные имена столбцов", "src/core/table/xml.ts", "test/xml-lists.test.ts");
f("F11", "P2", "Списки названий в двоичном порядке", "src/core/text-order.ts, database.ts", "test/text-order*.test.ts");
f("F12", "P2", "«е» и «ё» различались в поиске; пять построителей LIKE", "src/shared/search-fold.ts", "test/search-*.test.ts");
f("F13", "P2", "Ctrl+F/Ctrl+R не работали на русской раскладке", "src/renderer/App.tsx", "E2E (доверенные события CDP)");
f("F14", "P1/P2", "CSV с «;» писал дроби с точкой", "src/core/table/csv.ts, formats.ts, excel.ts, contracts.ts", "test/csv-decimal.test.ts, csv-roundtrip.test.ts");
f("F15", "P2", ".tsv получал разделитель «;»", "src/core/table/formats.ts", "test/csv-decimal.test.ts");
f("F16", "P3", "При испорченной базе — «file is not a database»", "src/core/errors.ts, main.ts", "test/errors.test.ts");
add("O1", C, "P3", "Главный экран «за всё время» на 100 000 продаж — 2,1 с, пересчёт при каждом снимке (поиск по товарам)", "PART", "src/core/analytics.ts", "test/metrics-cache.test.ts (5)", "Повторные снимки без записи мгновенны; первый расчёт после записи не ускорен");
add("O2", C, "P2", "Даты Excel превращались в ISO-текст при открытии и сохранении, даже без правок (воспроизведено excel-dates-probe.mts)", "NOW", "src/core/table/cell-values.ts, xlsx-stream.ts, legacy.ts, formats.ts, excel.ts, modules/table.ts, modules/formulas.ts, trading/workbook.ts", "test/excel-dates-roundtrip.test.ts (12)", "PASS: XLSX/XLS/XLSB/1904 -> XLSX/ODS остаются датами с исходным форматом");
add("O3", C, "P2", "FORMATDATE: «dd.mm.yyyy» давал «dd.00.yyyy»", "NOW", "src/core/table/dates.ts", "test/format-date.test.ts (6)", "PASS");
add("O4", C, "P3", "«Мало товара» считает пары «точка × товар» и для товаров, которых в точке не было", "DECISION", "src/core/analytics.ts, assistant/index.ts", "—", "Не менялось: нужна продуктовая формулировка («закончился» или «ниже минимума»)");
add("O5", C, "P3", "Отчёт «Перемещения» без получателя; входящие перемещения не видны при выборе точки", "NOW", "src/core/analytics.ts", "test/transfers-ledger.test.ts", "PASS");
add("O6", C, "P4", "План перемещений нельзя выгрузить после применения", "DESIGN", "src/core/modules/trading.ts", "—", "Применённый план израсходован (защита от повторного списания)");
add("O7", C, "P4", "Сообщения ядра и заголовки выгрузок только на русском", "DESIGN", "docs/KNOWN_LIMITATIONS.md", "—", "Известное ограничение");
add("O8", C, "P4", "Проверка формул не принимает LET/LAMBDA/INDIRECT/OFFSET", "DESIGN", "src/shared/excel-compatibility.ts", "—", "Консервативно: «не проверено» вместо ложного «совместимо»");
add("O9", C, "P4", "Оборачиваемость: стоимость перемещения «в пути» не входит в запас на конец периода", "DECISION", "src/core/analysis.ts", "—", "Малый эффект; нужна дата получения в движениях");
add("O10", C, "P4", "Неиспользуемые функции (toJsonText, readXlsxSheets и др.)", "DESIGN", "—", "—", "Не удалялись: запрет на удаление функций без согласования");
add("O11", C, "P4", "Хэш рабочей базы изменился 17.10 (не моими процессами)", "DESIGN", "—", "SHA-256 рабочей базы сегодня", "Не изменился: 561badf6…1f519");
add("O12", C, "P4", "Обход кнопок не нажимает 76 кнопок", "DESIGN", "audit-evidence/20261018-claude-audit/button-crawl3.mjs", "повторный обход на сегодняшней сборке (см. 03-TEST-RESULTS.md)", "754 нажатия в 18 разделах, технических текстов 0, ошибок консоли 0 (как 18.10); 76 кнопок по-прежнему не нажимаются из-за особенности обхода");
add("O13", C, "P3", "Один раз обход завис в разделе «Продажи» >14 мин", "NOREPRO", "—", "полный обход 19.10 (раздел «Продажи» прошёл за ~2,5 мин)", "Не воспроизведено: зависания не было");
add("O14", C, "P4", "Десятичная запятая не меняет значения таблиц, хранящиеся текстом (в том числе столбцы конструктора с типом «число»)", "PART", "src/core/table/csv.ts, formats.ts, transfer.ts", "test/csv-decimal.test.ts, test/number-loose.test.ts", "Столбцы типа «число» теперь следуют настройке (D-7); артикулы, названия и числа, записанные в ячейке текстом, по замыслу не меняются");
add("O15", C, "P3", "Окно ошибки запуска при испорченной базе проверено только по тексту", "EXTERNAL", "src/main.ts", "—", "Родное диалоговое окно блокирует автоматизацию");
add("O16", C, "P1", "Установщики не проверялись на чистой Windows 10/11, нет подписи", "EXTERNAL", "—", "03-TEST-RESULTS.md, раздел 7: механика NSIS и MSI на проверочной идентичности", "Механика установки, обновления поверх и удаления проверена (NSIS 49/49, MSI 25/25); чистые Windows 10/11 и подпись остаются внешними");
add("O17", C, "P1", "Живые Google/OneDrive/Telegram и удалённый CI не проверялись", "EXTERNAL", "—", "—", "Не проверено");
add("O18", C, "P4", "TODO(human): пороги нечёткого сопоставления classifyFuzzy 0,93/0,78", "DECISION", "src/core/table/matching.ts", "—", "Ждёт решения владельца");
add("O19", C, "P3", "База данных не шифруется", "DESIGN", "—", "—", "Известное ограничение (PIN защищает окно)");
add("O20", C, "P1", "Ничего из работы 0.4.x не закоммичено", "DECISION", "—", "git status", "Коммитов нет, как и запрошено");

// ---------------------------------------------------------------- C. Прежние аудиты Claude (AUDIT_REPORT.md)
const A = "AUDIT_REPORT";
add("AUDIT-RESTORE-01", A, "P1", "Журнал отката переноса из восстановленной базы давал полномочия на файлы", "PRIOR", "src/core/modules/transfer.ts, local-registry.ts, service.ts", "test/audit-independent.test.ts, test/remediation.test.ts", "PASS");
add("AUDIT-RESTORE-02", A, "P1", "Восстановленные сценарии и папки запускались без перепривязки", "PRIOR", "src/core/service.ts, workflow/engine.ts", "test/workflow-restore.test.ts, remediation.test.ts", "PASS");
add("AUDIT-REGEX-01", A, "P1", "Один регулярный шаблон блокирует общий поток", "PART", "src/core/table/safe-regex.ts", "test/safe-regex.test.ts (23)", "Экспоненциальные шаблоны отвергаются, полиномиальные ограничены таймером 250 мс; линейного движка нет");
add("AUDIT-DATA-01", A, "P1", "Потеря столбцов в REST/Google-таблицах", "PRIOR", "src/core/connections/providers.ts", "test/connections.test.ts", "PASS");
add("AUDIT-RACE-01", A, "P1", "Отложенный сценарий обращался к другой БД", "PRIOR", "src/core/workflow/engine.ts", "test/audit-independent.test.ts", "PASS");
add("AUDIT-DB-01", A, "P1", "«Целостность OK» при неверных остатках партий", "PRIOR", "src/core/database.ts", "test/lots-integrity.test.ts", "PASS");
add("AUDIT-XLSX-01", A, "P2", "Типы ячеек при чтении/записи XLSX", "PRIOR", "src/core/table/cell-values.ts, formats.ts", "test/xlsx-types.test.ts, excel-dates-roundtrip.test.ts", "PASS (числа и логические значения — по происхождению, даты — с сегодняшнего дня)");
add("AUDIT-XLSX-02", A, "P2", "Даты до марта 1900", "PRIOR", "src/core/table/xlsx-stream.ts", "test/excel-dates.test.ts", "PASS");
add("CI-FIXTURE", A, "P1", "В CI не было фикстуры базы 0.1.0, пути RUNNER~1", "PART", ".gitignore, test/fixtures, test/connections.test.ts", "git ls-files test/fixtures (фикстура отслеживается), .gitignore:8; локальный полный прогон", "Локально исправлено; удалённый CI на текущем коде не запускался");
add("N1", A, "P2", "Нельзя выключить автозапуск, если задачу удалили вручную", "PRIOR", "src/core/background.ts", "test/background-disable.test.ts", "PASS");
add("N2", A, "P3", "Чтение XLSX в 4–6 раз медленнее; обрыв скорости на уникальных строках (165 с на 270 тыс. строк)", "PRIOR", "src/core/table/xlsx-stream.ts", "xlsx-unique-bench.mts: 270 000 уникальных строк", "8,5 с (было 165 с); test/xlsx-shared-strings.test.ts");
add("N3", A, "P3", "Документация отстаёт от кода", "NOW", "README.md, docs/*", "см. AUD-05", "Исправлено");
add("N4", A, "P3", "В release/ несколько поколений сборок", "DESIGN", "release/README.txt", "—", "Описано; вне Git; чужие сборки не удалялись");
add("N5", A, "P3", ".vscode/sessions.json выполнял команды", "PRIOR", ".gitignore", "git ls-files .vscode (пусто); .gitignore:14", "Файл не отслеживается Git");
add("N6", A, "P3", "Ошибки чтения в интерфейсе гасятся", "CODE", "src/renderer/Automation.tsx, useQuery.ts", "чтение кода: остальные catch стоят после act(), который показывает ошибку общим баннером", "Исправлено для «Автоматизации»; остальное показывает act()");
add("N7", A, "P4", "whoami/schtasks по имени", "PRIOR", "src/core/background.ts", "test/background*.test.ts", "PASS");
add("N8", A, "P4", "Быстрый опрос включался переменными окружения", "PRIOR", "src/core/workflow/timing.ts, worker.ts", "UI-набор в режиме проверки", "PASS");
add("N9", A, "P4", "PIN защищает окно, а не данные", "DESIGN", "src/core/auth/users.ts", "—", "Ограничение документировано");
add("N10", A, "P4", "Вход Microsoft через localhost/::1", "PART", "src/core/connections/oauth.ts", "test/connections.test.ts", "Слушается и IPv6-петля; живой tenant не проверялся");
add("N11", A, "P4", "Менеджер запускал обмен без права integrations", "PRIOR", "src/core/modules/workflow.ts", "test/permissions.test.ts", "PASS");
add("AUD-S01", A, "P2", "Откат переноса по подменённым путям при совпадающем ID", "PRIOR", "src/core/service.ts, local-registry.ts", "test/remediation.test.ts", "PASS");
add("AUD-S02", A, "P2", "Импорт сценария в обход права integrations", "PRIOR", "src/core/modules/workflow.ts, main.ts", "test/permissions.test.ts, audit-permissions.spec.ts", "PASS");
add("AUD-S03", A, "P3", "XLSB с гигантским объединением", "PRIOR", "src/core/table/legacy.ts", "test/audit-session.test.ts", "PASS");
add("SPLIT-COLL", A, "P1", "Разбиение: коллизии имён групп и производный путь = источник; существующие файлы без копии", "PRIOR", "src/core/table/transfer.ts", "test/table-transfer.test.ts, remediation.test.ts", "PASS");
add("USERS-FAILOPEN", A, "P3", "Нечитаемый users.json отключал защиту", "PRIOR", "src/core/auth/users.ts", "test/users.test.ts", "PASS");
add("HEADERS-DUP", A, "P2", "Дубли заголовков после переименования", "PRIOR", "src/core/table/sheet.ts", "test/table-engine.test.ts", "PASS");
add("D01-U01", A, "P3", "Потеря типа при очистке; устаревший journalId", "PRIOR", "src/core/table/cell-values.ts, renderer", "test/audit-20261016.test.ts", "PASS");
add("F092", A, "P3", "Graph: обход страниц; загрузка по частям и delta", "PART", "src/core/connections/graph.ts, index.ts", "test/graph-sync.test.ts, connections.test.ts", "Страницы и delta реализованы; загрузка по частям нет; живой tenant не проверялся");
add("F025-F027", A, "P2", "Поиск по партии/серии и большие списки партий", "PRIOR", "src/core/lots.ts, renderer/Lots.tsx", "test/lots-search.test.ts", "PASS");
add("F070-F071", A, "P2", "Пересчёт формул Excel, сохранение формул и оформления в редакторе", "FEATURE", "—", "—", "Не реализовано; торговый модуль сохраняет копию исходной XLSX");
add("F096-F097", A, "P3", "Готовые именованные CRM/POS", "FEATURE", "—", "—", "Не реализовано: общий REST-провайдер");
add("F102", A, "P3", "Входящий REST/webhook-сервер", "FEATURE", "—", "—", "Не реализовано");
add("F104", A, "P3", "Входящие команды Telegram", "PRIOR", "src/core/integrations/telegram-commands.ts", "test/telegram-commands.test.ts", "PASS (локально; живой бот не проверялся)");
add("F110", A, "P4", "Ровно однократная внешняя доставка", "DESIGN", "src/core/workflow/engine.ts", "—", "Протоколы не гарантируют; ограничение документировано");
add("F122-F124", A, "P2", "Фон после выхода пользователя и до входа", "FEATURE", "src/core/background.ts", "—", "Не реализовано: нужна служба Windows");
add("F147", A, "P3", "MSI: флажок ярлыка и выбор языка", "PART", "scripts/msi-project.cjs", "—", "Мастер MSI есть; флажка ярлыка и выбора языка нет (особенность формата)");
add("F149", A, "P1", "Подпись Authenticode", "EXTERNAL", "scripts/signing.cjs", "—", "Нужен сертификат");
add("F152-F154", A, "P2", "Зелёный CI, шаги UI/пакета/диагностики", "EXTERNAL", ".github/workflows/build-windows.yml", "структура YAML", "Не запускалось (push запрещён)");
add("INSTALL-ANOMALY", A, "P2", "Несогласованная регистрация старой установки на этой машине (раздел 4.3)", "EXTERNAL", "—", "—", "Состояние машины; не трогалось");
add("SAC", A, "P3", "Smart App Control блокирует отдельные неподписанные сборки", "EXTERNAL", "—", "—", "Настройки Windows не менялись; решение — подпись");
add("A11Y-MANUAL", A, "P3", "Экранный диктор и ручная клавиатурная приёмка", "EXTERNAL", "—", "автоматическое сканирование 18 разделов выполнено 16.10", "Ручная проверка не выполнялась");
add("4.7a", A, "P3", "Кнопки периода без выбранного состояния", "PRIOR", "src/renderer/App.tsx", "чтение кода (aria-pressed); E2E", "PASS");
add("4.7b", A, "P3", "Нет проверки версии Windows", "CODE", "build/installer.nsh, scripts/msi-project.cjs", "чтение кода (AtLeastWin10; условие MSI)", "Реализовано; установка на Windows 8.1 не проверялась");
add("4.7d", A, "P3", "Service отдавал сырые тексты SQLite", "PRIOR", "src/core/service.ts (execute), errors.ts", "service-friendly-errors.mts", "«Артикул (SKU) уже существует», «Поставщик не найден»");
add("4.7e", A, "P4", "Вшитые русские значения по умолчанию в конструкторе операций", "CODE", "src/renderer/OpBuilder.tsx, locales/remediation.ts", "чтение кода", "Подставляются из переводов");

// ---------------------------------------------------------------- D. Новые дефекты этого прохода (19.10.2026)
const D = "новое, 19.10";
add("D-1", D, "P1", "Условия «=», «≠», «из списка», «изменилось» считали «7», «007», «07», «7.0» одним значением: перемещение/перенос по артикулу захватывали чужие товары (rules-leading-zero.mts)", "NOW", "src/core/table/rules.ts", "test/trading-filters.test.ts, test/transfer-conditions.test.ts; мутационная проверка (3 теста падают без правки)", "PASS");
add("D-2", D, "P2", "Числа Excel с шумом двойной точности (0.1+0.2, 10.000000000000002) блокировали расчёт торговых таблиц (float-noise-probe.mts)", "NOW", "src/core/trading/planner.ts, rules.ts", "float-noise-probe.mts; test/trading-filters.test.ts", "PASS");
add("D-3", D, "P1", "Точку с грузом «в пути» можно было отключить: получение отказывало «Выберите активный магазин», товар оставался вне остатков (ledger-transfers-probe.mts)", "NOW", "src/core/ledger.ts", "test/transfers-ledger.test.ts, E2E «a store with goods on the way cannot be switched off»", "PASS");
add("D-4", D, "P2", "Список перемещений «в пути» в снимке резался на 500 (то же, что F1, на большем масштабе)", "NOW", "src/core/service.ts", "test/transfers-ledger.test.ts (520 открытых)", "PASS");
add("D-5", D, "P2", "Выгрузка торговых таблиц в CSV не следовала настройкам CSV и превращала числа в текст", "NOW", "src/core/excel.ts, trading/workbook.ts, modules/trading.ts", "test/trading-csv-export.test.ts (4)", "PASS");
add("D-6", D, "P1", "Перевод текста в число склеивал цифры: цена «100-120» → 100120, «12 шт 45,00» → 1245, «45,00 за 12 шт» → 45,0012; то же в операции «Текст → число» (по умолчанию) и в столбцах конструктора типа «число» (price-parse-probe.mts). Для нового товара защиты «подозрительное изменение цены» нет", "NOW", "src/core/pricelist.ts (parsePrice6), src/core/table/decimal.ts (Decimal.parseLoose), clean.ts, transfer.ts", "test/price-parse.test.ts (22), test/number-loose.test.ts (26)", "PASS: несколько чисел в ячейке — ошибка строки с пояснением; «125,50 грн», «$12.50», «(15)», «−5» принимаются");
add("D-7", D, "P3", "Столбцы конструктора переноса с типом «число» не следовали десятичному знаку настройки (выходило «125.50» в CSV с «;»)", "NOW", "src/core/table/formats.ts (WriteOptions.decimalColumns), src/core/table/transfer.ts", "test/number-loose.test.ts", "PASS: числовые столбцы получают запятую/точку по настройке, артикулы и текст не меняются, значение с запятой берётся в кавычки при разделителе «,»");
add("D-8", D, "P2", "Файл, открытый в Excel (EBUSY), и отсутствующий файл показывались как «файл повреждён»; при записи в занятый файл пользователь видел сырой английский текст с полными путями (locked-file-probe.mts). Данные при этом не терялись", "NOW", "src/core/errors.ts (humanizeFileError), src/core/table/read-errors.ts, src/core/modules/transfer.ts", "test/file-errors.test.ts (19); locked-file-probe.mts с настоящей блокировкой файла", "PASS: «Файл «book.csv» занят другой программой (например, открыт в Excel)…», «не найдены»; содержимое занятого файла после отказа не изменено, временных файлов нет");
add("D-10", D, "P3", "Статус резерва «исполнен» есть в схеме и интерфейсе, но нигде не выставляется: продать товар, зарезервированный для клиента, можно только после снятия резерва (резерв нельзя «исполнить» продажей)", "FEATURE", "src/core/ledger.ts (reserve, releaseReservation), migrations.ts", "поиск по коду: ни один запрос не ставит status='fulfilled'", "Не менялось: нужна продуктовая формулировка (продажа по резерву)");
add("D-9", D, "P4", "Загрузка таблицы из облака в файл `.csv`/`.tsv` (разовая и по профилю синхронизации) пишет файл с настройками записи по умолчанию, а не с разделителем и кодировкой из «Настроек»", "DESIGN", "src/core/connections/index.ts (download), src/main.ts", "чтение кода: `writeTableFile` вызывается без параметров записи", "Сознательно не менялось: настройки лежат в базе (рабочий поток), загрузка идёт в основном процессе, исправление требует нового внутреннего действия IPC после итоговой проверки; данные приходят строками (десятичный знак не нужен), файлы `.xlsx` не затронуты; обход: сохранять как `.xlsx`");

// ---------------------------------------------------------------- вывод
const counts = Object.fromEntries(Object.keys(STATUS).map((k) => [k, 0]));
for (const r of rows) counts[r.status]++;
const esc = (s) => String(s).replace(/\|/g, "\\|");
const lines = [];
lines.push("# 01. Единая матрица замечаний двух аудитов и новых находок");
lines.push("");
lines.push("Составлена 19.10.2026. Источники: `audit-evidence/20261016-readiness` (аудит готовности, 0.3.0, строки `AUD-*`, `F0xx`, требования), `audit-evidence/20261018-claude-audit` (проверка функций 0.4.2, `F1–F16`, `O1–O20`) и сопутствующие отчёты `AUDIT_READINESS_REPORT.md` и `AUDIT_REPORT.md` (все разделы: исходный аудит 15.10, повторный аудит и перепроверка 16.10). Каждое утверждение аудиторов проверялось по текущему коду, тестам и запуску, а не принималось на веру. Строки `D-n` — **новые находки этого прохода**; три пункта прежних наблюдений (`O2`, `O3`, `O5`) исправлены под своими номерами, `D-6` — наблюдение без правки.");
lines.push("");
lines.push("## Сводка");
lines.push("");
lines.push("| Статус | Строк |");
lines.push("|---|---:|");
for (const [k, v] of Object.entries(STATUS)) lines.push(`| ${v} | ${counts[k]} |`);
lines.push(`| **Всего строк** | **${rows.length}** |`);
lines.push("");
lines.push("Серьёзность: P1 — данные недоступны или потеряны, либо функция фактически не работает; P2 — неверный результат в частом сценарии; P3 — неудобство или редкий сценарий; P4 — наблюдение. Статус «Исправлено ранее, перепроверено сегодня» означает: исправление сделано раньше (мной или Codex), а сегодня я заново запустил указанные тесты и пробы на текущей сборке; ссылаться на прежний отчёт я не стал. Строки с внешними причинами **не засчитаны как исправленные**.");
lines.push("");
lines.push("## Таблица");
lines.push("");
lines.push("| ID | Источник | Серьёзность | Подтверждение проблемы | Статус исправления | Изменённые файлы | Способ проверки | Результат проверки |");
lines.push("|---|---|---|---|---|---|---|---|");
for (const r of rows)
  lines.push(`| ${esc(r.id)} | ${esc(r.source)} | ${esc(r.sev)} | ${esc(r.confirm)} | ${esc(STATUS[r.status])} | ${esc(r.files)} | ${esc(r.verify)} | ${esc(r.result)} |`);
lines.push("");
fs.writeFileSync(out, lines.join("\n"), "utf8");
console.log(JSON.stringify({ rows: rows.length, counts }, null, 1));
