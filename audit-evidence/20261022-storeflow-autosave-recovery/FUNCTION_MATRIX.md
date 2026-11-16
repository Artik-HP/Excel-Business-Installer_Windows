# Приёмка A1–A24

Все строки относятся к окончательному коду. Источники доказательств — VERIFICATION.md, журналы и metadata. UI использует изолированные профили и управляемый выбор файлов; внешние аккаунты не проверялись.

| ID | Сценарий | Уровень и доказательство | Статус |
|---|---|---|---|
| A1 | Только draft при прежнем revision | core-dedup + UI restored settings | PASS |
| A2 | Debounce/max-wait, busy, один writer | trade-autosave.test.ts, UI normal close | PASS |
| A3 | Устаревший ACK и новые изменения | scheduler delayed ACK + manual dirty UI | PASS |
| A4 | Kill/new PID/нет источника | packaged abrupt-kill/relaunch + core round-trip | PASS |
| A5 | Авария до следующего checkpoint | UI crash-before-next-checkpoint | PASS |
| A6 | Прерванная публикация и отсутствие индекса | реальный fork kill/core-probes + commit-after-publication unit | PASS |
| A7 | Ошибки записи, старый файл и чужой temp | IO injection units + failed final checkpoint UI | PASS |
| A8 | Fallback и все поколения повреждены | core fallback + два UI сценария | PASS |
| A9 | Неизвестные/несогласованные контейнеры, index/temp | ручной v1 hostile-file units + indexless recovery unit | PASS |
| A10 | Позже/Escape/повтор/выбранное удаление | recovery UI + namespace deletion unit | PASS |
| A11 | Первый Save As после recovery | core document unset + packaged explicit new path | PASS |
| A12 | Save и более новый draft | manual saved/dirty UI + delayed ACK scheduler + guarded fingerprint cleanup | PASS |
| A13 | Save/discard/cancel и отмена native dialog | manual v1 UI + cancelled replacement + close repeats | PASS |
| A14 | Final quit, ошибка, нет ответа, повторный guard | normal/failure/crashed/20s timeout UI + lifecycle dedup units | PASS |
| A15 | Hide/show/full quit/new PID | backgroundQuit recovery UI, synthetic settings | PASS |
| A16 | Off/on и disabled dirty quit | toggle/cancelled save/discard UI + cancelled retry unit | PASS |
| A17 | Пользователи, права, lock и поздние ответы | core principal/capability, worker epoch probe, multi-user/lock UI | PASS |
| A18 | Demo/real и anonymous/protected | real demo settings UI + anonymous protected UI + core namespaces | PASS |
| A19 | Два поколения, три работы, TTL, staging quota | детерминированные store limit/expiry/quota units | PASS |
| A20 | Пути/URL/device names/links/foreign temp | v1 hostile names + recovery UUID/junction/hardlink units | PASS |
| A21 | 50k, undo/hidden, пять undo, неизменность | scale-native.json + small five-undo/dedup units | PASS |
| A22 | Рабочие изменения без старого Apply | core fresh session/no plan + UI procurement/export | PASS |
| A23 | RU/UK/EN, keyboard/1024px | translated controls/errors, nested Escape, focus/width screenshot, native timeout en | PASS |
| A24 | Ручной v1 и типизированный Excel-экспорт | старые session/trading tests + installed Excel3books | PASS |
