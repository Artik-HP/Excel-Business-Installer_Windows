# Независимые проверки кандидата

В рамках явно применённого workflow `codex-security:fix-finding` два read-only агента выполнили
независимое исследование границ и review кандидата. Репозиторий они не редактировали.

Первый reviewer проверил AUD-S01/S02/S03, UserStore ошибки чтения, regex и split publication.
Он подтвердил обход ограниченным `(a|aa){1000}$` для test/exec/replace и регрессию staging:
SQL table name/HTML title получали случайное имя временного файла. Оба замечания исправлены
в основном потоке, добавлены regression tests.

Второй reviewer воспроизвёл завершение процесса exit17 немедленно после staged→storeflow.sqlite,
подставив уже доверенный local run ID и синтетический файл KEEP. Он также воспроизвёл
невозобновляемый обычный rollback после восстановления одного из двух оригиналов.
После исправлений он повторил crash и rollback с пересозданием Service: KEEP сохранён,
импортированная queued backup не выполнилась, оба оригинала восстановились.

Повторный review нашёл штатную регрессию: отказ первого restore rename оставлял старую БД,
но отзывал её право rollback. После snapshot/условного возврата полномочий reviewer заново
проверил отказ первого и второго rename. В обоих случаях исходный run и локальное право
сохранились, настоящий rollback восстановил оригинал; exit17 продолжал безопасно отзывать
права импортированной БД. Оба независимых запуска завершились с кодом0.

Граница: эти проверки используют только одноразовые каталоги и инъекции I/O/exit, не реальные
данные. Reviewer не выполнял полный suite, Electron UI, аппаратный отказ питания или полный
managed Security scan. Полный suite/packaged E2E выполнены главным агентом и отражены отдельно.

Вспомогательные reproductions хранятся в managed temporary storage:
`C:/Users/artik/AppData/Local/Temp/codex-security-artifacts-04f9029a94f2ce4e05609dfe0528bae4b5dfe7cc61ab0833ea391464d304a44d/artifacts/`.
Окончательные автономные regression tests находятся в `test/remediation.test.ts` и
`test/ui/audit-permissions.spec.ts`.
