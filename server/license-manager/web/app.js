// Token lives only in this page's closure; never localStorage, cookies, URLs or exports.
(() => {
  let token = "", current = { items: [] };
  const $ = id => document.getElementById(id);
  const report = value => { $("message").textContent = value; };
  async function api(route, data) {
    const response = await fetch(route, { method: data ? "POST" : "GET", headers: { Authorization: "Bearer " + token, ...(data ? { "Content-Type": "application/json" } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) });
    const result = await response.json(); if (!response.ok) throw Error(result.error ?? "Ошибка запроса"); return result;
  }
  const handle = fn => async event => { event.preventDefault(); try { await fn(event); report("Операция завершена"); } catch (error) { report(error.message); } };
  const node = (tag, value) => { const el = document.createElement(tag); if (value) el.textContent = value; return el; };
  async function load() {
    const params = new URLSearchParams(new FormData($("filter"))); current = await api("/admin/licenses?" + params);
    $("count").textContent = `— активных клиентов: ${current.activeClients}`; $("licenses").replaceChildren();
    for (const license of current.items) {
      const article = node("article"), title = node("h3", `${license.owner} · ${license.plan} · ${license.status}`);
      article.append(title, node("p", `${license.id} · ${license.devices.length}/${license.seats} устройств · ${license.expiresAt ?? "бессрочно"}`));
      const act = (label, action, extra = () => ({})) => {
        const button = node("button", label); button.type = "button";
        button.addEventListener("click", handle(async () => { const value = extra(); if (value === null || !confirm(`Подтвердите: ${label}, ${license.owner}`)) return; await api("/admin/licenses/" + license.id, { action, ...value }); await load(); })); article.append(button);
      };
      act(license.revoked ? "Разрешить" : "Отозвать", license.revoked ? "enable" : "revoke");
      act("Сбросить активации", "reset");
      act("Продлить", "renew", () => { const value = prompt("Новая дата UTC, например 2027-12-31T23:59:59Z; пусто — бессрочно", license.expiresAt ?? ""); return value === null ? null : { expiresAt: value || null }; });
      act("Рабочие места", "policy", () => { const value = prompt("Лимит устройств", String(license.seats)); return value === null ? null : { seats: Number(value) }; });
      act("Назначить клиенту", "policy", () => { const owner = prompt("Имя клиента", license.owner); return owner === null ? null : { owner }; });
      act("Функции тарифа", "policy", () => { const value = prompt("Функции через запятую: all или stock,catalog,reports,assistant и другие capability StoreFlow", license.features.join(",")); return value === null ? null : { features: value.split(",").map(v => v.trim()).filter(Boolean) }; });
      act("Версии обновлений", "policy", () => { const maxVersion = prompt("Максимальная разрешённая версия X.Y.Z", license.maxVersion ?? ""); return maxVersion === null ? null : { maxVersion }; });
      for (const device of license.devices) {
        const row = node("p", `Устройство ${device.id} · ${device.activatedAt} `), button = node("button", "Освободить для переноса");
        button.addEventListener("click", handle(async () => { if (!confirm("Освободить это рабочее место? Старый сертификат действует максимум до конца офлайн-периода.")) return; await api("/admin/licenses/" + license.id, { action: "removeDevice", deviceId: device.id }); await load(); })); row.append(button); article.append(row);
      }
      $("licenses").append(article);
    }
  }
  $("login").addEventListener("submit", handle(async () => { token = $("token").value; $("token").value = ""; await load(); $("content").hidden = false; }));
  $("logout").addEventListener("click", () => { token = ""; $("token").value = ""; $("issued").value = ""; $("licenses").replaceChildren(); $("audit-output").textContent = ""; $("content").hidden = true; report("Вы вышли"); });
  $("create").addEventListener("submit", handle(async () => {
    const input = Object.fromEntries(new FormData($("create"))); input.seats = Number(input.seats);
    if (input.expiresAt) input.expiresAt = new Date(input.expiresAt).toISOString(); else if (["business", "enterprise", "internal"].includes(input.plan)) input.expiresAt = null; else delete input.expiresAt;
    if (!input.maxVersion) delete input.maxVersion;
    const result = await api("/admin/licenses", input); $("issued").value = result.key; await load();
  }));
  $("filter").addEventListener("submit", handle(load));
  $("audit").addEventListener("click", handle(async () => { $("audit-output").textContent = JSON.stringify(await api("/admin/audit"), null, 2); }));
  $("export").addEventListener("click", () => { const url = URL.createObjectURL(new Blob([JSON.stringify(current, null, 2)], { type: "application/json" })); const a = node("a"); a.href = url; a.download = "licenses.json"; a.click(); URL.revokeObjectURL(url); });
})();
