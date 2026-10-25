# Self-review окончательного изменения

Проверены цепочки renderer/preload/main/worker/core/storage/new process. Ручной dirty не меняется от auto ACK; ключ снимка включает UI draft и структуру, core revision сверяется. Очередь одна, retry ограничен, выключение не воскресает из failed in-flight. Непринятая/старая реакция не меняет более новую работу.

Quit забирает live draft до shutdown, повторные запросы объединяются; выход/lock отменяют старый выбор. У unmounted экземпляра нет последующих запросов удаления/замены от имени нового пользователя. После готовности renderer ввод блокируется, main не принимает новые действия во время drain. Ошибка/отмена сохраняет работу; явный discard очищает только выбранный recovery. Отмена файлового диалога при замене не очищает её раньше успешного результата.

Core principal/capability обязательны только в доверенном контексте; renderer не передаёт owner/path/mode. Auth epoch проверен на реальной очереди worker. Уже принятая запись завершается в старом пространстве, ответ после смены authority отвергается. Import не восстанавливает document.path и Apply/caches. После await restore проверяет неизменность Service mode/db до регистрации.

Хранилище serial, точный quota reservation до записи, новые immutable поколения появляются только после sync/close/rename; до этого temp не индексируется. Прежние поколения не удаляются перед публикацией. Очистка ограничена private-root/строгими именами, symlink/junction/hardlink отвергаются. EEXIST не даёт владения temp — исходный красный сценарий сохранён и исправление проверено.

Прежние ENOENT/grouped/native-type/formula/device-name ограничения v1 проверены регрессией; не выдаются за новые исправления. Общий Modal получил stopPropagation для nested cancel и необязательный disabled-close; для остальных экранов значение по умолчанию сохраняет поведение. Точный whitelist Bridge расширен одним callback, filesystem/raw IPC/node не раскрыты.

1635 unit/integration; dev UI 165/165; финальный EXE 163 PASS, 2 skip. Полный build:win PASS. 154 compiled и все 27 поставляемых документов сверены с frozen source, включая COMMERCIAL_PLAN; внешний README точный. Дополнительно: 3 настоящие Excel-книги, реальный kill до публикации, 50k round-trip, проверка frozen source/package/docs и delta forward/reverse. Границы — VERIFICATION.md/REMAINING.md. Это self-review текущего этапа, не отдельный полный security-аудит всего продукта.

