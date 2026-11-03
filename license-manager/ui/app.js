/* global window, document */
const root = document.getElementById("app");
const call = (action, input) => window.licenseManager.call(action, input);
const names = { trial: "Trial — 72 часа", monthly: "Monthly — 30 дней", quarterly: "Quarterly — 90 дней", annual: "Annual — 365 дней", lifetime: "Lifetime — бессрочно", custom: "Custom — свой срок" };
const statuses = { active: "Действует", expired: "Истекла", revoked: "Отмечена отозванной", replaced: "Заменена" };
let state, page = "home", busy = false, filters = {}, shown = 100;
function node(tag, text, className) { const el = document.createElement(tag); if (text !== undefined) el.textContent = String(text); if (className) el.className = className; return el; }
function button(text, title, fn) { const el = node("button", text); el.type = "button"; el.title = title; el.onclick = () => run(fn); return el; }
function field(label, type = "text", title = "") { const wrap = node("label", label), el = node(type === "textarea" ? "textarea" : "input"); if (type !== "textarea") el.type = type; el.title = title || label; wrap.append(el); return { wrap, el }; }
function select(label, values) { const wrap = node("label", label), el = node("select"); el.title = label; for (const [key, name] of Object.entries(values)) { const o = node("option", name); o.value = key; el.append(o); } wrap.append(el); return { wrap, el }; }
function message(text, error = false) { const el = document.getElementById("message"); if (el) { el.textContent = text; el.setAttribute("role", error ? "alert" : "status"); } }
async function run(fn) { if (busy) return; busy = true; for (const el of root.querySelectorAll("button")) el.disabled = true; try { await fn(); } catch (error) { message(error.message || "Не удалось выполнить действие", true); } finally { busy = false; for (const el of root.querySelectorAll("button")) el.disabled = false; } }
const date = value => value ? new Date(value).toLocaleString("ru-RU") : "Бессрочно";
const localDay = value => { if (!value) return ""; const d = new Date(value); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
async function refresh() { state = await call("state"); await render(); }
function passwordFields() { const a = field("Пароль резервной копии (не менее 12 символов)", "password"), b = field("Повторите пароль", "password"); a.el.minLength = b.el.minLength = 12; a.el.maxLength = b.el.maxLength = 200; a.el.autocomplete = b.el.autocomplete = "new-password"; return { a, b, value() { if (a.el.value !== b.el.value) throw Error("Пароли не совпадают"); return a.el.value; } }; }
async function restore(password) { const result = await call("restore", { password }); if (!result.cancelled) { await refresh(); message("Центр выпуска восстановлен. Проверьте издателя и список лицензий."); } }
async function render() {
  root.replaceChildren();
  if (!state.initialized || state.locked) {
    const gate = node("main", undefined, "gate"); gate.append(node("h1", "Excel Business License Manager"), node("p", state.locked ? "Разблокируйте административную программу." : "Создайте свой центр выпуска либо восстановите прежний из защищённой копии."));
    const msg = node("div"); msg.id = "message"; gate.append(msg);
    if (state.locked) { const pass = field("Пароль администратора", "password"); const form = node("form"); form.append(pass.wrap); const send = node("button", "Разблокировать"); send.title = "Пароль защищает доступ к административным функциям"; form.append(send); form.onsubmit = e => { e.preventDefault(); run(async () => { await call("unlock", { password: pass.el.value }); await refresh(); }); }; gate.append(form); }
    else {
      gate.append(button("Создать центр выпуска", "Создаёт новую пару Ed25519. Закрытый ключ шифруется средствами Windows", async () => { const r = await call("initialize"); if (!r.cancelled) await refresh(); }));
      const p = field("Пароль существующей резервной копии", "password"); gate.append(node("div", undefined, "card")); gate.lastChild.append(p.wrap, button("Восстановить центр из копии", "Выберите зашифрованный файл .sflmbackup и введите его пароль", () => restore(p.el.value)));
      gate.append(node("p", "Не создавайте новую пару вместо потерянной: прежние клиенты доверяют прежнему открытому ключу. Для них восстановите исходный центр.", "notice"));
    }
    root.append(gate); return;
  }
  const layout = node("div", undefined, "layout"), side = node("aside"), brand = node("div", "Excel Business", "brand"); brand.append(node("small", "LICENSE MANAGER · АДМИНИСТРАТОР")); side.append(brand);
  const nav = node("nav"); nav.setAttribute("aria-label", "Разделы License Manager");
  const sections = { home: "Главная панель", generate: "Генерация лицензий", licenses: "Все лицензии", clients: "Клиенты", history: "История операций", backups: "Резервные копии", security: "Настройки безопасности" };
  for (const [key, name] of Object.entries(sections)) { const b = button(name, "Открыть раздел «" + name + "»", async () => { page = key; await render(); }); if (page === key) b.setAttribute("aria-current", "page"); nav.append(b); }
  side.append(nav, node("div", "Издатель " + state.fingerprint.slice(0, 16), "issuer"));
  const main = node("main"); main.append(node("h1", sections[page])); const msg = node("div"); msg.id = "message"; msg.setAttribute("aria-live", "polite"); main.append(msg);
  layout.append(side, main); root.append(layout);
  if (state.matchesClientBuild === false) main.append(node("p", "Этот центр отличается от издателя текущей клиентской сборки. Экспортируйте открытый ключ и пересоберите клиент либо восстановите правильный центр из копии.", "notice warn"));
  if (page === "home") {
    main.append(node("p", "Выпускайте подписанные лицензии без сервера и подключения к интернету.", "muted"));
    const stats = node("div", undefined, "stats"); for (const [label, value] of [["Лицензий выпущено", state.stats.issued], ["Клиентов", state.stats.clients], ["Действующих по сроку", state.stats.active]]) { const card = node("div", label, "card"); card.append(node("span", value, "number")); stats.append(card); } main.append(stats);
    main.append(node("div", "После выдачи передайте клиенту код целиком. Для привязки попросите идентификатор установки из «Лицензия и активация» StoreFlow. Устройство не обращается к этому генератору при обычной работе.", "notice"));
    main.append(button("Выпустить первую лицензию", "Открывает форму выдачи", async () => { page = "generate"; await render(); }), node("p", "Офлайн-режим не сообщает о фактических активациях и не обеспечивает удалённый отзыв. Число мест без привязки — условие договора, а не глобальный счётчик устройств.", "help"));
  } else if (page === "generate") {
    const form = node("form", undefined, "grid"), owner = field("Клиент или организация"), plan = select("Тип лицензии", names), end = field("Окончание Custom", "datetime-local"), seats = field("Допустимое число мест (учётное)", "number"), count = field("Количество лицензий", "number"), device = field("Идентификатор установки — необязательно"), note = field("Комментарий", "textarea");
    owner.el.required = true; owner.el.maxLength = 200; seats.el.min = count.el.min = "1"; seats.el.max = "10000"; count.el.max = "500"; seats.el.value = count.el.value = "1"; device.el.maxLength = 36; note.el.maxLength = 2000; plan.el.value = "annual";
    const toggle = () => { end.wrap.hidden = plan.el.value !== "custom"; end.el.required = plan.el.value === "custom"; }; plan.el.onchange = toggle; toggle();
    for (const f of [owner, plan, end, seats, count, device, note]) form.append(f.wrap);
    const info = node("p", "Без идентификатора код переносим между установками. Для одного конкретного рабочего места вставьте UUID из окна клиента. Копирование всех лицензионных данных администратором компьютера невозможно полностью исключить.", "notice wide"); form.append(info);
    const submit = node("button", "Создать лицензии"); submit.title = "Подписывает лицензии закрытым ключом и атомарно сохраняет выдачу и историю"; form.append(submit);
    form.onsubmit = e => { e.preventDefault(); run(async () => { const rows = await call("issue", { owner: owner.el.value, plan: plan.el.value, expiresAt: end.el.value ? new Date(end.el.value).toISOString() : undefined, seats: Number(seats.el.value), count: Number(count.el.value), deviceId: device.el.value, comment: note.el.value }); page = "licenses"; filters = { search: rows[0].owner }; await refresh(); message("Создано лицензий: " + rows.length + ". Кнопка «Копировать код» передаёт клиенту всю подпись."); }); }; main.append(form);
  } else if (page === "licenses") {
    const search = field("Поиск: клиент, ключ, ID или комментарий"), status = select("Статус", { all: "Все статусы", ...statuses }), plan = select("Тип", { all: "Все типы", ...names }), from = field("Выданы с", "date"), to = field("Выданы по", "date"); search.el.value = filters.search || ""; status.el.value = filters.status || "all"; plan.el.value = filters.plan || "all";
    from.el.value = localDay(filters.from); to.el.value = localDay(filters.to); const toolbar = node("form", undefined, "toolbar"); toolbar.append(search.wrap, status.wrap, plan.wrap, from.wrap, to.wrap); const submit = node("button", "Найти"); submit.title = "Фильтрует локальную базу, включая полный код лицензии"; toolbar.append(submit);
    toolbar.onsubmit = e => { e.preventDefault(); run(async () => { filters = { search: search.el.value, status: status.el.value, plan: plan.el.value, ...(from.el.value ? { from: new Date(from.el.value + "T00:00:00").toISOString() } : {}), ...(to.el.value ? { to: new Date(to.el.value + "T23:59:59.999").toISOString() } : {}) }; shown = 100; await render(); }); }; main.append(toolbar);
    main.append(button("Экспорт CSV", "Сохраняет отфильтрованные лицензии вместе с кодами. Храните файл в защищённом месте", async () => { const r = await call("csvExport", filters); if (!r.cancelled) message("CSV сохранён: " + r.file); }));
    const rows = [], first = await call("list", filters); rows.push(...first.items); for (let offset = 100; offset < Math.min(shown, first.total); offset += 100) rows.push(...(await call("list", { ...filters, offset })).items);
    main.append(node("p", "Показаны " + rows.length + " из " + first.total + ". Активации офлайн не наблюдаются.", "help"));
    const wrap = node("div", undefined, "table-wrap"), table = node("table"), head = node("tr"); for (const s of ["Клиент / ID", "Тип и места", "Срок", "Статус", "Действия"]) head.append(node("th", s)); const thead = node("thead"); thead.append(head); table.append(thead); const body = node("tbody");
    for (const row of rows) {
      const tr = node("tr"), who = node("td", row.owner); who.append(node("div", row.id, "help"), node("div", row.comment, "help")); tr.append(who, node("td", names[row.plan] + " · " + row.seats), node("td", date(row.expiresAt)), node("td", statuses[row.status])); const actions = node("td");
      actions.append(button("Копировать код", "Копирует полный подписанный код без закрытого ключа", async () => { await call("copy", { id: row.id }); message("Код скопирован."); }), button("Продлить / комментарий", "Открывает форму изменения; новый код нужно передать клиенту", () => editDialog(row)), button("Создать замену", "Атомарно выпускает новую лицензию и помечает прежнюю заменённой; старый офлайн-код не отзывается удалённо", async () => { const r = await call("replace", { id: row.id }); if (!r.cancelled) { await refresh(); message("Замена выпущена. Передайте новый код клиенту."); } }), button(row.revoked ? "Разрешить" : "Отметить отозванной", "Меняет административную отметку. Офлайн-клиент не получает удалённого отзыва", async () => { const r = await call("edit", { id: row.id, action: row.revoked ? "enable" : "revoke" }); if (!r.cancelled) await refresh(); })); tr.append(actions); body.append(tr);
    }
    table.append(body); wrap.append(table); main.append(wrap); if (!rows.length) main.append(node("p", "Лицензии не найдены. Измените фильтры или создайте новую лицензию.", "empty"));
    if (shown < first.total) main.append(button("Показать ещё 100", "Показывает следующую страницу, не изменяя базу", async () => { shown += 100; await render(); }));
  } else if (page === "clients") {
    const items = await call("clients"); const list = node("div", undefined, "grid"); for (const client of items) { const card = node("section", undefined, "card"); card.append(node("h2", client.name), node("p", "Выдано: " + client.issued + ". Действующих по сроку: " + client.active), button("Лицензии клиента", "Открывает список с фильтром по имени", async () => { filters = { search: client.name }; page = "licenses"; await render(); })); list.append(card); } main.append(list); if (!items.length) main.append(node("p", "Клиенты появятся после первой выдачи.", "empty"));
  } else if (page === "history") {
    main.append(node("p", "Последние 2000 событий. Полная история остаётся в базе и защищённой копии. Фактические офлайн-активации неизвестны генератору.", "help"));
    const table = node("table"), body = node("tbody"); for (const row of await call("history")) { const tr = node("tr"); tr.append(node("td", date(row.at)), node("td", row.action), node("td", row.licenseId || "Центр выпуска")); body.append(tr); } table.append(body); const wrap = node("div", undefined, "table-wrap"); wrap.append(table); main.append(wrap);
  } else if (page === "backups") {
    main.append(node("p", "Копия содержит административную базу и закрытый ключ. Она шифруется AES-256-GCM с паролем. Храните копию отдельно от компьютера, пароль — отдельно от копии.", "notice"));
    const p = passwordFields(), card = node("section", undefined, "card"); card.append(node("h2", "Создать защищённую копию"), p.a.wrap, p.b.wrap, button("Сохранить резервную копию", "Выберите файл .sflmbackup. Без пароля восстановить ключ невозможно", async () => { const r = await call("backup", { password: p.value() }); if (!r.cancelled) { p.a.el.value = p.b.el.value = ""; message("Защищённая копия сохранена: " + r.file); } })); main.append(card);
    const restorePass = field("Пароль восстанавливаемой копии", "password"), restoreCard = node("section", undefined, "card"); restoreCard.append(node("h2", "Восстановить центр выпуска"), restorePass.wrap, button("Выбрать и восстановить копию", "Проверяет пароль, подписи и содержимое до атомарной замены. Сохраняет точку возврата действующего центра", () => restore(restorePass.el.value))); main.append(restoreCard);
  } else if (page === "security") {
    main.append(node("p", "Закрытый ключ и коды шифруются средствами Windows. Не копируйте одну licenses.sqlite на другой компьютер: для переноса используйте защищённую резервную копию.", "notice"));
    main.append(node("h2", "Издатель клиентских лицензий"), node("p", state.fingerprint, "fingerprint"), button("Экспортировать открытый ключ", "Публичный JSON можно включать в клиентскую сборку. Закрытого ключа в нём нет", async () => { const r = await call("publicExport"); if (!r.cancelled) message("Открытый ключ сохранён: " + r.file); }));
    const pass = passwordFields(), card = node("section", undefined, "card"); card.append(node("h2", "Пароль административной программы"), pass.a.wrap, pass.b.wrap, button("Установить пароль", "После установки пароль понадобится при следующем запуске и после блокировки", async () => { await call("password", { password: pass.value() }); await refresh(); message("Пароль установлен."); })); main.append(card);
    main.append(button("Заблокировать программу", "Скрывает базу и запрещает административные операции до ввода пароля", async () => { await call("lock"); await refresh(); }), node("p", state.directory, "help"), button("Открыть папку данных", "Открывает только папку License Manager, без доступа к рабочей базе StoreFlow", () => call("openDirectory")), button("Инструкция администратора", "Открывает встроенную инструкцию по выдаче, переносу и восстановлению", () => call("guide")));
  }
}
async function editDialog(row) {
  const modal = node("dialog"), form = node("form"), heading = node("h2", "Лицензия: " + row.owner), end = field("Новое окончание", "datetime-local"), forever = field("Бессрочная лицензия", "checkbox"), comment = field("Комментарий", "textarea"); comment.el.value = row.comment; comment.el.maxLength = 2000;
  forever.el.checked = !row.expiresAt; end.el.disabled = forever.el.checked;
  if (row.expiresAt) { const d = new Date(row.expiresAt); end.el.value = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); }
  forever.el.onchange = () => { end.el.disabled = forever.el.checked; };
  form.append(forever.wrap);
  modal.append(heading, form); form.append(end.wrap, comment.wrap, button("Сохранить комментарий", "Изменяет только административный комментарий", async () => { const r = await call("edit", { id: row.id, action: "comment", comment: comment.el.value }); if (!r.cancelled) { modal.close(); await refresh(); } }), button("Продлить и выпустить новый код", "Подписывает новый срок. Прежний код клиента не обновляется автоматически", async () => { const r = await call("edit", { id: row.id, action: "renew", expiresAt: forever.el.checked ? null : new Date(end.el.value).toISOString() }); if (!r.cancelled) { modal.close(); await refresh(); message("Срок изменён. Передайте клиенту обновлённый код."); } }), button("Отмена", "Закрывает форму без изменений", async () => { modal.close(); modal.remove(); })); root.append(modal); modal.showModal();
}
const initial = node("main", undefined, "gate");
initial.append(node("h1", "Excel Business License Manager"), node("p", "Загрузка защищённого профиля. При ошибке закройте программу, сохраните весь каталог данных и используйте защищённую резервную копию; не удаляйте SQLite или Local State по отдельности.", "help"));
const initialMessage = node("div"); initialMessage.id = "message"; initial.append(initialMessage); root.append(initial);
void run(refresh);
