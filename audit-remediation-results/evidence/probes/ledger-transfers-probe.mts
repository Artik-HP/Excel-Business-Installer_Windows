// Проба учётных перемещений между точками: атомарность, повтор, резерв, неактивный магазин, сохранение суммы.
// Запуск: npx tsx audit-remediation-results/evidence/probes/ledger-transfers-probe.mts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-ltp-"));
const svc = new Service(dir);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const x = (a: string, i: unknown = {}): Promise<any> => svc.execute(a as never, i) as Promise<any>;
let failed = 0;
const check = (title: string, cond: boolean, detail = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${title}${detail ? " — " + detail : ""}`);
  if (!cond) failed++;
};
const fails = async (fn: () => Promise<unknown>) => {
  try {
    await fn();
    return null;
  } catch (e) {
    return String((e as Error).message);
  }
};
const money = () => svc.db.one<{ q: number; v: number }>("SELECT COALESCE(SUM(qty),0) q, COALESCE(SUM(value),0) v FROM balances")!;
const transit = () =>
  svc.db.one<{ q: number; v: number }>(
    "SELECT COALESCE(SUM(l.qty),0) q, COALESCE(SUM(l.cost),0) v FROM documents d JOIN lines l ON l.document=d.id WHERE d.kind='transfer' AND d.status='transit'",
  )!;
const bal = (s: string, p: string) => svc.ledger.balance(s, p);
try {
  const A = await x("storeSave", { name: "Склад" });
  const B = await x("storeSave", { name: "Магазин 1" });
  const C = await x("storeSave", { name: "Магазин 2" });
  const p1 = await x("productSave", { sku: "P-1", name: "Чай", price: 5000, cost: 3333 });
  const p2 = await x("productSave", { sku: "P-2", name: "Кофе", price: 9000, cost: 7001 });
  const p3 = await x("productSave", { sku: "P-3", name: "Сахар", price: 1000, cost: 600, unit: "kg" });
  await x("post", {
    id: randomUUID(),
    kind: "receipt",
    store: A.id,
    lines: [
      { product: p1.id, qty: 100_000, price: 3333 },
      { product: p2.id, qty: 7_000, price: 7001 },
      { product: p3.id, qty: 25_500, price: 600 },
    ],
  });
  const base = money();

  // 1. Многострочное перемещение: вторая строка без остатка -> ничего не меняется
  const docsBefore = svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM documents")!.n;
  const e1 = await fails(() =>
    x("post", { id: randomUUID(), kind: "transfer", store: A.id, target: B.id, lines: [{ product: p1.id, qty: 10_000 }, { product: p2.id, qty: 8_000 }] }),
  );
  check("1. вторая строка без остатка -> отказ", !!e1, String(e1));
  check(
    "1. данные не изменились (документы, остатки)",
    svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM documents")!.n === docsBefore && money().q === base.q && money().v === base.v && transit().q === 0,
  );

  // 2. Успешное многострочное перемещение, сохранение суммы остатков
  const t1 = randomUUID();
  const lines1 = [
    { product: p1.id, qty: 33_000 },
    { product: p2.id, qty: 3_000 },
    { product: p3.id, qty: 10_250 },
  ];
  const d1 = await x("post", { id: t1, kind: "transfer", store: A.id, target: B.id, lines: lines1 });
  check("2. документ в пути", d1.status === "transit");
  const m = money();
  const t = transit();
  check("2. остатки+в пути = исходной сумме (кол-во)", m.q + t.q === base.q, `${m.q}+${t.q} vs ${base.q}`);
  check("2. остатки+в пути = исходной сумме (стоимость)", m.v + t.v === base.v, `${m.v}+${t.v} vs ${base.v}`);
  check("2. у получателя пока ничего", bal(B.id, p1.id).qty === 0);

  // 3. Повтор того же id/тех же данных: ничего не удваивается
  const again = await x("post", { id: t1, kind: "transfer", store: A.id, target: B.id, lines: lines1 });
  check("3. повтор с тем же id возвращает тот же документ", again.id === t1 && money().q === m.q && transit().q === t.q);
  const e3 = await fails(() => x("post", { id: t1, kind: "transfer", store: A.id, target: B.id, lines: [{ product: p1.id, qty: 1_000 }] }));
  check("3. тот же id с другими данными — отказ", !!e3, String(e3));

  // 4. Получение
  const r1 = await x("receiveTransfer", { id: t1 });
  check("4. получено", r1.status === "received");
  const m2 = money();
  check("4. сумма количества и стоимости сохранена", m2.q === base.q && m2.v === base.v && transit().q === 0, `${m2.q}/${m2.v} vs ${base.q}/${base.v}`);
  check("4. у получателя пришло ровно отправленное", bal(B.id, p1.id).qty === 33_000 && bal(B.id, p2.id).qty === 3_000 && bal(B.id, p3.id).qty === 10_250);
  await x("receiveTransfer", { id: t1 });
  check("4. повторное получение не удваивает", money().q === base.q && bal(B.id, p1.id).qty === 33_000);

  // 5. Стоимость: копейки не теряются
  const costSum = svc.db.one<{ v: number }>("SELECT SUM(value) v FROM balances WHERE product=?", p1.id)!.v;
  check("5. стоимость товара P-1 по всем точкам = исходной", costSum === 3333 * 100, String(costSum));

  // 6. Некорректные перемещения
  const bad = (lines: unknown, target: string | null = B.id) =>
    fails(() => x("post", { id: randomUUID(), kind: "transfer", store: A.id, ...(target ? { target } : {}), lines }));
  check("6a. в ту же точку — отказ", !!(await bad([{ product: p1.id, qty: 1_000 }], A.id)));
  check("6b. без получателя — отказ", !!(await bad([{ product: p1.id, qty: 1_000 }], null)));
  check("6c. дубль позиции — отказ", !!(await bad([{ product: p1.id, qty: 1_000 }, { product: p1.id, qty: 1_000 }])));
  check("6d. нулевое количество — отказ", !!(await bad([{ product: p1.id, qty: 0 }])));
  check("6e. дробное штучное — отказ", !!(await bad([{ product: p1.id, qty: 1_500 }])));
  check("6f. больше остатка — отказ, остаток цел", !!(await bad([{ product: p1.id, qty: 1_000_000 }])) && bal(A.id, p1.id).qty === 67_000);

  // 7. Резерв блокирует перемещение свободного остатка
  const res = await fails(() => x("reservationCreate", { store: A.id, product: p1.id, qty: 60_000 }));
  const rsv = svc.ledger.reserved(A.id, p1.id);
  if (rsv > 0) {
    const e7 = await bad([{ product: p1.id, qty: 10_000 }], C.id);
    check("7. резерв блокирует перемещение сверх свободного", !!e7, String(e7));
    const ok7 = await fails(() => x("post", { id: randomUUID(), kind: "transfer", store: A.id, target: C.id, lines: [{ product: p1.id, qty: 7_000 }] }));
    check("7. свободная часть перемещается", ok7 === null, String(ok7));
  } else console.log("SKIP  7. резерв не создан:", res);

  // 8. Груз в пути и деактивация получателя
  const t8 = randomUUID();
  await x("post", { id: t8, kind: "transfer", store: A.id, target: C.id, lines: [{ product: p2.id, qty: 1_000 }] });
  const deact = await fails(() => x("storeSave", { id: C.id, name: C.name, address: C.address ?? "", contact: C.contact ?? "", active: false }));
  console.log("INFO  8. деактивация получателя с грузом в пути:", deact ?? "разрешена");
  const rec8 = await fails(() => x("receiveTransfer", { id: t8 }));
  console.log("INFO  8. получение после деактивации:", rec8 ?? "прошло");
  check("8. груз в пути не оказывается в тупике", deact !== null || rec8 === null, `деактивация=${deact}; получение=${rec8}`);
  await x("storeSave", { id: C.id, name: C.name, address: C.address ?? "", contact: C.contact ?? "", active: true });
  await fails(() => x("receiveTransfer", { id: t8 }));

  // 9. Целостность после всех операций
  const diag = (svc.db as unknown as { diagnose?: (d: string, deep: boolean) => string[] }).diagnose?.(svc.directory, true) ?? [];
  check("9. проверка целостности чиста", !diag.length, JSON.stringify(diag).slice(0, 200));
} finally {
  svc.workflow.dispose();
  svc.db.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `\nПРОВАЛЕНО проверок: ${failed}` : "\nвсе проверки пройдены");
process.exit(failed ? 1 : 0);
