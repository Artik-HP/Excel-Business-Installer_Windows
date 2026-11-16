// Кнопка «Полностью завершить StoreFlow» (действие backgroundQuit): приложение должно закрыться само, а
// база — остаться целой (журнал WAL сброшен). Запускается отдельная копия на временных данных; чужие
// процессы StoreFlow не затрагиваются (ожидается выход только запущенного здесь процесса).
// Запуск: node audit-evidence/20261018-claude-audit/quit-probe.mjs
import { _electron } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-quit-"));
const env = { ...process.env, STOREFLOW_TEST_DATA: dir };
delete env.ELECTRON_RUN_AS_NODE;
delete env.STOREFLOW_PACKAGED_EXE;
const app = await _electron.launch({ args: ["."], env });
const page = await app.firstWindow();
await page.getByRole("heading", { name: "Главная", exact: true }).waitFor({ timeout: 20000 });
const child = app.process();
const exited = new Promise((resolve) => child.once("exit", (code, signal) => resolve({ code, signal })));
// данные, которые должны пережить закрытие
await page.evaluate(async () => {
  const store = await window.storeflow.call("storeSave", { name: "Проверка закрытия", address: "", contact: "", active: true });
  const p = await window.storeflow.call("productSave", { sku: "Q-1", name: "Закрытие", cost: 100, price: 200 });
  await window.storeflow.call("post", { id: crypto.randomUUID(), kind: "receipt", store: store.id, lines: [{ product: p.id, qty: 3000 }] });
});
const started = Date.now();
await page.evaluate(() => window.storeflow.call("backgroundQuit", {})).catch(() => {});
const outcome = await Promise.race([exited, new Promise((r) => setTimeout(() => r("TIMEOUT"), 40000))]);
console.log("итог закрытия:", JSON.stringify(outcome), `за ${((Date.now() - started) / 1000).toFixed(1)} с`);
let ok = outcome !== "TIMEOUT" && outcome.code === 0;
// база после закрытия
const file = path.join(dir, "storeflow.sqlite");
const wal = fs.existsSync(file + "-wal") ? fs.statSync(file + "-wal").size : 0;
console.log("файл базы:", fs.existsSync(file), "размер WAL после закрытия:", wal);
const db = new DatabaseSync(file, { readOnly: true });
const row = db.prepare("SELECT (SELECT COUNT(*) FROM products) p, (SELECT COUNT(*) FROM documents) d, (SELECT SUM(qty) FROM balances) q").get();
console.log("в базе:", JSON.stringify(row));
console.log("целостность:", JSON.stringify(db.prepare("PRAGMA integrity_check").get()));
db.close();
ok = ok && row.p === 1 && row.d === 1 && row.q === 3000;
try {
  if (outcome === "TIMEOUT") await app.close();
} catch {}
fs.rmSync(dir, { recursive: true, force: true });
console.log(ok ? "OK: приложение закрылось само, данные сохранены" : "ПРОВАЛ");
process.exit(ok ? 0 : 1);
