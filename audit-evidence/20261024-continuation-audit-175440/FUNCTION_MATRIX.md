# Матрица текущего аудита

| Область | Свежая проверка | Доказательство / текущий статус |
|---|---|---|
| Настройки интеграций: отказ quarantine | Два формата отвергнутого файла, EPERM только при сохранении оригинала, отсутствие последующей записи | red→green, integration-store-recovery.test.ts, мутация2 ожидаемых отказа |
| Настройки интеграций: совпавшее время | Две разные повреждённые версии и одна Date.now; обе сохраняются | red→green, тот же тест, мутация1 ожидаемый отказ |
| Прежние интеграции/Telegram/локализация | 29 integration +14 Telegram +13 i18n | green64 вместе с8 новыми |
| T1: целый комплект и физический stock | Архивирование второй target после draft, полный rollback; реактивация→post→retry; исходная книга прежняя | новый независимый тест PASS; прежние trade-next вошли в1731 |
| T2: календарь и агрегаты | Високосный год, граница года, дни переходов DST; independent store/network receipts/purchase | новые тесты PASS; прежние даты/over-receipt/session вошли в1731 |
| T3: независимые векторы | 60 месяцев в обратном порядке, network сумма=постоянный спрос; storeZ/networkX; формула не становится нулём | новые тесты PASS |
| T3: синтетическая нагрузка | 25000×60=1575000 ячеек, store25000/network5000 строк результата | load errors0/0,746/667мс; не весь maximum-space и не файловый roundtrip |
| Windows длинный TEMP | Один backup layout, temp name252 vs240 символов | длинный FAIL/короткий PASS; ограничение SQLite/среды, свой TEMP сокращён |
| Новый baseline и root итог | typecheck/lint/unit | PASS1731/114; первые3 исходных отказа сохранены |
| Чистый export dirty-source | SOURCE.zip freeze483, npm ci, gates, audit, build/licenses | PASS; omit-dev0 не покрывает Electron в EXE; полный audit3entries |
| Полный dev UI | Настоящий Electron,180 тестов,workers1 | PASS180; U04 first afterEach timeout, repeat5 и полный final PASS |
| NSIS/portable/MSI и packaged UI/smoke | Новый unsigned local bundle, без установки/публикации | PASS build/verify/strict;178+2dev-only skips;оба smoke PASS |
| Пользовательские данные/Git/выбранная сборка | metadata/hash и staged patch; прежние файлы/106 bot files | финальная граница PASS, unexpected0,данные/выбор/index прежние |
| TLS advisory поставляемого Electron | Версия44.7.0, официальный GHSA,net.fetch call sites | OPEN/обновление запрещено прямым заданием;предложен44.9.3,не установлен |

Это новые проверки текущего состояния, а не перенос исторических PASS. Прежние owner decisions и продуктовый backlog не изменяются.
