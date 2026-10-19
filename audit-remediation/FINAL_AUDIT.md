# Повторный аудит после исправлений

**Оценка готовности: 85/100. Полное выполнение всех требований не достигнуто.**
Окончательный кандидат StoreFlow0.3.0 прошёл 984/984 unit/integration и
88/88 Electron E2E на свежем упакованном EXE. Подтверждённые дефекты
сохранности переноса/restore, ограниченного regex, XML и штатной сборки исправлены.
Для общего коммерческого выпуска отсутствуют чистая установочная приёмка и подлинная подпись;
есть перечисленные ниже функциональные пробелы.

Дата: 2026-10-16T20:22:05.903Z. Объект — текущее незакоммиченное рабочее дерево, а не чистый HEAD/удалённая ветка.
Оригинальный AUDIT_READINESS_REPORT.md давал 80/100 по другим весам; прямое «+5 баллов»
сравнение было бы некорректным. Ниже применены именно веса из текущего пользовательского задания.

## Оценка по заданной шкале

| Категория | Максимум | Получено | Основание снижения |
|---|---:|---:|---|
| Работоспособность функций | 30 | 27 | Покрыты локальный учёт и новые пользовательские сценарии; остаются M01/M02/M03/M04/M14 и live-приёмка. |
| Надёжность и отсутствие ошибок | 20 | 18 | 984 tests, I/O/crash recovery, fuzz и нагрузка; нет power-loss/длительного soak/реального reboot. |
| Качество кода и архитектуры | 10 | 8 | Typecheck/lint, ограниченный IPC, локальные durable manifests, provider registry; крупный main и дополнительные feature-гaps остаются. |
| Интерфейс и удобство использования | 10 | 9 | 88 Electron сценариев, доступное состояние, hotkeys, range/sheets/error states; реальный screen reader не запускался. |
| Безопасность и сохранность данных | 10 | 9 | Role checks, fail-closed auth, restore crash fix, source protection, regex timeout, неизменность пользовательских хешей; полного security scan нет. |
| Установка и совместимость | 10 | 5 | Свежие EXE/Portable/MSI, ICE, реальный локальный запуск и пакетная проверка; без подписи, чистых Win10/11 и install/upgrade/uninstall. |
| Автоматические тесты и покрытие сценариев | 10 | 9 | 984 unit, 88 packaged E2E, 11 independent probes, четыре fuzz-прогона, load/benchmark; remote CI/live/hardware не выполнены. |
| **Итого** | **100** | **85** | Экспертная оценка подтверждённого объёма, не процент строк/функций кода. |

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

- [StoreFlow-Setup-0.3.0.exe](<C:/Users/artik/AppData/Local/Temp/StoreFlow-remediation-20261016-230229-final/StoreFlow-Setup-0.3.0.exe>) — 121173949 байт; SHA-256 `97604CBDF8B39CEDD9E98707B9E74461285947EE098DF54496495466EF5041CC`; Authenticode **NotSigned**.
- [StoreFlow-Portable-0.3.0.exe](<C:/Users/artik/AppData/Local/Temp/StoreFlow-remediation-20261016-230229-final/StoreFlow-Portable-0.3.0.exe>) — 121036529 байт; SHA-256 `C638951014F0A548C99B931FD9602D3D5F12ACD0D67B6D1181E98FD741D6E38E`; Authenticode **NotSigned**.
- [StoreFlow Business Manager.exe](<C:/Users/artik/AppData/Local/Temp/StoreFlow-remediation-20261016-230229-final/win-unpacked/StoreFlow Business Manager.exe>) — 246306304 байт; SHA-256 `2397F002BAFEEFE9504EFA01104EE8985073B4A056C6512A9826E8DF3B1449F8`; Authenticode **NotSigned**.
- [StoreFlow Business Manager 0.3.0.msi](<C:/Users/artik/AppData/Local/Temp/StoreFlow-remediation-20261016-230229-msi-final/StoreFlow Business Manager 0.3.0.msi>) — 135475200 байт; SHA-256 `60D66A633D69B9A3CC46A14D4DC4572198C95B2C0D6AEC3FA3F49534754A3F27`; Authenticode **NotSigned**.

Выходные каталоги: `C:\Users\artik\AppData\Local\Temp\StoreFlow-remediation-20261016-230229-final` и `C:\Users\artik\AppData\Local\Temp\StoreFlow-remediation-20261016-230229-msi-final`. Старый release и установленная программа
сохранены. [Пакетная проверка](evidence/package-verification-results.json) сравнила 129
скомпилированных файлов и 20 bundled документов; smoke запуск EXE/Portable подтвердил
создание временной БД. MSI: Dialog=true, проверка минимальной ОС=true.
Чтение MSI и ICE не заменяют установку, обновление и удаление.

## Незакрытые условия

Функционально остаются: полный Excel roundtrip/recalculation, SCM до входа Windows,
MSI desktop checkbox/локализации, адресные складские ячейки и публичный входящий REST server.
Внешняя доставка не гарантирует exactly-once; пределы обработки и памяти явно сохранены.
Не проверены живые аккаунты и доставка, чистые Win10/11, старый→новый install/upgrade/uninstall,
перезагрузка/выход/сон, физические устройства, power loss/soak и зелёный remote CI.
Все новые файлы выпуска **не подписаны**. Эти пункты не объявлены закрытыми за счёт mock-тестов.

## Основание и независимость

Прочитан входной набор 478 файлов/материалов, извлечены 256 не зелёных строк/заголовков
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

