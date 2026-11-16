# Матрица повторной проверки

| ID | Сценарий | Доказательство | Статус |
|---|---|---|---|
| R1 | Принятый исходный код | 440 SHA-256 до правок; baseline.json | PASS |
| R2 | Ожидающая запись A → B → A | revert-before-fix.txt → revert-fixed-unit.txt | PASS |
| R3 | Возврат к A во время running B | новая unit-регрессия; итоговая очередь A/B/A | PASS |
| R4 | Возврат к running A, отмена лишнего B | новая unit-регрессия; одна публикация A | PASS |
| R5 | Возврат до/после ошибки B | две unit-регрессии; повторная публикация актуального A | PASS |
| R6 | Прежние debounce/max-wait/retry/off/ACK | 57 целевых unit и полный unit набор | PASS |
| R7 | Настройки 10 → 20 → 10, kill/new PID | красный прежний EXE; исправленный dev и новый EXE | PASS |
| R8 | Ручные сеансы и recovery | полный dev; весь packaged trading regression | PASS |
| R9 | Пакет, документы и frozen source | strict-package.json; package-verification.json | PASS |
| R10 | Обратимость контрольного ремонта | patch-verification.json; частная копия | PASS |
| R11 | Preview для пользователя | preview.json, отдельный профиль и синтетическая копия | PASS |
| R12 | Рабочая БД и установка | hash/metadata прежние; установщики не запускались | PASS |
