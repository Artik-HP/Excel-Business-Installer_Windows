# Матрица раннего закрытия

| ID | Требование | Наблюдаемая приёмка | Статус |
|---|---|---|---|
| Q01 | Доказать потерю сообщения на текущем коде | prepare до dom-ready, reply отсутствует, warning спустя 20 секунд | PASS: REPRODUCTION_BEFORE.json |
| Q02 | Дождаться реальной регистрации guard | cold probe: ready → prepare → reply true → will-quit, без warning | PASS: fixed.json |
| Q03 | Не дублировать подготовку | повторный close и двойная доставка token дают один reply | PASS dev targeted/full и packaged |
| Q04 | Не обходить сохранение при настоящем зависании | JS задержан 25 с; предупреждение появляется примерно через 20 с, send/reply 0 | PASS dev targeted/full и packaged |
| Q05 | Сохранить recovery/dirty/cancel/retry/lock/crash/background | Полный dev и packaged UI, включая весь trade-recovery.spec.ts | PASS dev175, packaged173 + 2 dev-only skip |
| Q06 | Согласовать исходники и новый Windows payload | pipeline, 157 compiled-файлов, 28 docs including COMMERCIAL_PLAN, внешний README, 6 hashes | PASS |
| Q07 | Проверить холодное закрытие нового EXE средствами Windows | 3 собственных процесса, WM_CLOSE, exit 0 без timeout и оставшихся детей | PASS: native-close.json |
| Q08 | Защитить рабочие данные и пользовательские процессы | metadata/hash AppData, CURRENT/main/example, старый EXE/ASAR, bot106, PID24300 | PASS: AFTER.json |
| Q09 | Сохранить обратимость dirty-изменения | source-before469/final470, restore, forward/reverse delta с hash всех файлов | PASS |
| Q10 | Актуализировать продолжение | root HANDOFF/START_HERE/master/index, originals, новый отчёт, HANDOFF и REMAINING | PASS |

Это матрица выбранного runtime-дефекта. Контракты S01–S16/A1–A24/W1–W14 сохранены и покрываются существующей регрессией, но не объявляются новой реализацией всех бизнес-направлений.
