// F128 (проход 2): аварийное завершение программы посреди проведения документов. Приложение (настоящий Electron) запускается на
// временной папке данных, в окне идёт непрерывная серия продаж, процесс жёстко убивается (taskkill /T /F только своего дерева
// процессов по PID этого запуска) в случайный момент. Затем приложение запускается снова на той же папке, и проверяется:
//   1) оно открывается (восстановление журнала SQLite выполняется само), встроенная проверка целостности `integrityCheck` — ok;
//   2) подтверждённые до убийства продажи не потеряны (число документов не меньше числа подтверждений, полученных окном);
//   3) каждая продажа применена целиком: остаток товара = начальный остаток − число документов продаж (нет документа без движения
//      и движения без документа), сумма документов = сумма строк.
// ЧЕСТНЫЙ ПРЕДЕЛ: это убийство процесса, а не отключение питания. Операционная система сохраняет записанное в кэш, поэтому проверяется
// атомарность транзакций и восстановление после гибели процесса, но не долговечность при потере питания (fsync) — для неё нужен стенд.
import { _electron } from "@playwright/test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const ROUNDS = Number(process.env.ROUNDS ?? 10);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-crash-"));
const baseEnv = { ...process.env, STOREFLOW_TEST_DATA: dir };
delete baseEnv.ELECTRON_RUN_AS_NODE;
const INITIAL = 100_000_000; // тысячные доли: 100 000 шт — серия продаж не упирается в остаток раньше остановки
let failures = 0;
const fail = (msg) => {
  failures++;
  console.log("  ПРОБЛЕМА: " + msg);
};

async function start() {
  const app = await _electron.launch({ args: ["."], env: baseEnv, cwd: root });
  const page = await app.firstWindow();
  await page.getByRole("heading", { name: "Главная", exact: true }).waitFor({ timeout: 30000 });
  return { app, page };
}
const call = (page, action, input) => page.evaluate(([a, i]) => window.storeflow.call(a, i), [action, input]);

// --- подготовка
let { app, page } = await start();
const store = await call(page, "storeSave", { name: "Центр", address: "", contact: "", active: true });
const product = await call(page, "productSave", { sku: "T-1", name: "Чай", cost: 1000, price: 2000, minimum: 0 });
await call(page, "post", { id: crypto.randomUUID(), kind: "receipt", store: store.id, lines: [{ product: product.id, qty: INITIAL }], created: "2026-10-18T07:00:00.000Z" });
let lastKnownSales = 0;

let vacuous = 0;
for (let round = 1; round <= ROUNDS; round++) {
  // серия продаж по одной штуке, не дожидаясь её окончания
  await page.evaluate(
    ([s, p]) => {
      window.__acked = 0;
      window.__running = true;
      window.__error = "";
      void (async () => {
        for (let i = 0; i < 1000000; i++) {
          try {
            await window.storeflow.call("post", { id: crypto.randomUUID(), kind: "sale", store: s, lines: [{ product: p, qty: 1000 }] });
            window.__acked++;
          } catch (e) {
            window.__error = String(e && e.message);
            break;
          }
        }
        window.__running = false;
      })();
    },
    [store.id, product.id],
  );
  const delay = 200 + Math.floor(Math.random() * 1300);
  await new Promise((r) => setTimeout(r, delay));
  let acked = 0;
  let running = false;
  let loopError = "";
  try {
    ({ acked, running, loopError } = await page.evaluate(() => ({ acked: window.__acked, running: window.__running, loopError: window.__error })));
  } catch {
    /* окно могло не ответить */
  }
  const pid = app.process().pid;
  execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
  await new Promise((r) => setTimeout(r, 700));
  // повторный запуск и проверки
  ({ app, page } = await start());
  const report = await call(page, "integrityCheck", {});
  const stock = await call(page, "availability", { store: store.id, product: product.id });
  const row = Array.isArray(stock) ? stock[0] : stock;
  const total = await page.evaluate(async () => {
    const snap = await window.storeflow.call("snapshot", { documentLimit: 50 });
    return snap.documentTotal;
  });
  // документов продаж = всего документов − 1 приход (период не ограничен)
  const salesCount = total - 1;
  const expectedQty = INITIAL - salesCount * 1000;
  const gained = salesCount - lastKnownSales;
  const live = running && acked > 0; // серия шла в момент остановки; иначе раунд пустой
  if (!live) vacuous++;
  console.log(
    `раунд ${round}: убит через ${delay} мс; серия ${live ? "ещё шла" : "НЕ шла (" + (loopError || "нет ответа") + ")"}; подтверждено окном ${acked}; добавилось продаж ${gained} (в пути при остановке: ${gained - acked}); всего продаж ${salesCount}; остаток ${row?.qty / 1000}; целостность ${report.ok ? "ok" : "ПРОВАЛ"}`,
  );
  if (!report.ok) fail("встроенная проверка целостности: " + JSON.stringify(report.issues).slice(0, 300));
  if (gained < acked) fail(`потеряны подтверждённые продажи: добавилось ${gained}, окну подтверждено ${acked}`);
  if (salesCount < lastKnownSales) fail(`число продаж уменьшилось: было ${lastKnownSales}, стало ${salesCount}`);
  if (row?.qty !== expectedQty) fail(`остаток ${row?.qty} не равен ожидаемому ${expectedQty} (начальный − продажи)`);
  lastKnownSales = Math.max(lastKnownSales, salesCount);
}
if (vacuous > ROUNDS * 0.2) fail(`слишком много «пустых» раундов (серия не шла в момент остановки): ${vacuous} из ${ROUNDS} — проверка недействительна`);
await app.close().catch(() => {});
fs.rmSync(dir, { recursive: true, force: true });
console.log(failures ? `\nИТОГ: проблем ${failures}` : `\nИТОГ: ${ROUNDS} аварийных остановок подряд, потерь и расхождений нет; всего продаж в конце ${lastKnownSales}; пустых раундов ${vacuous}`);
process.exit(failures ? 1 : 0);
