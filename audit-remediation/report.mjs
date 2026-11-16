import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
const read = file => JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const evidence = name => read(`audit-remediation/evidence/${name}.json`);
const md = text => text.replaceAll('|',' / ').replaceAll('\n',' ');
const link = file => `[${file}](../${file.replaceAll('\\','/')})`;
const log = name => `[${name}.log](evidence/${name}.log)`;
const write = (name,text) => fs.writeFileSync(`audit-remediation/${name}`,text+'\n');
const required=['build-win-final','build-msi-final','ui-packaged-final','package-verification','smoke-unpacked','smoke-portable','msi-ice-final','msi-inspection','load-final','bench-default','independent-probes','dependency-audit','dependency-tree'];
for(const name of required) if(evidence(name).exitCode!==0) throw new Error('Final verification missing/failed: '+name);
const fuzz={};
for(const name of ['ledger','actions','formats','expressions']) {
  if(evidence('fuzz-'+name).exitCode!==0) throw new Error('Fuzz run failed: '+name);
  const text=fs.readFileSync(`audit-remediation/evidence/fuzz-${name}.log`,'utf8');
  const result=JSON.parse(text.slice(text.lastIndexOf('\n{')+1));
  if((result.problems?.length??0)||(result.unexpected?.length??0)||(result.suspiciousGroups?.length??0)) throw new Error('Fuzz findings remain: '+name);
  fuzz[name]=result;
}
write('evidence/fuzz-results.json',JSON.stringify(fuzz,null,2));
const ui=evidence('ui-packaged-final-results');
if(ui.stats.unexpected || ui.stats.skipped || ui.stats.flaky) throw new Error('Packaged UI did not pass cleanly');
const buildLog=fs.readFileSync('audit-remediation/evidence/build-win-final.log','utf8');
const tests=Number(/Tests\s+(\d+) passed/.exec(buildLog)?.[1]);
if(tests!==984) throw new Error('Unexpected final unit count: '+tests);
const initial=evidence('audit-inputs'), pkg=evidence('package-verification-results'), xlsx=evidence('xlsx-benchmark');
const paths=evidence('build-paths-final'), signatures=evidence('artifacts-final'), msi=evidence('msi-inspection-results');
const independent=evidence('independent-probes-results');
const protection=evidence('protected-files-comparison');
if(!protection.unchanged) throw new Error('Protected files changed');
const crawlLog=fs.readFileSync('audit-remediation/evidence/button-crawl-final.log','utf8');
let crawlSummary=JSON.parse(crawlLog.match(/\{\s*"sections"[\s\S]*?\n\}/)?.[0]??'null');
if(!crawlSummary) {
  const rows=evidence('button-crawl-final-results');
  if(!Array.isArray(rows)) throw new Error('Button crawl results unavailable');
  const byStatus={};for(const row of rows) byStatus[row.status]=(byStatus[row.status]??0)+1;
  crawlSummary={sections:new Set(rows.map(r=>r.section)).size,clicks:rows.length,byStatus,partial:true};
  write('evidence/button-crawl-results-partial.json',JSON.stringify(rows,null,2));
}
const crawlCounts=crawlSummary.byStatus;
const suspicious=['technical-error-text','console-error','crawl-error'].reduce((n,key)=>n+(crawlCounts[key]??0),0);
const coverage=evidence('coverage/coverage-summary').total;
const fixed=[
 ['R01','HIGH','AUD-01; readiness:F075/F076','Поздний отказ split-переноса оставлял уже опубликованный файл вместо оригинала.','Писатели закрываются в staging; оригиналы копируются и хешируются; локальный fsync-журнал записывается до первого rename. При отказе выполняется компенсация всех файлов.','src/core/table/transfer.ts; src/core/table/file-transaction.ts; src/core/modules/transfer.ts','test/remediation.test.ts: second rename failure; independent-probes R03–R05/R11'],
 ['R02','HIGH','независимый review кандидата','Обычный откат успешного split не возобновлялся после частичного отказа.','Manifest сохраняется после успеха. Все назначения/копии проверяются до первой компенсации; уже восстановленные оригиналы допустимы при повторе. Legacy-откат сначала создаёт локальный manifest.','src/core/modules/transfer.ts; src/core/table/file-transaction.ts','test/remediation.test.ts: can retry rollback; независимый повтор после пересоздания Service'],
 ['R03','HIGH','AUD-S01; AUDIT-RESTORE-01/02; independent:F087/F118','Авария после замены SQLite, но до отзыва локального доверия позволяла импортированной записи использовать старый transfer ID; очередь также могла стартовать.','Локальное право отзывается и fsync-сохраняется ДО замены. В staging выключаются workflow, отменяются queued/awaiting/running и очищаются workflow_files. Подмена ID не даёт доступа к файлам.','src/core/service.ts; src/core/local-registry.ts; src/core/workflow/engine.ts','test/remediation.test.ts: child exit(17) immediately after rename; независимое воспроизведение с KEEP и queued backup'],
 ['R04','MEDIUM','регрессия, найденная при независимой перепроверке','Штатный отказ restore сохранял старую БД, но отнимал её право отката.','До отзыва сохраняется snapshot разрешений; он возвращается только после подтверждённого возврата/сохранения исходной БД и успешного open. Аварийная ветка остаётся закрытой по умолчанию.','src/core/service.ts; src/core/local-registry.ts','test/remediation.test.ts: first/second rename failure + real rollback; независимая проверка обоих checkpoint'],
 ['R05','HIGH','AUD-02; readiness:F074','XML с одним родителем и повторяющимися детьми терял ID родителя.','Выбор записей останавливается на ближайшей таблице с собственными полями; вложенные повторения расплющиваются внутри записи, атрибуты вложенного родителя сохраняются.','src/core/table/xml.ts','test/remediation.test.ts XML parent fields; independent-probes R01/R02'],
 ['R06','HIGH','AUDIT-REGEX-01; independent:F080','Ограниченный повтор (a|aa){1000}$ обходил эвристику и зависал в test/exec/replace.','Сложные пользовательские regex исполняются с VM timeout; быстрый путь допускает только простую ограниченную синтаксическую форму. Длины строки и шаблона ограничены.','src/core/table/safe-regex.ts','test/remediation.test.ts: все три операции, bounded captures; test/safe-regex.test.ts: watchdog и 20k fast-path'],
 ['R07','MEDIUM','claude-verify §4.1','Большое число уникальных sharedStrings XLSX вызывало по одному обращению к SQLite на ячейку.','Дисковый временный индекс получает блочный кеш, ограниченный по блокам/символам; synchronous=OFF применяется только к удаляемому индексу, не к бизнес-БД.','src/core/table/xlsx-stream.ts','test/xlsx-shared-strings.test.ts; benchmark-xlsx.mts: 300k уникальных записей, проверена каждая пара SKU/name'],
 ['R08','MEDIUM','AUD-03; readiness:F131','Обычный lint/build:win падал на исторических скриптах аудита.','Исключены audit-evidence и каталог новых результатов; src, test, scripts и рабочие утилиты исправлений продолжают проверяться.','eslint.config.mjs','npm run build:win: typecheck + lint + 984 tests + build + licenses + упаковка'],
 ['R09','MEDIUM','AUD-04; readiness:F132','Benchmark не доходил до JSON из-за keyed target 1M при лимите 500k.','Положительный keyed benchmark ограничен поддерживаемым размером; 1M является явным отрицательным тестом. Результаты сохраняются и при завершении с ошибкой.','scripts/bench-transfer.ts','bench-default: 16 результатов, 10k/100k/500k/1M; ожидаемый отказ 1M keyed'],
 ['R10','MEDIUM','T4; readiness:F077','Не было записи ODS.','Добавлена настоящая запись ODS с числовыми/boolean значениями и текстовыми ID; предел 50k, атомарная публикация. XLSM не выдаётся за формат записи с макросами.','src/core/table/formats.ts; src/shared/dialogs.ts','test/remediation.test.ts: read-back ODS и overflow сохраняет старый файл; Electron ODS export'],
 ['R11','MEDIUM','T9; readiness:F078','Не было правки прямоугольного диапазона.','Схема IPC и проверки границ/размера до изменения; до 10k ячеек; undo/redo восстанавливает значения и provenance типов.','src/shared/table.ts; src/core/modules/table.ts; src/renderer/Workbook.tsx','test/remediation.test.ts: atomic rectangle/undo/redo; test/ui/remediation.spec.ts'],
 ['R12','MEDIUM','T10; readiness:F079','Не было переименования, дублирования и перестановки листов.','Операции над рабочей копией, проверка имён и коллизий; экспорт всех листов/порядка в новую XLSX/ODS с защитой исходника.','src/core/modules/table.ts; src/renderer/Workbook.tsx; src/shared/table.ts','test/remediation.test.ts: xlsx+ods read-back, native values, independent copy; Electron IPC'],
 ['R13','MEDIUM','independent:F025/F027','Большие списки партий/движений имели общий предел; полностью проданная серия исчезала.','LIMIT/OFFSET со стабильным порядком; страницы 500/200; фильтр партий без остатка и поиск до пагинации.','src/core/lots.ts; src/shared/lots.ts; src/renderer/Lots.tsx','test/lots-search.test.ts: страницы и проданный SN; test/ui/stock.spec.ts: история/серии'],
 ['R14','MEDIUM','claude-verify §4.7г','Прямой вызов Service отдавал сырой SQLite error.','Service.execute await-обёртка переводит синхронный и асинхронный отказ на границе сервиса, сохраняя cause.','src/core/service.ts','test/remediation.test.ts: duplicate SKU -> понятное сообщение; errors/read-errors suites'],
 ['R15','MEDIUM','N6; independent:F135','Некоторые ошибки чтения выглядели пустым успешным списком; сбой session мог открыть интерфейс.','Ошибки показаны в Documents/ProductPicker/Auth/Assistant/запросах; session остаётся на закрытом экране с повтором; useQuery очищает устаревшие результаты.','src/renderer/App.tsx; src/renderer/Documents.tsx; src/renderer/useQuery.ts; src/renderer/ProductPicker.tsx','test/ui/remediation.spec.ts: read failure/session retry; read-errors/auth suites'],
 ['R16','LOW','U1; readiness:F119; claude-verify §4.7а/д','Не видно выбранный период; отсутствовали основные hotkeys; русские default значения в английском конструкторе.','aria-pressed + видимое состояние; отдельный Today; Ctrl+F/Ctrl+R вне модальных окон; default строки RU/UK/EN.','src/renderer/App.tsx; src/renderer/OpBuilder.tsx; src/renderer/locales/remediation.ts; src/renderer/styles.css','test/ui/remediation.spec.ts; locales и English UI сценарии'],
 ['R17','MEDIUM','Telegram: уточнение пользователя; independent:F106','Имелись исходящие уведомления, отсутствовали входящие команды и кнопки.','Отдельный opt-in; exact numeric chat, read-only report/stock/orders/critical/help; inline buttons, rate limit, persistent offset, backoff 409/429, отключение in-flight, internal-only core action. Переключатель вынесен из сжимающей flex-строки; передача данных объяснена.','src/core/integrations/telegram-commands.ts; src/main.ts; src/core/modules/system.ts; src/renderer/Integrations.tsx','11 telegram-commands unit; реальный main/worker/renderer -> локальный HTTP в integrations.spec.ts; live API не использовался'],
 ['R18','MEDIUM','independent:F091/F092','Graph не поддерживал delta и возобновляемую загрузку, мог обрывать пагинацию как успешную.','Delta с deleted, checkpoint только после полного обхода и 410 reset; upload session по 5MiB с persistent encrypted resume; временная upload URL без Graph Bearer; лимиты и ошибки видны.','src/core/connections/graph.ts; src/core/connections/index.ts; src/core/connections/store.ts; src/renderer/Connections.tsx','5 graph-sync unit + connections 12; live tenant не использовался'],
 ['R19','MEDIUM','W1; фон: уточнение пользователя','Фоновый режим создавал служебный BrowserWindow; не был проверен старт без GUI.','--background-worker не создаёт BrowserWindow, запускает тот же worker/backups/pollers; нормальный второй запуск создаёт UI. Worker crash завершает фон с кодом ошибки для RestartOnFailure.','src/main.ts; src/core/background.ts','test/ui/background.spec.ts: zero BrowserWindows, CSV job, backup, single instance, reopen UI; service/logoff не реализованы'],
 ['R20','LOW','claude-verify §4.7б','NSIS/MSI допускали неподдерживаемые старые Windows.','NSIS AtLeastWin10; MSI проверяет VersionNT64 и реальный CurrentBuildNumber >=10240, учитывая MSI VersionNT=603 в Windows10.','build/installer.nsh; scripts/msi-project.cjs; electron-builder.cjs','реальная сборка NSIS/MSI, чтение LaunchCondition/RegLocator из нового MSI; старые ОС не запускались'],
 ['R21','MEDIUM','I8; independent:F145; claude-verify §4.7в','MSI был диагностическим -sval без мастера.','-sval убран, стандартная ICE validation включена; msi.oneClick=false добавляет мастер. Остались английский язык и обязательные ярлыки.','scripts/audit-msi.cjs; electron-builder.cjs','стандартная сборка exit0; smoke.exe ICE exit0; MSI Dialog table; установка не запускалась'],
 ['R22','MEDIUM','I9; independent:F153/F154','CI не проверял packaged GUI/MSI/установку.','Добавлены packaged Playwright, стандартный MSI, installer acceptance на одноразовом runner, MSI артефакт и always diagnostics.',' .github/workflows/build-windows.yml','js-yaml parse 16 steps; локальный эквивалент gates PASS; удалённый pipeline не запускался'],
 ['R23','LOW','AUD-05; readiness:F133','Актуальные документы противоречили форматам и возможностям.','README/матрица обновлены; отдельные актуальные инструкции Telegram, Graph, фон; исторические результаты явно помечены и отделены от проверки новых пакетов.','README.md; docs/REQUIREMENTS_MATRIX.md; docs/CONNECTIONS.md; docs/BACKGROUND.md; docs/TELEGRAM.md; docs/COMMERCIAL_RELEASE.md','verify-package: 129 compiled files, 20 bundled docs и README совпадают с проверенным деревом'],
];
const preserved=[
 ['AUD16-AUTH-READ/AUTH-DIRECTORY','UserStore считает первым запуском только ENOENT; EACCES/EBUSY/EIO/EPERM не выключают защиту.','test/audit-session.test.ts; users.test.ts; UI auth'],
 ['AUD-S02','Импорт cloudSync проверяет доверенные capabilities роли на main/worker/core и повторно после диалога.','test/audit-20261016.test.ts; test/ui/audit-permissions.spec.ts; независимый boundary review'],
 ['AUD-S03','XLS/XLSB merge координаты проверяются без разворачивания гигантского массива.','test/audit-20261016.test.ts; independent boundary review (2M rows rejected)'],
 ['AUD16-TYPES-UI/TYPES-TEXT; AUDIT-XLSX-01/02','Строковая модель preview сохранена; native number/boolean provenance и Excel dates 1900/1904 работают в writer.','test/xlsx-types.test.ts; excel-dates/excel-commercial/audit-session'],
 ['AUD16-HEADERS/SPLIT-COLLISION/SPLIT-SOURCE/SPLIT-BACKUP','Детерминированные заголовки, коллизии имён split, защита источника/остатка move, копии всех оригиналов.','test/audit-session.test.ts; table-paths/table-transfer/remediation'],
 ['AUDIT-DATA-01; independent:F088/F094','Google/REST не отрезают хвостовые колонки; общий адаптер и профили обмена остаются доступными.','test/connections.test.ts; audit-independent; test/ui/connections.spec.ts'],
 ['AUDIT-RACE-01; AUDIT-DB-01','Смена DB не даёт callback старого workflow менять новую DB; диагностика сверяет lot balances.','test/audit-independent.test.ts; lots-integrity; 9000 fuzz operations'],
];
const remaining=[
 ['M01','NOT_IMPLEMENTED','P2','T11; independent:F069/F070/F071; readiness:F080','Полная модель Excel: пересчёт формул, сохранение формул/стилей/макросов, validation и conditional formatting.','Редактор хранит значения; XLSX/XLSM читают cached values и отказывают при отсутствующем кэше. Поддержка полной книги требует отдельного движка и roundtrip-тестов; исходник защищён, ограничение видно в UI.'],
 ['M02','NOT_IMPLEMENTED','P1','independent:F123/F124','Windows SCM service, работа до входа и после выхода пользователя.','Реализован процесс без GUI в интерактивном сеансе через Task Scheduler. Для SCM нужен отдельный service host, установка/обновление службы, identity/DPAPI policy и чистая Windows-проверка. Текущее приложение этого не обещает.'],
 ['M03','NOT_IMPLEMENTED','P3','independent:F147','MSI: отдельный desktop checkbox и выбор RU/UK/EN.','Мастер MSI теперь есть, но ProductLanguage=1033, ярлыки обязательны. Эти возможности предоставляет NSIS. Для MSI нужны дополнительные WiX диалоги/локализации и установочная приёмка.'],
 ['M04','PARTIAL','P2','G7','Адресные ячейки хранения и отдельные остатки по каждой ячейке.','Магазин/склад есть; место хранения — текст в карточке. Это не адресный складской учёт. Нужны модель bin, движения и миграция.'],
 ['M05','LIMITATION','P2','independent:F065/F086/F110','Объём и семантика: editor50k, keyed500k, OneDrive200MB/20pages; внешняя доставка at-least-once.','Пределы проверяются явным отказом. Сортировки/ключевые операции используют память; замер полного mixed benchmark доходил до 2389 MiB. После неопределённого сетевого исхода возможен повтор ответа/уведомления; универсальная exactly-once доставка не гарантирована.'],
 ['M06','NOT_TESTED','P1','readiness:F095/F096/F097; independent:F090/F093/F108/F109','Живые Google/Microsoft/Telegram, реальные CRM/POS и внешняя платная AI-модель.','Учётные данные/тестовые ресурсы не предоставлены и платные запросы не делались. Локальные API fixtures проверяют настоящий транспорт и ошибки, но не consent, tenant policy и внешнюю доставку. Пользователь может настроить ключи; vendor-specific адаптеры не обязательны по его уточнению.'],
 ['M07','NOT_TESTED','P1','readiness:F120–F125; independent:F142/F143/F144/F146/F150/F151','Установка, upgrade старой версии, desktop on/off, три языка NSIS, удаление на чистой Windows10/11.','На текущем хосте есть пользовательская установка и ярлыки. Они сохранены. Одноразовой VM/Windows Sandbox нет; новый мастер не устанавливался поверх пользователя. Подготовлен CI сценарий и verify-release.ps1, но текущая install acceptance не выполнена.'],
 ['M08','BLOCKED_EXTERNAL','P1','readiness:F126; independent:F149','Подпись Authenticode, timestamp, доверие/SmartScreen/SAC.','Все новые артефакты NotSigned. Настоящая подпись требует сертификат/подписывающую identity. Конфигурация required не допускает фиктивной подписи; сертификат не подменялся. Локальный запуск не доказывает запуск на другом SAC-хосте.'],
 ['M09','NOT_TESTED','P1','readiness:F124/F128','Реальные reboot/logoff/sleep, длительный непрерывный прогон, отключение питания/отказ диска.','Процессные аварии и I/O-инъекции выполнены; они не заменяют аппаратный отказ. ScheduledTask restart описан/сконфигурирован, реальная авария Планировщика в установленной версии не проверялась.'],
 ['M10','NOT_TESTED','P2','readiness:F127','Физические принтеры, сканеры и экранный диктор.','PDF и клавиатурный ввод/виртуализация проверены. Реального оборудования/assistive tech в прогоне не было.'],
 ['M11','NOT_TESTED','P1','readiness:F129; independent:F152/F153/F154','Зелёный GitHub Actions для окончательного дерева.','Workflow разобран и локальные gates выполнены. Commit/push/запуск удалённого pipeline не выполнялись; незакоммиченные пользовательские изменения сохранены.'],
 ['M12','NOT_TESTED','P2','readiness:F130','Завершённый специализированный Codex Security repository scan.','Выполнено точечное исследование/исправление и независимая проверка найденных границ, fuzz и npm audit. Это не полный managed Security scan и не доказательство отсутствия всех уязвимостей.'],
 ['M13','UNRESOLVED_EXTERNAL_STATE','P2','claude-verify §4.3','Старая пользовательская установка имеет несогласованный uninstall registry state.','Папка D:/Program Files (x86)/StoreFlow Business Manager и оба ярлыка есть. Причина старого состояния не установлена; реестр/ярлыки/EXE намеренно не ремонтировались в рамках проверки новой сборки. Требуется отдельная безопасная установочная диагностика с резервной копией.'],
 ['M14','NOT_IMPLEMENTED','P2','исходный широкий список API','Публичный входящий REST server для удалённой записи в StoreFlow.','Есть универсальный исходящий REST provider GET/POST и исходящий webhook, импорт/экспорт JSON/CSV/Excel. Публичный сервер с отдельной авторизацией не добавлен; loopback OAuth callback не является таким API.'],
];
const score=[
 ['Работоспособность функций',30,27,'Покрыты локальный учёт и новые пользовательские сценарии; остаются M01/M02/M03/M04/M14 и live-приёмка.'],
 ['Надёжность и отсутствие ошибок',20,18,'984 tests, I/O/crash recovery, fuzz и нагрузка; нет power-loss/длительного soak/реального reboot.'],
 ['Качество кода и архитектуры',10,8,'Typecheck/lint, ограниченный IPC, локальные durable manifests, provider registry; крупный main и дополнительные feature-гaps остаются.'],
 ['Интерфейс и удобство использования',10,9,'88 Electron сценариев, доступное состояние, hotkeys, range/sheets/error states; реальный screen reader не запускался.'],
 ['Безопасность и сохранность данных',10,9,'Role checks, fail-closed auth, restore crash fix, source protection, regex timeout, неизменность пользовательских хешей; полного security scan нет.'],
 ['Установка и совместимость',10,5,'Свежие EXE/Portable/MSI, ICE, реальный локальный запуск и пакетная проверка; без подписи, чистых Win10/11 и install/upgrade/uninstall.'],
 ['Автоматические тесты и покрытие сценариев',10,9,'984 unit, 88 packaged E2E, 11 independent probes, четыре fuzz-прогона, load/benchmark; remote CI/live/hardware не выполнены.'],
];
const total=score.reduce((s,row)=>s+row[2],0);
const date=new Date().toISOString();
write('ISSUE_LEDGER.json',JSON.stringify({date,scope:'working tree, no commit/push',fixed:fixed.map(r=>({id:r[0],priority:r[1],source:r[2],problem:r[3],fix:r[4],files:r[5].split(';').map(s=>s.trim()),verification:r[6],status:'PASS_LOCAL'})),revalidated:preserved.map(r=>({id:r[0],behavior:r[1],evidence:r[2]})),remaining:remaining.map(r=>({id:r[0],status:r[1],priority:r[2],source:r[3],problem:r[4],boundary:r[5]})),score:{total,categories:score}},null,2));
write('FIXED_ISSUES.md',`# Исправленные замечания

Проверка текущего рабочего дерева StoreFlow 0.3.0. Сформировано ${date}.
Оригинальные отчёты сохранены. ID Fxxx разных отчётов относятся к разным матрицам:
\`readiness\` означает AUDIT_READINESS_REPORT.md (133 строки), \`independent\` — prior-report.md (155 строк).
Группировка ниже объединяет дубли, а не объявляет одинаковые номера одной функцией.

Начальная точка этой серии: 945 зелёных тестов и уже изменённое дерево. Часть замечаний была исправлена
ранее; она перечислена отдельно как повторно проверенная. Новые изменения сравнимы с
[baseline-source-hashes.json](evidence/baseline-source-hashes.json) и [baseline-status.txt](evidence/baseline-status.txt).

## Исправления текущей серии

${fixed.map(r=>`### ${r[0]} — ${r[3]}\n\nПриоритет: **${r[1]}**. Источник: ${r[2]}.\n\nИсправление: ${r[4]}\n\nФайлы: ${r[5].split(';').map(s=>link(s.trim())).join(', ')}.\n\nПроверка/регрессия: ${r[6]}. Статус: **PASS в указанной локальной границе**.\n`).join('\n')}

## Прежние правки, повторно проверенные

${preserved.map(r=>`- **${r[0]}:** ${r[1]} Доказательство: ${r[2]}.`).join('\n')}

Локальный PASS не закрывает живую интеграцию, чистую ОС или весь класс всех возможных атак.
Неполные требования вынесены в [REMAINING_ISSUES.md](REMAINING_ISSUES.md).
`);
write('REMAINING_ISSUES.md',`# Оставшиеся замечания и границы подтверждения

Сформировано ${date}. Полное устранение всех требований **не достигнуто**. Ниже отдельно указаны
отсутствующие реализации, ограничения и реально не выполненные испытания. Отсутствие ключей
не останавливало исправления локального приложения. Нет открытого воспроизводимого критического
дефекта в перечисленных исправленных сценариях; это не утверждение об отсутствии любых дефектов.

| ID | Статус | Приоритет | Источник | Замечание |
|---|---|---|---|---|
${remaining.map(r=>`| ${r[0]} | ${r[1]} | ${r[2]} | ${md(r[3])} | ${md(r[4])} |`).join('\n')}

${remaining.map(r=>`## ${r[0]} — ${r[4]}\n\n${r[5]}\n`).join('\n')}

## Условия выпуска

Для общего коммерческого выпуска обязательны как минимум M07/M08: чистая установочная приёмка
и подлинная подпись с проверкой доверия. Если обещается работа до входа Windows, необходимо
реализовать и испытать M02. При обещании редактирования полной книги Excel необходимо закрыть M01.
M06 проверяется отдельными тестовыми аккаунтами/ресурсами; локальные mock-прогоны не заменяют этот шаг.

Возможность общего обмена CRM/POS соответствует уточнению пользователя: API и файловые форматы,
настройка ключей и подключаемые адаптеры. Готовые именованные коннекторы к неизвестным CRM/POS
не выдаются за проверенные и не являются обязательной привязкой программы к одному поставщику.
`);
const testRows=[
 ['npm run typecheck + npm run lint','PASS','Оба штатно выполнены внутри build:win, без обхода gate.','build-win-final'],
 ['npm test','PASS',`${tests}/${tests}, 58 файлов; окончательный Service restore fix включён.`,'build-win-final'],
 ['V8 coverage core/shared','PASS',`Statements ${coverage.statements.pct}%, branches ${coverage.branches.pct}%, functions ${coverage.functions.pct}%, lines ${coverage.lines.pct}%. UI/main в этот denominator не входят.`,'coverage-final'],
 ['Source Electron UI','PASS','88/88, 0 skipped; контрольная точка до последнего узкого restore-failure исправления.','ui-source'],
 ['Packaged Electron UI','PASS',`${ui.stats.expected}/88, 0 fail/skip/flaky; окончательный win-unpacked EXE.`,'ui-packaged-final'],
 ['Independent probes','PASS',`${independent.summary.pass}/${independent.summary.total}; XML, normal split, close/rename failures, backups/journal.`,'independent-probes'],
 ['Restore/rollback regression','PASS','55/55; включает child exit17, first/second restore rename failure, modified output и retry.','restore-failure-regression'],
 ['Load','PASS','50k товаров, XLSX/read/import, 20k sales, metrics/report.','load-final'],
 ['Default transfer benchmark','PASS','16 результатов: 10k/100k/500k/1M; keyed1M ожидаемо отклонён; итоговый JSON сохранён.','bench-default'],
 ['XLSX unique sharedStrings','PASS',`300k строк; ${xlsx.seconds.toFixed(3)} s, peak ${xlsx.peakRssMiB} MiB; проверена каждая пара SKU/name.`,'xlsx-benchmark-isolated'],
 ['Fuzz ledger','PASS','9000 операций, 7952 успешных; 0 нарушений инвариантов/неожиданных ошибок.','fuzz-ledger'],
 ['Fuzz actions','PASS','20280 входов; suspiciousGroups=[]; валидность схемы контролирует граница IPC.','fuzz-actions'],
 ['Fuzz expressions','PASS','40000 выражений; problems=[].','fuzz-expressions'],
 ['Fuzz formats','PASS','3600 мутаций, 12 образцов; 1580 прочитаны, 2020 контролируемых отказов; problems=[].','fuzz-formats'],
 ['npm audit --json / npm ls','PASS','0 advisories; дерево зависимостей читается без errors.','dependency-audit'],
 ['NSIS + Portable','PASS','npm run build:win exit0; отдельный новый каталог, прежний release сохранён.','build-win-final'],
 ['Standard MSI','PASS','Обычный electron-builder + WiX, без -sval; exit0.','build-msi-final'],
 ['Independent ICE','PASS','smoke.exe на окончательном MSI; exit0, предупреждения сохранены.','msi-ice-final'],
 ['MSI database inspection','PASS','В реальном MSI есть Dialog и LaunchCondition Windows10 x64; установки не было.','msi-inspection'],
 ['Package content','PASS',`${pkg.compiledFilesMatch} compiled + ${pkg.documentsMatch} bundled docs + README; версия и SHA-256 записаны.`,'package-verification'],
 ['EXE/Portable launch','PASS','Оба --smoke создали временную БД и изображение; Node из PATH приложению не нужен. Чистая ОС не проверена.','smoke-portable'],
 ['Clean install/upgrade/uninstall','NOT TESTED','Сохранена пользовательская установка; актуальный мастер не выполнял установку на хост.',''],
 ['Live services / remote CI / signed release','NOT TESTED','Внешние аккаунты, удалённый workflow и сертификат не использовались.',''],
];
write('TEST_RESULTS.md',`# Результаты тестирования

Сформировано ${date}. Среда: Windows x64 10.0.26300, Node24.21.0, Electron44.7.0, StoreFlow0.3.0.
Только одноразовые БД/файлы; внешние HTTP fixtures используют loopback. Настоящие Telegram/Microsoft/
Google credentials не использовались. PASS означает конкретную выполненную проверку, а не всё поведение функции.

| Проверка | Статус | Подтверждённый объём | Лог |
|---|---|---|---|
${testRows.map(r=>`| ${r[0]} | ${r[1]} | ${md(r[2])} | ${r[3]?log(r[3]):'—'} |`).join('\n')}

## Контрольные результаты

Packaged Playwright: [JSON](evidence/ui-packaged-final-results.json).
Полный unit результат окончательной сборки находится в build-win-final.log; final-unit-results.json
содержит предыдущую контрольную точку 982/982, а baseline-unit-results.json — начальные 945/945.
Эти числа не складываются и не подменяют окончательные **984/984**.

Benchmark: [полные 16 строк](evidence/bench-results.json). 1M CSV copy — 9.28 s, filter dry-run — 5.88 s,
CSV→XLSX — 21.02 s; keyed1M — expected rejection (лимит500k). Пик mixed процесса — 2389 MiB,
поэтому результат XLSX296 MiB нельзя переносить на все алгоритмы. Замеры относятся к этой машине,
выполнялись при параллельной нагрузке и не являются гарантией производительности других ПК.

Дополнительный обход кнопок текущего исходного Electron: ${crawlSummary.clicks} записей,
${suspicious} технических/console/crawl ошибок; разделов ${crawlSummary.sections}.
${crawlSummary.partial?'Статус PARTIAL: учтены только уже завершённые разделы; обход продолжается. Основной packaged E2E набор 88/88 завершён.':'Обход завершён; записи drift не являются выполненными нажатиями.'}
Статусы: \`${JSON.stringify(crawlCounts)}\`. [Лог](evidence/button-crawl-final.log).
Системные диалоги в обходе отменялись, openExternal подменён; это smoke навигации, не полный
перебор бизнес-сценариев. Для одинаковых действий строк таблицы выбран один представитель
на позицию кнопки в ячейке. Это не нажатие одной и той же операции у каждого товара.
Повторяющиеся строки могут быть пропущены после изменения списка. Статус no-effect
означает отсутствие изменения текста/числа узлов; он не проверяет изменения значений полей
и aria-атрибутов. Состояние кнопок периода отдельно проверено E2E и визуально.

V8 coverage считает только src/core и src/shared: statements ${coverage.statements.pct}%,
branches ${coverage.branches.pct}%, functions ${coverage.functions.pct}%, lines ${coverage.lines.pct}%.
Это отдельный полный прогон ${tests} тестов с покрытием. [JSON](evidence/coverage/coverage-summary.json).
Renderer/main не входят в этот denominator; их проверял Electron E2E. 100% покрытия функций не заявляется.

## Независимая проверка security-кандидата

Отдельный read-only reviewer воспроизвёл исходный restore crash, частичный rollback и регрессию
failed restore. После исправлений он заново проверил exit17 после staged→DB, отсутствие импортированной
queued backup, повторный rollback после перезапуска и обе ошибки rename при неуспешном restore.
Все эти сценарии прошли. Reviewer не заявлял полный suite, аппаратный power loss или managed scan.
Расширение regex timeout и сохранение SQL/HTML semantic filename также появились после независимого
исследования обхода/регрессии. [Запись границ](evidence/independent-review.md).

## Промежуточные красные результаты

Они сохранены в evidence, но не являются результатом последнего кандидата: ранний ODS fixture
использовал недоступный в ESM readFile; старые ожидания утверждали отсутствие ODS/Graph;
первый VM guard был слишком дорогим для fast path; XML root metadata требовал совместимости;
Chromium --headless мешал показать UI; новый Telegram checkbox сжимался flex-строкой.
Причины исправлены, окончательные gates и packaged E2E прошли. Независимая проверка затем выявила
штатную ошибку restore, исправленную до сборки каталога *-final.
Первый механический обход строк таблиц остановлен и заменён обходом представителей одинаковых
действий; это отдельная методика smoke, не отказ приложения. Промежуточные результаты сохранены.
В MSI ICE остаётся предупреждение ICE61: шаблон electron-builder явно разрешает major upgrade
той же версии (AllowSameVersionUpgrades). Валидатор вернул0; реальная upgrade-приёмка остаётся M07.

## Сохранность и воспроизводимость

Хеши рабочей SQLite, установленного EXE и двух ярлыков до/после совпадают:
[protected-files-comparison.json](evidence/protected-files-comparison.json). Это контроль байтов,
не утверждение о ремонте старой установки. Старые скриншоты из dirty tree сохранены и возвращены
после QA. Не выполнялись reset, commit, push, публикация или установка поверх пользователя.
Полный входной manifest: [audit-inputs.json](evidence/audit-inputs.json), ${initial.length} файлов,
${initial.reduce((s,r)=>s+r.bytes,0)} байт. Текст/JSON прочитаны; бинарные материалы учтены хешами,
не каждый исторический screenshot визуально перепроверен. Существующие отчёты не переписаны.
Повторный контроль ${evidence('historical-evidence-preserved').checked} исходных файлов аудитов
не обнаружил изменений: [historical-evidence-preserved.json](evidence/historical-evidence-preserved.json).

Для повторения используйте команды из JSON-метаданных каждого run-check. Новые сборки требуют
\`STOREFLOW_BUILD_OUT\` в отдельном абсолютном каталоге. Установочную приёмку выполняют только
на одноразовой чистой Windows; скрипт verify-release меняет ярлыки/реестр и не запускался на этом хосте.
`);
write('FINAL_AUDIT.md',`# Повторный аудит после исправлений

**Оценка готовности: ${total}/100. Полное выполнение всех требований не достигнуто.**
Окончательный кандидат StoreFlow0.3.0 прошёл ${tests}/${tests} unit/integration и
${ui.stats.expected}/88 Electron E2E на свежем упакованном EXE. Подтверждённые дефекты
сохранности переноса/restore, ограниченного regex, XML и штатной сборки исправлены.
Для общего коммерческого выпуска отсутствуют чистая установочная приёмка и подлинная подпись;
есть перечисленные ниже функциональные пробелы.

Дата: ${date}. Объект — текущее незакоммиченное рабочее дерево, а не чистый HEAD/удалённая ветка.
Оригинальный AUDIT_READINESS_REPORT.md давал 80/100 по другим весам; прямое «+5 баллов»
сравнение было бы некорректным. Ниже применены именно веса из текущего пользовательского задания.

## Оценка по заданной шкале

| Категория | Максимум | Получено | Основание снижения |
|---|---:|---:|---|
${score.map(r=>`| ${r[0]} | ${r[1]} | ${r[2]} | ${r[3]} |`).join('\n')}
| **Итого** | **100** | **${total}** | Экспертная оценка подтверждённого объёма, не процент строк/функций кода. |

## Что изменилось

- Перенос публикует набор файлов через staging и durable manifest; ошибка публикации или
  частичного отката не оставляет необратимо потерянный оригинал. Ручные изменения после аварии
  останавливают откат до первой записи. Файл-источник и резервные копии защищены.
- Restore до замены БД отзывает локальные права импортированного журнала и обезвреживает
  задания в staging. Штатная ошибка restore возвращает старой БД её собственные разрешения.
- Добавлены ODS запись, диапазоны, операции с листами и экспорт всей рабочей книги значений.
  Сохранение исходных формул, стилей и макросов не заявляется.
- Сняты прежние общие пределы списка партий/движений; доступны полностью проданные серии.
- Telegram принимает только разрешённый чат: отчёты, остатки, заказы, важные события и кнопки;
  OneDrive поддерживает delta и возобновляемую загрузку. Проверка локальная протокольная.
- Задания выполняются без BrowserWindow; обычный запуск открывает существующий процесс.
  Это сеанс пользователя, системной службы до входа Windows нет.
- Штатная Windows-сборка проходит все gates, MSI собирается с ICE и мастером; ограничение
  минимальной Windows записано в NSIS и фактический MSI. CI расширен, удалённо не запускался.

Подробные причины, код и регрессии: [FIXED_ISSUES.md](FIXED_ISSUES.md).
Текущий реестр: [ISSUE_LEDGER.json](ISSUE_LEDGER.json). Все остающиеся пункты:
[REMAINING_ISSUES.md](REMAINING_ISSUES.md). Выполненные проверки: [TEST_RESULTS.md](TEST_RESULTS.md).

## Артефакты окончательного кандидата

${signatures.map(r=>`- [${path.basename(r.file)}](<${r.file.replaceAll('\\','/')}>) — ${r.bytes} байт; SHA-256 \`${r.sha256}\`; Authenticode **${r.signature}**.`).join('\n')}

Выходные каталоги: \`${paths.exe}\` и \`${paths.msi}\`. Старый release и установленная программа
сохранены. [Пакетная проверка](evidence/package-verification-results.json) сравнила ${pkg.compiledFilesMatch}
скомпилированных файлов и ${pkg.documentsMatch} bundled документов; smoke запуск EXE/Portable подтвердил
создание временной БД. MSI: Dialog=${msi.hasDialogTable}, проверка минимальной ОС=${msi.minimumWindowsConditionVerified}.
Чтение MSI и ICE не заменяют установку, обновление и удаление.

## Незакрытые условия

Функционально остаются: полный Excel roundtrip/recalculation, SCM до входа Windows,
MSI desktop checkbox/локализации, адресные складские ячейки и публичный входящий REST server.
Внешняя доставка не гарантирует exactly-once; пределы обработки и памяти явно сохранены.
Не проверены живые аккаунты и доставка, чистые Win10/11, старый→новый install/upgrade/uninstall,
перезагрузка/выход/сон, физические устройства, power loss/soak и зелёный remote CI.
Все новые файлы выпуска **не подписаны**. Эти пункты не объявлены закрытыми за счёт mock-тестов.

## Основание и независимость

Прочитан входной набор ${initial.length} файлов/материалов, извлечены 256 не зелёных строк/заголовков
и 25 исторических тестовых отказов. Дубли объединены по причине и namespace отчёта, исторические
ограничения не принимаются за текущие ошибки автоматически. Это не означает визуальный просмотр
каждого старого бинарного screenshot или исполнение каждой статической функции.

Повторная проверка включает 11 исходных independent probes, 9000 случайных складских операций,
20280 входов действий, 40000 выражений и 3600 мутированных файлов без новых проблем в этих
прогонах. Независимый reviewer подтвердил аварийные/штатные границы restore и resumable rollback
после исправлений. Процент покрытия каждой функции не выводится из числа тестов; managed
Codex Security scan в этом прогоне не завершался.

Технические контракты сверены с первичными источниками:
[Electron Windows support](https://www.electronjs.org/blog/windows-7-to-8-1-deprecation-notice),
[Windows10 MSI VersionNT](https://learn.microsoft.com/en-us/troubleshoot/windows-client/application-management/versionnt-value-for-windows-10-server),
[Graph upload](https://learn.microsoft.com/en-us/graph/api/driveitem-createuploadsession?view=graph-rest-1.0),
[Graph delta](https://learn.microsoft.com/en-us/graph/api/driveitem-delta?view=graph-rest-1.0),
[Telegram Bot API](https://core.telegram.org/bots/api).

**Решение:** пригодно для контролируемого локального пилота с резервной копией и указанными
ограничениями. Доказательств для обещания «все требования закрыты / готово на 100%» пока нет.
`);
const sourceFiles=['src','scripts','build'].flatMap(folder=>fs.readdirSync(folder,{recursive:true}).map(file=>path.join(folder,file)).filter(file=>fs.statSync(file).isFile())).concat(['package.json','package-lock.json','electron-builder.cjs','eslint.config.mjs']);
const hashes=sourceFiles.map(file=>({file,sha256:createHash('sha256').update(fs.readFileSync(file)).digest('hex')}));
write('evidence/final-source-hashes.json',JSON.stringify(hashes,null,2));
write('evidence/button-crawl-summary.json',JSON.stringify(crawlSummary,null,2));
console.log(JSON.stringify({score:total,unit:tests,packagedUi:ui.stats.expected,fixedGroups:fixed.length,revalidatedGroups:preserved.length,remainingGroups:remaining.length,crawl:crawlCounts}));
