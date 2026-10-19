// Проверка действий уровня main (недоступны через Service): пользователи, подключения, закрытие программы.
// Запуск: node audit-evidence/20261016-claude-verify/electron-probe.mjs
// Приложение запускается из исходников с одноразовой папкой данных (STOREFLOW_TEST_DATA); рабочая база не затрагивается.
import { _electron } from "@playwright/test";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const results = [];
async function check(action, title, fn) {
  try {
    await fn();
    results.push({ action, title, status: "PASS" });
  } catch (e) {
    results.push({ action, title, status: "FAIL", detail: String(e?.message ?? e).slice(0, 300) });
  }
}
const ok = (cond, message) => {
  if (!cond) throw new Error(message);
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-eprobe-"));
const authHeaders = [];
const server = http.createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  authHeaders.push(req.headers.authorization ?? null);
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(req.method === "POST" ? { ok: true } : [{ SKU: "007", Name: "Чай" }]));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}/api/`;

const env = { ...process.env, STOREFLOW_TEST_DATA: dir };
delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({ args: ["."], env });
const closed = new Promise((resolve) => app.on("close", resolve));
try {
  const page = await app.firstWindow();
  await page.getByRole("heading", { name: "Главная", exact: true }).waitFor({ timeout: 20000 });
  // ok — удался ли сам вызов; для login результат (data.ok) говорит об успешности входа.
  const call = (action, input = {}) =>
    page.evaluate(
      async ([a, i]) => {
        try {
          return { ok: true, data: await window.storeflow.call(a, i) };
        } catch (e) {
          return { ok: false, error: String(e?.message ?? e) };
        }
      },
      [action, input],
    );

  // ---------- подключения ----------
  let conn;
  await check("connectionSave", "REST-подключение сохраняется и появляется в списке", async () => {
    const saved = await call("connectionSave", { name: "Проверочный REST", provider: "rest", baseUrl: base });
    ok(saved.ok && saved.data.id, "не сохранено: " + JSON.stringify(saved).slice(0, 200));
    conn = saved.data;
    const list = await call("connectionList");
    const item = list.data.items.find((c) => c.id === conn.id);
    ok(item && item.name === "Проверочный REST" && item.connected === false && item.hasSecret === false, "запись в списке: " + JSON.stringify(item));
  });
  await check("connectionSecret", "секрет принимается: подключение «подключено», секрет не виден нигде открытым текстом", async () => {
    const r = await call("connectionSecret", { id: conn.id, value: "private-probe-token" });
    ok(r.ok, "секрет не принят: " + r.error);
    const item = r.data.items.find((c) => c.id === conn.id);
    ok(item.connected === true && item.hasSecret === true, "флаги после секрета: " + JSON.stringify(item));
    ok(!JSON.stringify(r.data).includes("private-probe-token"), "секрет вернулся в ответе");
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      if (fs.statSync(p).isFile()) ok(!fs.readFileSync(p).includes("private-probe-token"), "секрет лежит открытым текстом в файле " + f);
    }
  });
  await check("connectionInspect", "просмотр ресурса идёт с Bearer-токеном и возвращает запись", async () => {
    const r = await call("connectionInspect", { id: conn.id, resource: "data" });
    ok(r.ok && r.data.length === 1 && r.data[0].id === "data", "просмотр: " + JSON.stringify(r).slice(0, 200));
    ok(authHeaders.at(-1) === "Bearer private-probe-token", "заголовок Authorization: " + authHeaders.at(-1));
  });
  await check("connectionDisconnect", "отключение стирает секрет: флаги сброшены, запрос уходит без Authorization, настройки остаются", async () => {
    const r = await call("connectionDisconnect", { id: conn.id });
    ok(r.ok, "отключение: " + r.error);
    const item = r.data.items.find((c) => c.id === conn.id);
    ok(item && item.connected === false && item.hasSecret === false, "флаги после отключения: " + JSON.stringify(item));
    const inspect = await call("connectionInspect", { id: conn.id, resource: "data" });
    ok(inspect.ok && authHeaders.at(-1) === null, "после отключения заголовок Authorization всё ещё уходит: " + authHeaders.at(-1));
  });
  await check("connectionAuthorize", "для REST вход по OAuth отклоняется понятным текстом", async () => {
    const r = await call("connectionAuthorize", { id: conn.id });
    ok(!r.ok && /Bearer API-токен/.test(r.error), "ожидался отказ про Bearer: " + JSON.stringify(r).slice(0, 200));
  });

  // ---------- пользователи ----------
  let owner, seller;
  await check("userCreate", "первый пользователь становится владельцем, защита включается, выдаётся код восстановления", async () => {
    const r = await call("userCreate", { name: "Владелец", pin: "123456", role: "seller" });
    ok(r.ok, "не создан: " + r.error);
    owner = r.data.user;
    ok(owner.role === "owner", "первый пользователь не стал владельцем: " + owner.role);
    ok(typeof r.data.recoveryCode === "string" && r.data.recoveryCode.length >= 8, "код восстановления не выдан");
  });
  await check("userCreate", "второй пользователь создаётся с указанной ролью", async () => {
    const r = await call("userCreate", { name: "Продавец", pin: "654321", role: "seller" });
    ok(r.ok && r.data.user.role === "seller", "не создан: " + JSON.stringify(r).slice(0, 200));
    seller = r.data.user;
  });
  await check("userList", "в списке два пользователя; PIN, хеш и соль наружу не отдаются", async () => {
    const r = await call("userList");
    ok(r.ok && r.data.length === 2, "список: " + JSON.stringify(r).slice(0, 200));
    ok(!JSON.stringify(r.data).includes("654321") && !/hash|salt/i.test(JSON.stringify(r.data)), "в списке есть PIN, хеш или соль");
  });
  await check("userRemove", "удалённый продавец исчезает из списка и не может войти; владелец входит", async () => {
    const r = await call("userRemove", { id: seller.id });
    ok(r.ok, "удаление: " + r.error);
    const list = await call("userList");
    ok(list.data.length === 1 && list.data[0].role === "owner", "список после удаления: " + JSON.stringify(list.data).slice(0, 160));
    await call("logout");
    const denied = await call("login", { name: "Продавец", pin: "654321" });
    ok(denied.ok && denied.data.ok === false, "удалённый пользователь вошёл: " + JSON.stringify(denied).slice(0, 160));
    const own = await call("login", { name: "Владелец", pin: "123456" });
    ok(own.ok && own.data.ok === true, "владелец не вошёл: " + JSON.stringify(own).slice(0, 160));
  });
  await check("userRemove", "единственного владельца удалить нельзя, список не меняется", async () => {
    const r = await call("userRemove", { id: owner.id });
    ok(!r.ok && /единственного владельца/i.test(r.error), "ожидался отказ: " + JSON.stringify(r).slice(0, 200));
    ok((await call("userList")).data.length === 1, "владелец пропал из списка");
  });
  await check("userRemove", "неизвестный пользователь отклоняется", async () => {
    const r = await call("userRemove", { id: "00000000-0000-4000-8000-000000000000" });
    ok(!r.ok && /не найден/i.test(r.error), "ожидался отказ «не найден»: " + JSON.stringify(r).slice(0, 160));
  });
  await check("authAudit", "внутреннее действие журнала входа недоступно из окна", async () => {
    const r = await call("authAudit", { event: "login", name: "x" });
    ok(!r.ok && /Недопустимая операция/.test(r.error), "внутреннее действие выполнилось из окна: " + JSON.stringify(r).slice(0, 160));
  });

  // ---------- фон: закрытие программы ----------
  await check("backgroundQuit", "команда «Закрыть совсем» завершает процесс приложения", async () => {
    const r = await call("backgroundQuit");
    ok(r.ok, "команда отклонена: " + r.error);
    const outcome = await Promise.race([closed.then(() => "closed"), new Promise((res) => setTimeout(() => res("timeout"), 15000))]);
    ok(outcome === "closed", "приложение не закрылось за 15 с");
  });
} finally {
  await app.close().catch(() => {});
  server.close();
}
console.log(JSON.stringify({ summary: { pass: results.filter((r) => r.status === "PASS").length, fail: results.filter((r) => r.status === "FAIL").length, total: results.length }, results }, null, 1));
for (let i = 0; i < 20; i++) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
    break;
  } catch {
    await new Promise((r) => setTimeout(r, 500));
  }
}
