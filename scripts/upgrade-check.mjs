// Автоматическая часть проверки обновления (audit-evidence/20261026-v5-0-0/08-INSTALL-UPGRADE-PLAN.md, уровень А):
//   node scripts/upgrade-check.mjs --exe "<StoreFlow Business Manager.exe>" --profile <папка профиля> [--shot файл.png] [--use]
// Запускает собранную программу (win-unpacked) на копии профиля так же, как OPEN_STOREFLOW.ps1 (STOREFLOW_TEST_DATA + --verify),
// читает состояние через обычные действия окна (snapshot, dbInfo, integrityCheck) и закрывает программу.
// С --use дополнительно: принимает перемещение «в пути» и делает круг «предпросмотр → проведение → отмена» умного перемещения;
// это меняет профиль, поэтому используйте копию. Результат — JSON в stdout; код 1, если проверка не прошла.
import { _electron } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

const args = process.argv.slice(2);
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
const exe = value("--exe"),
  profile = value("--profile"),
  shot = value("--shot");
if (!exe || !profile) {
  console.error('Использование: node scripts/upgrade-check.mjs --exe "<EXE>" --profile <папка> [--shot файл.png] [--use]');
  process.exit(2);
}
if (!fs.existsSync(exe)) throw new Error("Нет файла программы: " + exe);

const env = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined));
delete env.ELECTRON_RUN_AS_NODE;
env.STOREFLOW_TEST_DATA = path.resolve(profile);
const result = { exe, profile: path.resolve(profile), startedAt: new Date().toISOString(), problems: [], pageErrors: [], consoleErrors: [] };
const problem = (text) => result.problems.push(text);

const app = await _electron.launch({ executablePath: exe, args: ["--verify"], env });
try {
  const page = await app.firstWindow();
  page.on("pageerror", (e) => result.pageErrors.push(String(e.message ?? e)));
  page.on("console", (m) => m.type() === "error" && result.consoleErrors.push(m.text().slice(0, 300)));
  await page.getByRole("heading", { name: "Главная", exact: true }).waitFor({ timeout: 60_000 });
  result.windowTitle = await page.title();
  const call = (action, input = {}) => page.evaluate(([a, i]) => window.storeflow.call(a, i), [action, input]);

  const snap = await call("snapshot");
  const positive = snap.balances.filter((b) => b.qty > 0);
  result.version = snap.brand.version;
  result.state = {
    stores: snap.stores.length,
    products: snap.productCount,
    positions: snap.balances.length,
    positionsWithStock: positive.length,
    stockQty: snap.balances.reduce((n, b) => n + b.qty, 0),
    stockValue: snap.balances.reduce((n, b) => n + b.value, 0),
    documents: snap.documentTotal,
    transit: snap.transitTotal,
    transitDocuments: snap.documents.filter((d) => d.status === "transit").map((d) => d.id),
  };
  result.db = await call("dbInfo");
  result.integrity = await call("integrityCheck");
  if (!result.integrity.ok) problem("integrityCheck: " + result.integrity.issues.join("; "));
  if (result.db.version !== result.db.latest) problem(`схема ${result.db.version}, ожидалась ${result.db.latest}`);

  if (args.includes("--use")) {
    const use = (result.use = {});
    const stock = async () =>
      JSON.stringify((await call("snapshot")).balances.filter((b) => b.qty > 0 || b.value > 0).map((b) => [b.store, b.product, b.qty, b.value]).sort());
    // 1) приём перемещения «в пути» (функция 0.4.x)
    const transit = (await call("snapshot")).documents.find((d) => d.status === "transit" && d.kind === "transfer");
    if (transit) {
      const before = (await call("snapshot")).balances.filter((b) => b.store === transit.target).reduce((n, b) => n + b.qty, 0);
      await call("receiveTransfer", { id: transit.id });
      const after = await call("snapshot");
      const received = after.balances.filter((b) => b.store === transit.target).reduce((n, b) => n + b.qty, 0);
      use.receiveTransfer = { document: transit.id, targetStockBefore: before, targetStockAfter: received, grew: received > before, transitLeft: after.transitTotal };
      if (!(received > before)) problem("приём перемещения «в пути» не увеличил остаток получателя");
    } else use.receiveTransfer = "нет перемещения в пути";
    // 2) умное перемещение: предпросмотр не меняет данные, проведение меняет, отмена возвращает
    const spec = {
      name: "Проверка обновления",
      sources: { mode: "all" },
      filter: { type: "cond", field: "Остаток", op: "gt", value: "8" },
      strategy: { preset: "lowestSales" },
      constraints: { keepMin: 3000 },
    };
    const s0 = await stock();
    const documents0 = (await call("snapshot")).documentTotal;
    const plan = await call("smartMovePreview", { spec });
    use.preview = { ok: plan.ok, lines: plan.lines.length, problems: plan.problems, unchanged: (await stock()) === s0 };
    if (!plan.ok || !plan.lines.length) problem("предпросмотр умного перемещения: " + (plan.problems.join("; ") || "нет строк"));
    if (!use.preview.unchanged) problem("предпросмотр изменил остатки");
    const run = await call("smartMovePost", { id: randomUUID(), spec, hash: plan.hash, origin: "manual", confirm: true });
    const s1 = await stock();
    use.post = { documents: run.summary.documents, lines: run.summary.lines, changedStock: s1 !== s0 };
    if (s1 === s0) problem("проведение не изменило остатки");
    const history = await call("smartMoveRuns", { limit: 5 });
    use.history = history.map((h) => ({ id: h.id.slice(0, 8), status: h.status }));
    const reverted = await call("smartMoveRevert", { run: run.id, confirm: true });
    const s2 = await stock();
    use.revert = { status: reverted.status, stockRestored: s2 === s0, extraDocuments: (await call("snapshot")).documentTotal - documents0 };
    if (s2 !== s0) problem("после отмены остатки не вернулись к исходным");
    // 3) сравнение магазинов и итоги
    const compare = await call("storeCompare", {});
    use.storeCompare = { rows: compare.length, positions: compare.reduce((n, r) => n + r.positions, 0) };
  }
  if (shot) {
    fs.mkdirSync(path.dirname(path.resolve(shot)), { recursive: true });
    await page.screenshot({ path: shot });
    result.screenshot = path.resolve(shot);
  }
  if (result.pageErrors.length) problem("ошибки страницы: " + result.pageErrors.length);
} catch (e) {
  problem("сбой проверки: " + (e instanceof Error ? e.message : String(e)));
} finally {
  await app.close().catch(() => undefined);
}
result.finishedAt = new Date().toISOString();
result.ok = result.problems.length === 0;
console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
