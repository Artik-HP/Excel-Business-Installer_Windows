// Rebuild reports from retained machine results; never runs business operations.
import fs from "node:fs";
import path from "node:path";
const out = path.resolve(process.argv[2] || "audit-evidence/20261016-session");
const read = (name) => JSON.parse(fs.readFileSync(path.join(out, name), "utf8").replace(/^\uFEFF/, ""));
const norm = (value) => value.replaceAll("\\", "/");
const relative = (file) => norm(path.relative(process.cwd(), file));
const cell = (value) => String(value ?? "").replaceAll("|", "\\|").replaceAll("\n", " ");
const table = (headers, rows) => `| ${headers.join(" | ")} |\n|${headers.map(() => "---").join("|")}|\n` + rows.map((r) => `| ${r.map(cell).join(" | ")} |`).join("\n") + "\n";
const inventory = read("inventory.json");
const coverage = read("coverage/coverage-final.json");
const unit = read("unit-coverage.json");
const uiName = fs.existsSync(path.join(out, "ui-packaged.json")) ? "ui-packaged.json" : "ui-final.json";
const ui = read(uiName);
const release = fs.existsSync(path.join(out, "release-status.json")) ? read("release-status.json") : { status: "PENDING", installer: "PENDING", msi: "PENDING" };
const functions = [];
const byFile = new Map();
const stats = { functions: 0, executed: 0, statements: 0, statementsHit: 0, branches: 0, branchesHit: 0 };
for (const [file, report] of Object.entries(coverage)) {
  const module = relative(file);
  const rows = Object.entries(report.fnMap).map(([id, fn]) => ({
    module, id, name: fn.name, line: fn.decl.start.line, end: fn.loc.end.line,
    count: report.f[id], status: report.f[id] > 0 && unit.numFailedTests === 0 ? "PASS" : "NOT TESTED",
  }));
  byFile.set(module, rows);
  functions.push(...rows);
  stats.statements += Object.keys(report.s).length;
  stats.statementsHit += Object.values(report.s).filter((n) => n > 0).length;
  for (const values of Object.values(report.b)) { stats.branches += values.length; stats.branchesHit += values.filter((n) => n > 0).length; }
}
stats.functions = functions.length;
stats.executed = functions.filter((f) => f.count > 0).length;
const scenarios = [];
function visit(suite) {
  for (const spec of suite.specs ?? []) for (const test of spec.tests ?? []) scenarios.push({
    file: norm(spec.file ?? suite.file ?? ""), line: spec.line, title: spec.title,
    status: test.status === "expected" ? "PASS" : test.status === "skipped" ? "NOT TESTED" : "FAIL",
    duration: test.results.reduce((n, r) => n + r.duration, 0),
  });
  for (const child of suite.suites ?? []) visit(child);
}
visit(ui);
const pct = (hit, total) => total ? (100 * hit / total).toFixed(2) + "%" : "n/a";
const fixes = [
  ["AUD-S01", "HIGH", "Восстановленная БД повторно использовала локальный ID переноса для удаления/подмены файлов", "Реестр проверял ID, а пути и хеши повторно получал из восстановленной строки", "После успешного restore очищаются старые файловые полномочия; новые локальные переносы работают", "test/audit-session.test.ts; new-regressions-before.json → unit-coverage.json"],
  ["AUD-S02", "MEDIUM", "Менеджер импортировал cloudSync в обход права integrations", "Проверка workflowSave не охватывала содержимое workflowImport", "main передаёт доверенные права worker; импорт проверяется по разобранному содержимому до записи", "test/ui/audit-permissions.spec.ts; auth-before.log → auth-after.log + packaged UI"],
  ["AUD-S03", "MEDIUM", "Огромный merge в XLSB разворачивался в миллионы записей Map", "Границы merge независимы от !ref; цикл проходил до заявленного конца", "Проверка целых координат и лимитов, интервалы вместо разворачивания, проверка отмены", "test/audit-session.test.ts: XLSB oversized merge + merged header; unit-coverage.json"],
  ["AUD-D01", "MEDIUM", "Очистка/переименование теряли тип числа; преобразование «В текст» сохраняло число", "Тип привязывался к старому имени заголовка, не учитывал новую семантику и историю", "Типы сопровождают объекты строк и соответствие столбцов; preview чистый, undo/redo восстанавливают типы; toNumber/toText явные", "test/audit-session.test.ts: реальные XLSX после rename/move/sort, toText, toNumber; types-before.json → unit-coverage.json"],
  ["AUD-U01", "MEDIUM", "После смены документа экспорт сохранял прежний journalId", "Старый build оставался готовым во время debounce и IPC", "Предпросмотр/экспорт/формирование привязаны к sourceKey и языку, устаревший результат сразу недоступен", "test/ui/documents.spec.ts: остановленные таймеры, смена source; document-before.log → document-after-source.log"],
  ["AUD-A01", "LOW", "Renderer втягивал серверный вычислитель и node:vm ради списка функций", "DataTools импортировал functionNames из core/table/expr", "Метаданные вынесены в shared; полнота реестра проверяется TypeScript satisfies", "build-document-fix.log/build-win-final.log: предупреждение node:vm исчезло; UI data tools"],
  ["AUD-R01", "LOW", "Проверка релиза по умолчанию искала установщики 0.2.0", "Жёстко заданная версия расходилась с package.json 0.3.0", "Без -Version проверяется текущая версия manifest; явный параметр сохранён", "release-preflight.log; PowerShell parse validation"],
];
const prior = [
  ["AUDIT-RESTORE-01", "Проверен; усилен AUD-S01", "audit-independent: чужой ID; audit-session: повторное использование локального ID"],
  ["AUDIT-RESTORE-02 / RACE-01", "PASS", "workflow-restore, audit-independent: выключение восстановленных сценариев и отказ от старого контекста"],
  ["AUDIT-DATA-01", "PASS", "audit-independent, connections: объединение ключей неоднородных объектов"],
  ["AUDIT-DB-01", "PASS", "audit-independent, lots-integrity: сверка партий/суммарных остатков/движений"],
  ["AUDIT-REGEX-01", "PASS с ограничением", "safe-regex: отказ от неоднозначных повторов и timeout 250 мс; линейная сложность всех regex не заявляется"],
  ["AUDIT-XLSX-01", "PASS; усилен AUD-D01", "audit-independent, audit-20261016, xlsx-types, audit-session: типы/текст/ведущие нули"],
  ["AUDIT-XLSX-02", "PASS", "excel-dates, audit-independent: 1900/1904, ранние даты"],
  ["N1", "PASS", "background-disable: отсутствующее задание и сохранение выключенного состояния"],
  ["N2", "Измерен заново", "load.log; xlsx-million.log. Одновременно шли другие тесты/сборки, сравнение скорости ограничено"],
  ["N3", "Историческая документация сохранена", "Актуальные выводы находятся в FULL_AUDIT_REPORT/FINAL_QA_REPORT; номера старых отчётов не доказательство текущей готовности"],
  ["N4", "Новые артефакты изолированы", "Новый каталог, package-verification.json, SHA256SUMS; прежние выпуски не удалялись"],
  ["N5", "Отсутствует в рабочем коде", ".vscode/sessions.json исключён; автозапускающий шаблон не добавлялся"],
  ["N6 / F135", "Частично", "read-errors, useQuery и глобальный act показывают ошибки; отдельные прямые чтения ещё заменяют сбой пустым списком"],
  ["N7", "PASS локальных проверок", "background и UI background: фиксированные System32 исполняемые пути"],
  ["N8", "PASS тестового контура", "Ускорение таймеров ограничено dev/--verify; вход/выход Windows не имитировался"],
  ["N9", "Документированное ограничение", "PIN защищает действия в окне, SQLite не зашифрована"],
  ["N10", "Локальная проверка PASS; живой OAuth NOT TESTED", "connections: loopback/PKCE/state/ошибки; реальный Microsoft/Google аккаунт не использовался"],
  ["N11", "Усилен AUD-S02", "Прямой workflowSave и обход через workflowImport проверены раздельно"],
  ["CI: fixture/проверки MSI/UI", "Локальные проверки выполнены; удалённый CI NOT TESTED", "Работающий локальный набор не доказывает новый GitHub Actions run; push не выполнялся"],
];
let matrix = `# Матрица функций и функциональных точек входа\n\nДата: 16.10.2026 (Europe/Kiev). Источники: ${relative(path.join(out, "coverage/coverage-final.json"))}, unit-coverage.json и ${uiName}.\n\n`;
matrix += `Найдено V8/Istanbul: **${stats.functions} функций**, включая методы и анонимные callback; реально исполнялись в модульном наборе **${stats.executed}** (${pct(stats.executed, stats.functions)}). PASS в первой таблице означает только зарегистрированный вызов в успешном тестовом наборе. Это не доказательство проверки всех входов/ветвей или самостоятельного assert для каждой функции. NOT TESTED означает отсутствие модульного вызова; renderer дополнительно проверяется E2E, но точного покомпонентного E2E-покрытия нет.\n\n`;
matrix += table(["Модуль", "Функция", "Тип проверки", "Результат", "Исправление / доказательство"], functions.map((f) => [f.module, `${f.name} [${f.id}] :${f.line}`, f.count ? "Unit / V8 execution" : "Static inventory", f.status, f.count ? `Вызовов: ${f.count}; семантика ограничена assert соответствующих тестов` : "Не измерено выполнение этой функции"]));
matrix += "\n## IPC-действия\n\nСтатические ссылки из тестов/renderer не считаются исполнением. PASS отмечается лишь при выполненном обработчике на точной исходной строке. Основной шлюз main дополнительно проверен E2E.\n\n";
matrix += table(["Модуль", "Функция", "Тип проверки", "Результат", "Исправление / доказательство"], inventory.actions.map((a) => {
  const hit = a.handlers.some((anchor) => { const match = anchor.match(/^(.*):(\d+)$/); return match && (byFile.get(match[1]) ?? []).some((f) => f.line === Number(match[2]) && f.count > 0); });
  return [a.contract, a.action, hit ? "Unit handler / V8" : "Static IPC inventory", hit ? "PASS" : "NOT TESTED", a.handlers.join(", ")];
}));
matrix += "\n## Элементы интерфейса\n\nПолная статическая инвентаризация JSX. Общий E2E не даёт отдельного доказательства нажатия каждого из этих элементов, поэтому индивидуальный статус консервативно NOT TESTED. Кнопки submit связаны с формами; кнопок без обработчика/формы по этой карте нет.\n\n";
matrix += table(["Модуль", "Функция", "Тип проверки", "Результат", "Исправление / доказательство"], inventory.controls.map((c) => [c.file, `${c.tag}:${c.line} ${c.label.slice(0, 140)}`, "Static JSX inventory", "NOT TESTED", c.events.map((e) => e.event).join(", ") || (c.formHandler ? "native form submit" : "native input/link/summary behavior")]));
matrix += "\n## Реальные UI-сценарии\n\n" + table(["Модуль", "Функция", "Тип проверки", "Результат", "Исправление / доказательство"], scenarios.map((s) => [s.file + ":" + s.line, s.title, "Electron E2E", s.status, `${Math.round(s.duration)} ms; ${uiName}`]));
fs.writeFileSync("FUNCTION_TEST_MATRIX.md", matrix);
const limitations = [
  "Нет чистых VM Windows 10/11: мастер установки, выбор каталога/ярлыков, upgrade, uninstall и перезагрузка на чистой системе в этом запуске не проверены. Существующая установка не заменялась.",
  "Нет настоящего сертификата: EXE/MSI без цифровой подписи. SmartScreen/Smart App Control не обходились и не проверялись как приёмочный сценарий скачанного релиза.",
  "Telegram, Google Sheets/OneDrive, CRM/POS и платная модель не вызывались на живых аккаунтах. Контуры проверены unit/fake transport и реальным loopback REST/GUI; внешние сообщения/платежи не отправлялись.",
  "Нет испытаний физического принтера/сканера, аппаратного HSM, реальных пользовательских баз, длительной эксплуатации, входа/выхода/сна Windows и всех DPI/доступности экранного диктора.",
  "Ни покрытие V8, ни 83 E2E не доказывают проверку всех комбинаций параметров и каждого UI-контрола. Модульное покрытие renderer невелико: его код в основном проверялся E2E.",
  "Остаются архитектурные ограничения: перенос нескольких файлов не является одной атомарной транзакцией файловой системы; при позднем I/O-сбое часть результатов может быть уже сохранена, резервные копии остаются. Нет фискализации/POS-производственной приёмки, шифрования БД и автоматического обновления.",
  "Некоторые прямые чтения renderer при ошибке подставляют пустой список/начальное состояние. Центральный act показывает ошибки операций; исчерпывающая fault-injection каждой формы не выполнена.",
  "Первый полный UI-прогон дал 80/81 (REST sync). Отдельный повтор и последующий полный набор прошли; первопричина единичного сбоя не установлена, нестабильность не скрыта.",
  "Удалённый GitHub Actions после этих изменений не запускался: push/публикация не выполнялись. Все ссылки на старые CI-результаты в прежнем аудите исторические.",
];
let full = `# Полный аудит StoreFlow 0.3.0 — 16.10.2026\n\nИсправления и проверки выполнены в текущем рабочем дереве. Исходные незакоммиченные правки сохранены; их состав записан в ${relative(path.join(out, "baseline-status.txt"))}. Уже имевшиеся исправления auth, XLSX и split-переноса не выдаются за новые изменения этой сессии. Использовались синтетические временные БД и файлы.\n\n`;
full += `## Результат\n\nИсправлено **${fixes.length} семейств дефектов**, в том числе один HIGH и два MEDIUM дефекта безопасности. Подтверждённых незакрытых критических/высоких дефектов по выполненным проверкам нет; это не гарантия их отсутствия. Полная коммерческая приёмка остаётся ограниченной пунктами ниже.\n\n`;
full += table(["Проверка", "Фактический результат", "Доказательство"], [
  ["TypeScript / ESLint", "PASS (также внутри build:win)", "typecheck-final.log; build-win-final.log"],
  ["Unit/Integration", `${unit.numPassedTests} PASS, ${unit.numFailedTests} FAIL, ${unit.numPendingTests} pending`, "unit-coverage.json; coverage.log"],
  ["Electron E2E", `${ui.stats.expected} PASS, ${ui.stats.unexpected} FAIL, ${ui.stats.skipped} skipped`, uiName],
  ["Function execution", `${stats.executed}/${stats.functions} (${pct(stats.executed, stats.functions)})`, "coverage/coverage-final.json; FUNCTION_TEST_MATRIX.md"],
  ["Statements / branches", `${pct(stats.statementsHit, stats.statements)} / ${pct(stats.branchesHit, stats.branches)}`, "V8; не считать 100% функциональной проверкой"],
  ["npm audit", read("npm-audit-final.json").metadata?.vulnerabilities?.total + " известных advisory", "npm-audit-final.json; CDN-зависимость и логика продукта не исчерпываются npm audit"],
  ["Нагрузка", "50 000 товаров, 20 000 продаж, отчёт 50 000; XLSX 1 000 000 строк", "load.log; xlsx-million.log; bench-transfer.log"],
  ["NSIS/Portable", release.status, "build-win-final.log; package-verification.json; release-status.json"],
  ["MSI", release.msi, "build-msi-final.log; release-status.json; без -sval"],
  ["Установка/обновление/удаление", release.installer, "release-preflight.log; чужая установка защищена"],
]);
full += "\n## Новые сборочные артефакты\n\nФайлы созданы в новых каталогах на C:, прежние релизы не заменялись. Содержимое app.asar в NSIS- и MSI-каталогах совпадает по SHA-256.\n\n";
full += table(["Файл", "Путь", "Подпись", "SHA-256"], read("signatures-final.json").map((s) => [path.basename(s.Path), s.Path, s.Signature, s.SHA256]));
full += "\n## Новые дефекты, причины, исправления и повторная проверка\n\n" + table(["ID", "Приоритет", "Дефект", "Первопричина", "Исправление", "Проверка"], fixes);
full += "\n## Сверка предыдущих отчётов\n\nПроверены статусы и ограничения AUDIT_REPORT.md (первичный аудит, журнал исправлений и повторный обзор), CHANGELOG.md, docs/AUDIT_2026-10-14.md, docs/FINAL_REPORT.md, docs/KNOWN_LIMITATIONS.md, COMMERCIAL_RELEASE/PLAN, REQUIREMENTS_MATRIX, STORE_MANAGER_PLAN/PROGRESS, BUILD_WINDOWS, SIGNING, PERFORMANCE и соответствующих журналов audit-evidence/20261015-technical, 20261016-independent и 20261016-full. Индекс найденных ограничений — prior-doc-limitations.txt. Архивные цифры не подменяют результаты текущей сессии. Прежняя функциональная F-матрица сохраняется в AUDIT_REPORT; текущая матрица расширена до каждой инструментированной функции и UI/IPC-точки.\n\n";
full += table(["Прежняя находка", "Текущий статус", "Основание / предел"], prior);
const historical = fs.readFileSync("docs/AUDIT_2026-10-14.md", "utf8").split(/\r?\n/).filter((s) => /^\d+\. /.test(s));
const historicChecks = [
  /stock import values increases/, /blank stock count/, /multiple sales of the same/,
  /sales preview detects cumulative/, /multiple sales.*changing policy/,
  /stock preview rejects a different unit/, /ISO import dates reject/,
  /rejects malformed numeric grouping/, /category choices include/, /search matches Cyrillic/,
  /large catalog keeps all categories/, /switching to demo clears/,
  /stock export keeps real inventory/, /cancels the final import batch/,
  /export cannot overwrite either/, /repeated table comparisons/,
  /workbook append at a page boundary/, /validation and workbook editing keep original/,
  /restore rejects a backup with altered fractional/, /restore rolls back an error/,
];
const assertions = unit.testResults.flatMap((r) => r.assertionResults);
full += "\n### Каждая из 21 находки аудита 14.10\n\n";
full += table(["Прежний дефект", "Повторная проверка", "Доказательство"], historical.map((text, index) => {
  if (index === 20) return [text, release.status, "package-verification.json: compiled/docs/README bytes; CI отдельно NOT TESTED"];
  const pattern = historicChecks[index];
  const matches = assertions.filter((a) => pattern.test(a.title));
  const e2e = scenarios.filter((s) => pattern.test(s.title));
  const status = matches.length ? (matches.every((a) => a.status === "passed") ? "PASS" : "FAIL") : e2e.length ? (e2e.every((s) => s.status === "PASS") ? "PASS" : "FAIL") : "NOT TESTED";
  return [text, status, matches.map((a) => a.title).concat(e2e.map((s) => s.title)).join("; ") || "Нет точного сопоставления теста"];
}));
full += "\n## Архитектура и проверенные компоненты\n\nElectron main/preload → ограниченный IPC → сериализованный worker Service → локальная SQLite. React/Vite renderer не имеет прямого SQL/Node-доступа. Пути обычно выдаёт main-диалог; drag/drop передаёт путь через preload, затем main проверяет локальность, тип и realpath. Политика ролей проверяется в main; импорт сценария дополнительно проверяет содержимое в worker с доверенным контекстом. Деньги — целые копейки, количества — тысячные доли; проводки/партийные операции и закупки покрыты транзакционными регрессиями.\n\n";
full += "Проверены справочники, склад/продажа/возврат/перемещение/инвентаризация, партии/серии/FIFO-FEFO, резервы, закупки, прайсы и откат, аналитика, конструктор отчёта, печатные формы/PDF/XLSX, таблицы 13 форматов, правила/выражения/очистка/сопоставление/перенос, резервные копии/миграции/restore, пользователи, автоматизация, background, подключение и секреты, assistant, сборка и лицензии. Подробные сценарии и реальные результаты — в FUNCTION_TEST_MATRIX.\n\n";
full += table(["Исходный файл", "Unit: вызвано / найдено функций"], inventory.sources.map((file) => { const entries = byFile.get(file) ?? []; return [file, `${entries.filter((f) => f.count > 0).length} / ${entries.length}`]; }));
full += "\n## Открытые вопросы и границы\n\n" + limitations.map((s) => "- " + s).join("\n") + "\n\nВсе оригинальные пользовательские данные, прежние установщики и действующая установка оставлены на месте. Тесты могут обновлять документационные screenshot-файлы; эти побочные изменения видны в git status. Коммиты, push и публикация не выполнялись.\n";
if (fs.existsSync(path.join(out, "security-status.json"))) {
  const security = read("security-status.json");
  full += `\n## Отдельный результат Codex Security\n\n[Сформированный отчёт](${norm(security.report)}) завершён с частичным покрытием исходников. Он привязан к снимку начала аудита, поэтому содержит три первоначальные находки (HIGH: 1, MEDIUM: 2). Все три исправлены в рабочем дереве и повторно проверены; результаты исправлений сохранены отдельно и в описании находок. Предупреждение об изменении рабочего дерева ожидаемо для этого цикла исправлений.\n\nМетаданные usage, полученные от инструмента: totalTokens=${security.usage.totalTokens}, inputTokens=${security.usage.inputTokens}, cachedInputTokens=${security.usage.cachedInputTokens}, outputTokens=${security.usage.outputTokens}; coverage=${security.usage.coverage}. Это счётчики инструмента, а не расчёт стоимости.\n`;
}
fs.writeFileSync("FULL_AUDIT_REPORT.md", full);
const summary = { generatedAt: new Date().toISOString(), inventory: inventory.metrics, measuredFunctions: stats, unit: { passed: unit.numPassedTests, failed: unit.numFailedTests, pending: unit.numPendingTests }, ui: ui.stats, fixes: fixes.length, release, limitations };
fs.writeFileSync(path.join(out, "summary.json"), JSON.stringify(summary, null, 2));
fs.writeFileSync("FINAL_QA_REPORT.md", `# Итоговая QA-проверка — 16.10.2026\n\n` + table(["Показатель", "Результат"], [
  ["Исходные TypeScript/TSX файлы", inventory.metrics.sourceFiles],
  ["Функции (V8/Istanbul, включая callbacks)", stats.functions],
  ["Реально исполнялись в Unit", `${stats.executed} (${pct(stats.executed, stats.functions)})`],
  ["Без зарегистрированного Unit-вызова", stats.functions - stats.executed],
  ["IPC / JSX controls / buttons", `${inventory.metrics.ipcActions} / ${inventory.metrics.controls} / ${inventory.metrics.buttons}`],
  ["Unit/Integration", `${unit.numPassedTests} PASS / ${unit.numFailedTests} FAIL`],
  ["Electron E2E", `${ui.stats.expected} PASS / ${ui.stats.unexpected} FAIL / ${ui.stats.skipped} skipped (${uiName})`],
  ["Исправленные новые семейства дефектов", fixes.length],
  ["Подтверждённые незакрытые Critical/High", "0 в проверенном объёме; отсутствие иных не доказано"],
  ["EXE NSIS/Portable", release.status], ["MSI", release.msi], ["Установка/обновление/удаление", release.installer],
  ["Цифровая подпись", "NotSigned, сертификат не предоставлен"],
]) + "\nПовторные запуски одного теста не суммируются как уникальные проверки. V8 считает выполнение, а не полноту assert. Индивидуальные JSX-контролы, не сопоставленные с исполнявшимся тестом, имеют честный NOT TESTED. Исторические красные воспроизведения сохранены как доказательство дефектов; итоговый статус берётся из последних проверок.\n\n" + limitations.map((s) => "- " + s).join("\n") + "\n\nПодробности: [FULL_AUDIT_REPORT.md](FULL_AUDIT_REPORT.md), [FUNCTION_TEST_MATRIX.md](FUNCTION_TEST_MATRIX.md). Машинные результаты: `" + relative(out) + "`.\n");
console.log(JSON.stringify({ ...stats, unitPassed: unit.numPassedTests, ui: ui.stats, fixes: fixes.length, matrixRows: functions.length + inventory.actions.length + inventory.controls.length + scenarios.length }, null, 2));
