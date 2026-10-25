# Приёмка первого объёма T1–T3

| ID | Требование | Доказательство | Текущий статус |
|---|---|---|---|
| S0 | Выбрать готовую раннюю-close сборку, сохранив профили/историю | selection-applied.txt, launcher-main/example-check | PASS |
| T1.1 | Актуальный server-side plan, явные store IDs, точный SKU, целые pcs | trade-next.test.ts: stale/mapping/fractional/catalog | PASS unit; targeted UI PASS |
| T1.2 | Черновики durable/private, без движений и повторного создания | unit owner/data+stock/reopen/demo; UI draft→restart | PASS |
| T1.3 | Отдельный явный post всего комплекта, прежний Ledger/партии/себестоимость | unit post/transit/idempotency; UI actual snapshot | PASS |
| T1.4 | Второй отказ откатывает первый документ; резервы и повреждённый payload блокируют post | unit rollback/reservation/hash/cancel/confirmation | PASS |
| T1.5 | Main/worker authority, current principal and both capabilities | scoped handlers/epoch gates, permissions suite | PASS static/unit и full dev UI |
| T2.1 | incoming−received; обе границы дат включены, overdue/later не покрывают | unit known 2/7/7 and dates; UI calculation | PASS |
| T2.2 | Качество данных и полный числовой XLSX | unit quality/date/over-receipt; UI output3 rows | PASS |
| T2.3 | Старый flat incoming и старый SFTSESSION v1 | legacy tests/schema; recovery metadata UI | PASS |
| T3.1 | XYZ по месячным наблюдениям, minimum3, no class for all-zero | known X/Y/Z vectors, CV0/16.33/141.42 | PASS |
| T3.2 | Seasonal indices ≥24 consecutive, gap refusal | known1.8462/0.9231, gap/short history | PASS |
| T3.3 | Network сначала складывает месячные векторы | opposite store vectors → networkX, storeZ | PASS |
| T3.4 | Полный numeric export, source-independent session/recovery | UI manual restore without XLSX, abrupt kill restore | PASS targeted UI |
| L1 | Новые labels/error/model по ru/uk/en | locales/error-i18n, UI en/uk | PASS |
| G1 | Схема11 с pre-migration backup, old data preserved | synthetic Database v10→v11 | PASS |
| G2 | Code/docs/package совпадают с frozen source | strict-package.json | PASS480 source/160 compiled/29 docs |
| G3 | Full UI dev/package и native close | ui-dev/ui-packaged/native-close | PASS: dev180; packaged178+2 dev-only skip; native3/3 |
| G4 | Staged work, HEAD, protected data/old artifacts/bot | boundary-before-ui.json; final AFTER | PASS final AFTER; staged patch неизменен, неожиданных изменений0 |
| G5 | Обратимость source delta и snapshot | patch-verification.json, VERIFIED.json | PASS26 changed/10 added/0 removed |

Таблица описывает выбранный первый объём. Много отдельных партий, прогноз с трендом, общая оптимизация закупок/перемещений и инфраструктурная приёмка не включены в эти PASS.
