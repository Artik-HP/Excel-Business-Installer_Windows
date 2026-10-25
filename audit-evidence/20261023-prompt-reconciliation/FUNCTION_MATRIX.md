# Исполнение R0–R12

23.10.2026. PASS относится только к явно указанному уровню. Конфигурация F5 или .lnk не равна реальному UI-запуску.

| ID | Статус | Наблюдаемый результат | Доказательство |
| --- | --- | --- | --- |
| R0 | PASS | BASELINE: 2536 прежних файлов, 18 исходных документов/настроек и три .lnk; рабочая БД только metadata/hash. | BASELINE.json; originals; SHORTCUTS_BEFORE.json |
| R1 | PASS | Все семь исходных текстов прочитаны и зарегистрированы; 200 токенов ссылок классифицированы; все 22 конкретных абсолютных пути существуют. | SEVEN_PROMPTS.json; PATH_REFERENCES.json; REVIEW.md |
| R2 | PASS, исторический статус | Каждый старый scope сопоставлен с текущим кодом и handoff/матрицей завершённого этапа; прежние тесты не выданы за свежие. | REVIEW.md; prompts/storeflow/README.md |
| R3 | PASS | Один master-prompt, индекс; точное включение trade-workflow 120 строк и 31 общий длинный абзац учтены без повторной реализации. | DUPLICATES.json; master-prompt |
| R4 | PASS | Выбран и исполнен STOREFLOW_AUDIT_RECONCILIATION_PROMPT_2026-10-23.md; копия применённого текста сохранена. | PROMPT.md; FUNCTION_MATRIX.md |
| R5 | PASS | Корневой HANDOFF актуализирован, прежний сохранён побайтно; START_HERE/AGENTS указывают новый индекс. | originals/project; AFTER.json; STAGE_DELTA.patch |
| R6 | PASS по конфигурации | Обе .vscode-папки исправлены: Electron runtime/cwd/build task и отдельный dev-debug; Azure-ссылок нет. Интерактивный F5 NOT TESTED. | IDE_CHANGES.json; AFTER.json.ide |
| R7 | PASS по настройке ярлыка | Добавлен отдельный пункт Пуск «StoreFlow — локальная версия»; три прежних ярлыка неизменны. Новое окно не запускалось. | LOCAL_START_ENTRY.json; AFTER.json.shortcuts |
| R8 | PASS по реестру/политике | 75 исторических Temp-каталогов существуют и сохранены; новая политика не требует складывать туда StoreFlow. | EXTERNAL_RETENTION.json; EXTERNAL_RETENTION.md |
| R9 | PASS | Source snapshot включает 469 текущих файлов с untracked, Git bundle и tracked patch; профили/рабочие данные исключены. | MANIFEST.json; scripts/storeflow-source-snapshot.cjs |
| R10 | PASS | ZIP → извлечение → 469 hash; Git bundle → новый clone с локальным longpaths → overlay → 469 hash и точный tracked diff. | VERIFIED.json; GIT_RESTORE_VERIFICATION.json |
| R11 | PASS в scope | typecheck/lint, 35 launcher, main/example/selector Check, выбранный пакет; новые ссылки проверяются LINKS.json. Runtime не менялся. | VERIFICATION.md; LAUNCH_CHECKS.json; LINKS.json |
| R12 | PASS | 2529 прежних файлов неизменны, семь ожидаемых изменений в Git-root, четыре настройки родителя; ноль неожиданных изменений/пропаж. БД/профили/бот/CURRENT/пакет/HEAD сохранены. | AFTER.json; PATCH_VERIFICATION.json |
