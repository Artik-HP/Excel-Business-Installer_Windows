// Числовая сверка: независимая модель складского учёта (целые копейки/тысячные доли, средневзвешенная
// себестоимость, округление «половина вверх») против того, что считает приложение: документы, строки,
// остатки, показатели главного экрана, отчёты и сравнение периодов. Модель написана заново по правилам из
// docs/ и AGENTS.md и не использует код приложения. Рабочая база не затрагивается (временная папка).
// Запуск: npx tsx audit-evidence/20261018-claude-audit/numeric-oracle.mts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");

// ---------- арифметика модели ----------
/** round-half-up(a*b/d) точно, через BigInt. */
const rhu = (a: number, b: number, d: number): number => Number((2n * BigInt(a) * BigInt(b) + BigInt(d)) / (2n * BigInt(d)));
const localDay = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

type Res = { title: string; ok: boolean; detail?: string };
const results: Res[] = [];
function check(title: string, cond: boolean, detail = "") {
  results.push({ title, ok: !!cond, detail });
  if (!cond) console.log(`FAIL  ${title}${detail ? " — " + detail : ""}`);
}
const eq = (title: string, actual: unknown, expected: unknown) =>
  check(title, JSON.stringify(actual) === JSON.stringify(expected), `получено ${JSON.stringify(actual)}, ожидалось ${JSON.stringify(expected)}`);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-oracle-"));
const svc = new Service(dir);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const x = (a: string, i: unknown = {}): Promise<any> => svc.execute(a as never, i) as Promise<any>;

// ---------- справочники ----------
const A = (await x("storeSave", { name: "Склад А" })).id as string;
const B = (await x("storeSave", { name: "Магазин Б" })).id as string;
type P = { id: string; sku: string; name: string; unit: string; category: string; price: number; cost: number; minimum: number };
const mk = async (sku: string, name: string, unit: string, category: string, price: number, cost: number, minimum: number): Promise<P> => {
  const p = await x("productSave", { sku, name, unit, category, price, cost, minimum });
  return { id: p.id, sku, name, unit, category, price, cost, minimum };
};
const P1 = await mk("P1", "Чашка", "pcs", "Посуда", 19990, 11000, 2000);
const P2 = await mk("P2", "Сыр", "kg", "Еда", 35050, 21000, 3000);
const P3 = await mk("P3", "Масло", "l", "Еда", 9999, 5001, 0);
const P4 = await mk("P4", "Скрепка", "pcs", "", 1, 1, 0);
const P5 = await mk("P5", "Нитка", "l", "Посуда", 3, 2, 0);
const P6 = await mk("P6", "Не продавали", "pcs", "Посуда", 500, 300, 5000);
const prod = new Map([P1, P2, P3, P4, P5, P6].map((p) => [p.id, p]));

// ---------- модель ----------
type Bal = { qty: number; value: number };
const bal = new Map<string, Bal>();
const key = (s: string, p: string) => s + "|" + p;
const get = (s: string, p: string): Bal => bal.get(key(s, p)) ?? { qty: 0, value: 0 };
type ML = { product: string; qty: number; amount: number; cost: number; discount: number };
type MD = { id: string; kind: string; store: string; created: string; total: number; cost: number; discount: number; lines: ML[]; status?: string; target?: string };
const docs: MD[] = [];

const D = (day: number, hour = 10) => new Date(Date.UTC(2026, 9, day, hour, 0, 0)).toISOString();

type InLine = { product: P; qty: number; price?: number; discount?: number };
async function post(kind: string, store: string, created: string, lines: InLine[], opts: { discount?: number; target?: string; note?: string } = {}) {
  const id = randomUUID();
  const payload = {
    id, kind, store, created,
    target: opts.target,
    discount: opts.discount ?? 0,
    note: opts.note ?? "",
    lines: lines.map((l) => ({ product: l.product.id, qty: l.qty, price: l.price, discount: l.discount ?? 0 })),
  };
  const doc = await x("post", payload);
  // --- модель ---
  const ml: (ML & { outgoing: boolean })[] = lines.map((l) => {
    const cur = get(store, l.product.id);
    const diff = kind === "adjustment" ? l.qty - cur.qty : l.qty;
    const outgoing = ["sale", "writeoff", "supplierReturn", "transfer"].includes(kind) || diff < 0;
    const quantity = kind === "adjustment" ? Math.abs(diff) : l.qty;
    const cost = outgoing ? (quantity === cur.qty ? cur.value : rhu(cur.value, quantity, cur.qty)) : rhu(l.price ?? l.product.cost, quantity, 1000);
    const gross = kind === "sale" ? rhu(l.price ?? l.product.price, l.qty, 1000) : 0;
    return { product: l.product.id, qty: quantity, amount: gross - (l.discount ?? 0), cost, discount: l.discount ?? 0, outgoing };
  });
  const subtotal = ml.reduce((s, l) => s + l.amount, 0);
  let prefix = 0;
  let assigned = 0;
  for (const l of ml) {
    prefix += l.amount;
    const cumulative = subtotal ? rhu(opts.discount ?? 0, prefix, subtotal) : 0;
    const share = cumulative - assigned;
    assigned = cumulative;
    l.amount -= share;
    l.discount += share;
  }
  const md: MD = {
    id, kind, store, created, target: opts.target,
    total: subtotal - (opts.discount ?? 0),
    cost: ml.reduce((s, l) => s + l.cost, 0),
    discount: ml.reduce((s, l) => s + l.discount, 0),
    lines: ml.map(({ outgoing: _o, ...rest }) => rest),
    status: kind === "transfer" ? "transit" : "posted",
  };
  for (const l of ml) {
    if (!l.qty) continue;
    const cur = get(store, l.product);
    bal.set(key(store, l.product), { qty: cur.qty + (l.outgoing ? -l.qty : l.qty), value: cur.value + (l.outgoing ? -l.cost : l.cost) });
  }
  docs.push(md);
  eq(`документ ${kind} ${created.slice(5, 10)}: итог`, { total: doc.total, cost: doc.cost, discount: doc.discount }, { total: md.total, cost: md.cost, discount: md.discount });
  return { id, doc, model: md };
}
async function checkLines(label: string, id: string, expected: ML[]) {
  const got = (await x("lines", { id })) as { product: string; qty: number; amount: number; cost: number; discount: number }[];
  const norm = (l: { product: string; qty: number; amount: number; cost: number; discount: number }) => ({ product: l.product, qty: l.qty, amount: l.amount, cost: l.cost, discount: l.discount });
  const sort = <T extends { product: string }>(a: T[]) => [...a].sort((p, q) => p.product.localeCompare(q.product));
  eq(`строки ${label}`, sort(got.map(norm)), sort(expected.filter((l) => l.qty).map(norm)));
}

// ---------- сценарий ----------
await post("receipt", A, D(1, 9), [{ product: P1, qty: 10_000, price: 11000 }]);
await post("receipt", A, D(1, 10), [{ product: P1, qty: 5_000, price: 13000 }]);
await post("receipt", A, D(1, 11), [
  { product: P2, qty: 12_345, price: 21000 },
  { product: P3, qty: 7_777, price: 5001 },
  { product: P4, qty: 1_000_000, price: 1 },
  { product: P5, qty: 20_000, price: 2 },
  { product: P6, qty: 100_000 },
]);
// P1: 15 шт., стоимость 110000+65000=175000 (эталон, посчитан вручную)
eq("эталон: остаток P1 после двух приходов", get(A, P1.id), { qty: 15_000, value: 175_000 });
eq("эталон: стоимость P2 = 21000 × 12,345 = 259245", get(A, P2.id).value, 259_245);

const s1 = await post("sale", A, D(2, 9), [{ product: P1, qty: 3_000, discount: 500 }]);
// Эталон: 3 × 199,90 = 59970; минус скидка 500 → 59470; себестоимость 175000 × 3/15 = 35000
eq("эталон: продажа 3 шт. P1 — сумма и себестоимость", { total: s1.doc.total, cost: s1.doc.cost, discount: s1.doc.discount }, { total: 59_470, cost: 35_000, discount: 500 });
await checkLines("продажи 1", s1.id, s1.model.lines);

const s2 = await post("sale", A, D(2, 12), [
  { product: P1, qty: 2_000 },
  { product: P2, qty: 1_500 },
  { product: P3, qty: 2_222 },
], { discount: 1234 });
await checkLines("продажи 2", s2.id, s2.model.lines);
check("сумма строк продажи 2 равна итогу документа", s2.model.lines.reduce((a, l) => a + l.amount, 0) === s2.doc.total);
check("скидка по строкам продажи 2 равна скидке документа", s2.model.lines.reduce((a, l) => a + l.discount, 0) === s2.doc.discount);

// Округление «половина вверх» и скидка по трём равным строкам: 100/100/100 со скидкой 100 → 67/66/67
const s3 = await post("sale", A, D(3, 9), [
  { product: P5, qty: 500, price: 3 },     // 0,5 × 0,03 = 1,5 → 2
  { product: P4, qty: 333_000 },           // 333 шт. по 0,01
  { product: P2, qty: 1, price: 35050 },   // 0,001 кг
], { discount: 3 });
await checkLines("продажи 3", s3.id, s3.model.lines);
eq("эталон: 0,5 л по 0,03 → 2 коп. (половина вверх)", rhu(3, 500, 1000), 2);

// Три равные строки со скидкой на документ
const q1 = await mk("Q1", "Равный 1", "pcs", "Тест", 100, 50, 0);
const q2 = await mk("Q2", "Равный 2", "pcs", "Тест", 100, 50, 0);
const q3 = await mk("Q3", "Равный 3", "pcs", "Тест", 100, 50, 0);
prod.set(q1.id, q1); prod.set(q2.id, q2); prod.set(q3.id, q3);
await post("receipt", A, D(3, 10), [{ product: q1, qty: 5_000 }, { product: q2, qty: 5_000 }, { product: q3, qty: 5_000 }]);
const eqSale = await post("sale", A, D(3, 11), [{ product: q1, qty: 1_000 }, { product: q2, qty: 1_000 }, { product: q3, qty: 1_000 }], { discount: 100 });
eq("эталон: скидка 100 на три строки по 100 → суммы 67/66/67", (await x("lines", { id: eqSale.id })).map((l: { amount: number }) => l.amount).sort(), [66, 67, 67]);
check("сумма трёх строк = 200", eqSale.doc.total === 200);

// Возвраты по частям: сумма возвратов должна точно сложиться в исходную строку
const lines2 = (await x("lines", { id: s2.id })) as { id: string; product: string; qty: number; amount: number; cost: number; discount: number }[];
const l2 = (p: P) => lines2.find((l) => l.product === p.id)!;
const ret1 = await x("returnSale", { id: randomUUID(), sale: s2.id, lines: [{ line: l2(P1).id, qty: 1_000 }, { line: l2(P2).id, qty: 500 }] });
const ret2 = await x("returnSale", { id: randomUUID(), sale: s2.id, lines: [{ line: l2(P1).id, qty: 1_000 }, { line: l2(P2).id, qty: 1_000 }, { line: l2(P3).id, qty: 2_222 }] });
const retLines = [...(await x("lines", { id: ret1.id })), ...(await x("lines", { id: ret2.id }))] as { product: string; amount: number; cost: number; discount: number; qty: number }[];
for (const p of [P1, P2, P3]) {
  const orig = l2(p);
  const back = retLines.filter((l) => l.product === p.id);
  eq(`полный возврат по частям (${p.sku}): количество`, back.reduce((a, l) => a + l.qty, 0), orig.qty);
  eq(`полный возврат по частям (${p.sku}): сумма`, back.reduce((a, l) => a + l.amount, 0), orig.amount);
  eq(`полный возврат по частям (${p.sku}): себестоимость`, back.reduce((a, l) => a + l.cost, 0), orig.cost);
  eq(`полный возврат по частям (${p.sku}): скидка`, back.reduce((a, l) => a + l.discount, 0), orig.discount);
}
eq("итог двух возвратов = итог продажи 2", ret1.total + ret2.total, s2.doc.total);
eq("себестоимость двух возвратов = себестоимость продажи 2", ret1.cost + ret2.cost, s2.doc.cost);
// модель: возврат возвращает остаток и стоимость по исходной себестоимости
for (const r of [ret1, ret2]) {
  docs.push({ id: r.id, kind: "return", store: A, created: r.created, total: r.total, cost: r.cost, discount: r.discount, lines: [], status: "posted" });
}
for (const l of retLines) {
  const cur = get(A, l.product);
  bal.set(key(A, l.product), { qty: cur.qty + l.qty, value: cur.value + l.cost });
}
// Возврат нельзя провести выше проданного, повторно и на несуществующую строку
let refused = 0;
for (const bad of [
  { id: randomUUID(), sale: s2.id, lines: [{ line: l2(P1).id, qty: 1_000 }] },
  { id: randomUUID(), sale: s2.id, lines: [{ line: randomUUID(), qty: 1_000 }] },
]) {
  try { await x("returnSale", bad); } catch { refused++; }
}
eq("лишний возврат и чужая строка отклоняются", refused, 2);

await post("writeoff", A, D(4, 9), [{ product: P1, qty: 1_000 }]);
await post("supplierReturn", A, D(4, 10), [{ product: P2, qty: 1_000 }]);
// инвентаризация: P3 → 10,000 л (прибавка по карточной себестоимости), P1 → ровно столько, сколько есть (ничего)
await post("adjustment", A, D(4, 11), [{ product: P3, qty: 10_000 }], { note: "пересчёт" });
await post("adjustment", A, D(4, 12), [{ product: P6, qty: 90_000 }], { note: "недостача" });
// перемещение A → B и его получение
const tr = await post("transfer", A, D(5, 9), [{ product: P1, qty: 2_000 }, { product: P4, qty: 100_000 }], { target: B });
await x("receiveTransfer", { id: tr.id });
for (const l of tr.model.lines) {
  const cur = get(B, l.product);
  bal.set(key(B, l.product), { qty: cur.qty + l.qty, value: cur.value + l.cost });
}
docs.find((d) => d.id === tr.id)!.status = "received";
await post("sale", B, D(5, 15), [{ product: P4, qty: 50_000 }, { product: P1, qty: 1_000, price: 17000 }]);
// дополнительная продажа в «вчера/сегодня» для проверки периодов
await post("sale", A, new Date().toISOString(), [{ product: P3, qty: 1_000 }]);

// ---------- остатки ----------
const snap = await x("snapshot", {});
const gotBal = new Map<string, { qty: number; value: number }>();
for (const b of snap.balances as { store: string; product: string; qty: number; value: number }[]) gotBal.set(key(b.store, b.product), { qty: b.qty, value: b.value });
for (const [k, v] of bal) {
  if (!v.qty && !v.value) continue;
  eq(`остаток ${k.slice(0, 4)}…/${prod.get(k.split("|")[1])!.sku}`, gotBal.get(k), v);
}
check("в снимке нет лишних строк остатков", [...gotBal].every(([k, v]) => !(v.qty || v.value) || bal.get(k)), "");
check("остатки и стоимость никогда не отрицательны", [...gotBal.values()].every((v) => v.qty >= 0 && v.value >= 0));
// закон сохранения стоимости: приходы − себестоимость выбытий + возвраты ± инвентаризация = сумма остатков
const valueNow = [...bal.values()].reduce((s, b) => s + b.value, 0);
eq("сумма стоимости остатков в приложении = в модели", [...gotBal.values()].reduce((s, b) => s + b.value, 0), valueNow);

// ---------- показатели главного экрана ----------
type Period = { store?: string; from?: string; to?: string };
function model(period: Period) {
  const inPeriod = docs.filter((d) => ["sale", "return"].includes(d.kind) && (!period.store || d.store === period.store) && (!period.from || d.created >= period.from) && (!period.to || d.created <= period.to));
  const sign = (d: MD) => (d.kind === "sale" ? 1 : -1);
  const revenue = inPeriod.reduce((s, d) => s + sign(d) * d.total, 0);
  const cost = inPeriod.reduce((s, d) => s + sign(d) * d.cost, 0);
  const sales = inPeriod.filter((d) => d.kind === "sale");
  const returns = inPeriod.filter((d) => d.kind === "return");
  const refunds = returns.reduce((s, d) => s + d.total, 0);
  const days = new Map<string, { revenue: number; profit: number }>();
  for (const d of inPeriod) {
    const e = days.get(localDay(d.created)) ?? { revenue: 0, profit: 0 };
    e.revenue += sign(d) * d.total;
    e.profit += sign(d) * (d.total - d.cost);
    days.set(localDay(d.created), e);
  }
  return {
    revenue,
    cost,
    grossProfit: revenue - cost,
    sales: sales.length,
    returns: returns.length,
    discounts: inPeriod.reduce((s, d) => s + sign(d) * d.discount, 0),
    refunds,
    average: sales.length ? Math.round((revenue + refunds) / sales.length) : 0,
    daily: [...days].sort((a, b) => a[0].localeCompare(b[0])).map(([day, v]) => ({ day, ...v })),
  };
}
// возвраты в модели не имеют строк — добавим для расчёта «топа» и категорий из фактических строк приложения
const periods: [string, Period][] = [
  ["за всё время", {}],
  ["склад А", { store: A }],
  ["магазин Б", { store: B }],
  ["2–3 октября", { from: D(2, 0), to: D(3, 23) }],
  ["только 5 октября", { from: D(5, 0), to: D(5, 23) }],
  ["пустой период", { from: "2025-01-01T00:00:00.000Z", to: "2025-01-02T00:00:00.000Z" }],
];
for (const [label, p] of periods) {
  const m = await x("snapshot", p).then((s: { metrics: Record<string, unknown> }) => s.metrics);
  const exp = model(p);
  for (const k of ["revenue", "cost", "grossProfit", "sales", "returns", "discounts", "refunds", "average"] as const)
    eq(`показатель «${k}» (${label})`, m[k], exp[k]);
  eq(`по дням (${label})`, (m.daily as { day: string; revenue: number; profit: number }[]).map((d) => ({ day: d.day, revenue: d.revenue, profit: d.profit })), exp.daily);
}
// остатки на главном экране
{
  const m = snap.metrics;
  const all = [...bal].filter(([, v]) => v.qty || v.value);
  eq("общее количество (в тысячных долях разных единиц)", m.inventory, all.reduce((s, [, v]) => s + v.qty, 0));
  eq("стоимость остатков", m.inventoryValue, all.reduce((s, [, v]) => s + v.value, 0));
  const lowModel = [...prod.values()].reduce((n, p) => n + [A, B].filter((s) => get(s, p.id).qty <= p.minimum).length, 0);
  eq("«мало товара» = пары точка/товар с остатком не выше минимума", m.low, lowModel);
  eq("товаров", m.products, prod.size);
  eq("точек", m.stores, 2);
  const byUnit = new Map<string, number>();
  for (const [k, v] of all) byUnit.set(prod.get(k.split("|")[1])!.unit, (byUnit.get(prod.get(k.split("|")[1])!.unit) ?? 0) + v.qty);
  const sortedUnits = (o: Record<string, number>) => Object.entries(o).sort(([p], [q]) => p.localeCompare(q));
  eq("остатки по единицам", sortedUnits(Object.fromEntries((m.inventoryByUnit as { unit: string; qty: number }[]).map((u) => [u.unit, u.qty]))), sortedUnits(Object.fromEntries(byUnit)));
}
// «топ товаров», «категории», «по точкам» — по строкам документов
{
  const m = (await x("snapshot", {})).metrics;
  const allLines = async () => {
    const out: { doc: MD; product: string; qty: number; amount: number }[] = [];
    for (const d of docs.filter((d) => ["sale", "return"].includes(d.kind))) {
      const ls = (await x("lines", { id: d.id })) as { product: string; qty: number; amount: number }[];
      for (const l of ls) out.push({ doc: d, product: l.product, qty: l.qty, amount: l.amount });
    }
    return out;
  };
  const ls = await allLines();
  const byProduct = new Map<string, { qty: number; revenue: number }>();
  const byCategory = new Map<string, number>();
  for (const l of ls) {
    const s = l.doc.kind === "sale" ? 1 : -1;
    const e = byProduct.get(l.product) ?? { qty: 0, revenue: 0 };
    e.qty += s * l.qty;
    e.revenue += s * l.amount;
    byProduct.set(l.product, e);
    const cat = prod.get(l.product)!.category || "—";
    byCategory.set(cat, (byCategory.get(cat) ?? 0) + s * l.amount);
  }
  // при равной выручке порядок не определён, поэтому сравниваем с устойчивой сортировкой по названию
  const stable = <T extends { name: string; revenue: number }>(rows: T[]) => [...rows].sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name));
  const top = stable([...byProduct].map(([id, v]) => ({ name: prod.get(id)!.name, ...v }))).slice(0, 10);
  const gotTop = (m.top as { name: string; qty: number; revenue: number }[]).map((t) => ({ name: t.name, qty: t.qty, revenue: t.revenue }));
  check("топ товаров: выручка убывает", gotTop.every((t, i) => i === 0 || gotTop[i - 1].revenue >= t.revenue));
  eq("топ товаров", stable(gotTop), top);
  const gotCats = Object.fromEntries((m.categories as { name: string; revenue: number }[]).map((c) => [c.name, c.revenue]));
  eq("категории (товар без категории попадает в «—»)", gotCats, Object.fromEntries(byCategory));
  const gotStores = Object.fromEntries((m.byStore as { name: string; revenue: number }[]).map((c) => [c.name, c.revenue]));
  const modelStores: Record<string, number> = {};
  for (const [id, name] of [[A, "Склад А"], [B, "Магазин Б"]] as const) modelStores[name] = model({ store: id }).revenue;
  eq("выручка по точкам", gotStores, modelStores);
  // сумма выручки по категориям = выручка (строки сходятся с документами)
  eq("сумма по категориям = выручка", [...byCategory.values()].reduce((a, b) => a + b, 0), model({}).revenue);
  eq("сумма по точкам = выручка", Object.values(gotStores).reduce((a, b) => a + b, 0), model({}).revenue);
}

// ---------- отчёты ----------
const report = async (kind: string, p: Period = {}) => (await x("export", { report: kind, ...p }, path.join(dir, `r-${kind}-${Math.random().toString(36).slice(2)}.csv`))) as unknown;
void report; // выгрузка пишет файл; для сверки используем прямой вызов аналитики
const rep = (kind: string, p: Period = {}) => svc.analytics.report(kind, p) as { headers: string[]; rows: (string | number)[][] };
{
  const s = rep("stock");
  const modelRows = [...bal].filter(([, v]) => v.qty > 0 || v.value > 0).length;
  const withStock = s.rows.filter((r) => Number(r[4]) > 0 || Number(r[5]) > 0).length;
  eq("отчёт «Склад»: строк с остатком", withStock, modelRows);
  // стоимость в рублях (value/100) суммируется к модели
  const sum = s.rows.reduce((a, r) => a + Math.round(Number(r[5]) * 100), 0);
  eq("отчёт «Склад»: общая стоимость", sum, valueNow);
  const p6 = s.rows.find((r) => r[1] === "P6" && r[0] === "Склад А");
  eq("отчёт «Склад»: количество P6 (штуки, не тысячные)", p6?.[4], get(A, P6.id).qty / 1000);
}
{
  const low = rep("low");
  const expected = [...prod.values()].flatMap((p) => [[A, "Склад А"], [B, "Магазин Б"]].filter(([s]) => get(s, p.id).qty <= p.minimum).map(([, n]) => `${n}|${p.sku}`)).sort();
  eq("отчёт «Мало товара»: состав", low.rows.map((r) => `${r[0]}|${r[1]}`).sort(), expected);
}
{
  const r = rep("unsold", { from: D(5, 0), to: D(5, 23) });
  const soldOn5 = new Set(docs.filter((d) => d.kind === "sale" && d.created >= D(5, 0) && d.created <= D(5, 23)).flatMap((d) => d.lines.map((l) => `${d.store === A ? "Склад А" : "Магазин Б"}|${prod.get(l.product)!.sku}`)));
  const expected = [...prod.values()].flatMap((p) => ["Склад А", "Магазин Б"].map((n) => `${n}|${p.sku}`)).filter((k) => !soldOn5.has(k)).sort();
  eq("отчёт «Без продаж»: состав", r.rows.map((x2) => `${x2[0]}|${x2[1]}`).sort(), expected);
}
{
  const r = rep("profit");
  eq("отчёт «Прибыль»: дни и суммы", r.rows.map((x2) => [x2[0], Math.round(Number(x2[1]) * 100), Math.round(Number(x2[2]) * 100)]), model({}).daily.map((d) => [d.day, d.revenue, d.profit]));
}
for (const [kind, docKind] of [["sales", "sale"], ["returns", "return"], ["receipts", "receipt"], ["transfers", "transfer"], ["adjustments", "adjustment"]] as const) {
  const r = rep(kind);
  const ids = new Set(docs.filter((d) => d.kind === docKind).map((d) => d.id));
  check(`отчёт «${kind}»: только документы своего вида`, r.rows.every((x2) => x2[2] === docKind));
  check(`отчёт «${kind}»: нет строк чужих документов`, r.rows.every((x2) => ids.has(String(x2[1]))));
  if (docKind !== "return") {
    const expectedAmount = docs.filter((d) => d.kind === docKind).reduce((s, d) => s + d.total, 0);
    eq(`отчёт «${kind}»: сумма (в копейках)`, r.rows.reduce((a, x2) => a + Math.round(Number(x2[7]) * 100), 0), expectedAmount);
  }
}
{
  const r = rep("movements");
  // движения: сумма количества по каждому (точка, товар) равна остатку
  const totals = new Map<string, number>();
  for (const row of r.rows) {
    const k = `${row[3]}|${row[4]}`;
    totals.set(k, (totals.get(k) ?? 0) + Math.round(Number(row[6]) * 1000));
  }
  let ok = true;
  const bad: string[] = [];
  for (const [k, v] of bal) {
    const [s, pid] = k.split("|");
    const kk = `${s === A ? "Склад А" : "Магазин Б"}|${prod.get(pid)!.sku}`;
    const sum = totals.get(kk) ?? 0;
    // перемещение в пути отражено списанием у отправителя и приходом у получателя после получения
    if (sum !== v.qty) { ok = false; bad.push(`${kk}: движения ${sum}, остаток ${v.qty}`); }
  }
  check("сумма движений по каждой паре точка/товар = остатку", ok, bad.slice(0, 3).join("; "));
}
// сравнение периодов
{
  const cmp = await x("kpiCompare", { from: D(3, 0), to: D(5, 23) });
  const cur = model({ from: D(3, 0), to: D(5, 23) });
  eq("сравнение: выручка текущего периода", cmp.current.revenue, cur.revenue);
  eq("сравнение: прибыль текущего периода", cmp.current.profit, cur.grossProfit);
  const len = Date.parse(D(5, 23)) - Date.parse(D(3, 0));
  const prevTo = Date.parse(D(3, 0)) - 1;
  const prev = model({ from: new Date(prevTo - len).toISOString(), to: new Date(prevTo).toISOString() });
  eq("сравнение: выручка предыдущего периода такой же длины", cmp.previous.revenue, prev.revenue);
  eq("сравнение: разница выручки", cmp.deltas.revenue.abs, cur.revenue - prev.revenue);
  eq("сравнение: проценты разницы", cmp.deltas.revenue.percent, prev.revenue ? Math.round(((cur.revenue - prev.revenue) / Math.abs(prev.revenue)) * 1000) / 10 : null);
}

// ---------- ABC, оборачиваемость, неликвид, низкая маржа ----------
{
  // чистые строки продаж/возвратов по товарам из строк самих документов
  type L = { product: string; qty: number; amount: number; cost: number };
  const net = new Map<string, { qty: number; revenue: number; cost: number }>();
  const lastSale = new Map<string, string>();
  for (const d of docs.filter((d) => ["sale", "return"].includes(d.kind))) {
    const ls = (await x("lines", { id: d.id })) as L[];
    const s = d.kind === "sale" ? 1 : -1;
    for (const l of ls) {
      const e = net.get(l.product) ?? { qty: 0, revenue: 0, cost: 0 };
      e.qty += s * l.qty;
      e.revenue += s * l.amount;
      e.cost += s * l.cost;
      net.set(l.product, e);
      if (d.kind === "sale" && (!lastSale.get(l.product) || lastSale.get(l.product)! < d.created)) lastSale.set(l.product, d.created);
    }
  }
  // ABC по выручке, пороги 80/95
  const abc = (await x("abcXyz", { metric: "revenue", aShare: 80, bShare: 95 })) as { rows: { product: string; value: number; abc: string; shareBp: number; cumulativeBp: number }[]; total: number };
  const ranked = [...net].map(([product, v]) => ({ product, name: prod.get(product)!.name, value: v.revenue })).sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  const total = ranked.reduce((s, r) => s + Math.max(r.value, 0), 0);
  let cum = 0;
  const expectedAbc = ranked.map((r) => {
    const before = cum;
    if (r.value > 0) cum += r.value;
    const beforeShare = total > 0 ? (before / total) * 100 : 100;
    const cls = r.value <= 0 || beforeShare >= 95 ? "C" : beforeShare >= 80 ? "B" : "A";
    return { product: r.product, value: r.value, abc: cls, shareBp: total > 0 && r.value > 0 ? Math.round((r.value / total) * 10000) : 0, cumulativeBp: total > 0 ? Math.round((cum / total) * 10000) : 0 };
  });
  eq("ABC: итог выручки", abc.total, total);
  eq("ABC: порядок, значения, классы и доли", abc.rows.map((r) => ({ product: r.product, value: r.value, abc: r.abc, shareBp: r.shareBp, cumulativeBp: r.cumulativeBp })), expectedAbc);
  check("ABC: накопленная доля последнего товара — 100 %", abc.rows.length > 0 && abc.rows[abc.rows.length - 1].cumulativeBp === 10000);
  const sumShares = abc.rows.reduce((s, r) => s + r.shareBp, 0);
  check("ABC: доли в сумме около 100 % (округление до сотых процента)", Math.abs(sumShares - 10000) <= abc.rows.length, String(sumShares));
  // ABC по прибыли и по количеству не ломают итог
  for (const metric of ["profit", "qty"] as const) {
    const r = (await x("abcXyz", { metric })) as { rows: { value: number }[]; total: number };
    const expected = [...net].map(([, v]) => (metric === "profit" ? v.revenue - v.cost : v.qty));
    eq(`ABC по «${metric}»: итог`, r.total, expected.reduce((s, v) => s + Math.max(v, 0), 0));
    check(`ABC по «${metric}»: значения убывают`, r.rows.every((row, i) => i === 0 || r.rows[i - 1].value >= row.value));
  }
  // оборачиваемость за всё время: себестоимость продаж и стоимость запаса
  const turn = (await x("turnover", {})) as { totals: { cogs: number; closingValue: number; openingValue: number }; rows: { product: string; cogs: number; closingValue: number }[] };
  eq("Оборачиваемость: себестоимость проданного (продажи минус возвраты)", turn.totals.cogs, [...net.values()].reduce((s, v) => s + v.cost, 0));
  eq("Оборачиваемость: стоимость запаса на конец", turn.totals.closingValue, valueNow);
  eq("Оборачиваемость: начальный запас до первой операции равен нулю", turn.totals.openingValue, 0);
  for (const r of turn.rows) {
    const modelValue = [A, B].reduce((s, st) => s + get(st, r.product).value, 0);
    if (modelValue !== r.closingValue) { check(`Оборачиваемость: запас ${prod.get(r.product)!.sku}`, false, `${r.closingValue} ≠ ${modelValue}`); break; }
  }
  // неликвид: товары с остатком, у которых последняя продажа старше N дней, и никогда не продававшиеся
  const dead = (await x("deadStock", { days: 1 })) as { rows: { product: string; value: number; daysSinceSale: number | null; bucket: string }[]; totalValue: number };
  const withStock = [...prod.values()].filter((p) => [A, B].reduce((s, st) => s + get(st, p.id).qty, 0) > 0);
  const expectedDead = withStock
    .map((p) => ({ product: p.id, value: [A, B].reduce((s, st) => s + get(st, p.id).value, 0), days: lastSale.get(p.id) ? Math.floor((Date.now() - Date.parse(lastSale.get(p.id)!)) / 86_400_000) : null }))
    .filter((r) => r.days === null || r.days >= 1);
  eq("Неликвид: состав", dead.rows.map((r) => r.product).sort(), expectedDead.map((r) => r.product).sort());
  eq("Неликвид: стоимость", dead.totalValue, expectedDead.reduce((s, r) => s + r.value, 0));
  check("Неликвид: свежая продажа сегодня не попадает", !dead.rows.some((r) => r.product === P3.id));
  check("Неликвид: товар без единой продажи — в корзине «never»", dead.rows.filter((r) => r.daysSinceSale === null).every((r) => r.bucket === "never"));
  // низкая маржа по продажам: порог 90 % → почти все
  const low = (await x("lowMargin", { thresholdBp: 9000 })) as { product: string; revenue: number; cost: number; marginBp: number }[];
  const expectedLow = [...net]
    .filter(([, v]) => v.revenue > 0)
    .map(([product, v]) => ({ product, marginBp: Math.round(((v.revenue - v.cost) / v.revenue) * 10000) }))
    .filter((r) => r.marginBp < 9000)
    .sort((a, b) => a.marginBp - b.marginBp);
  eq("Низкая маржа: состав", low.map((r) => r.product).sort(), expectedLow.map((r) => r.product).sort());
  const byKey = (rows: { product: string; marginBp: number }[]) => rows.map((r) => [r.product, r.marginBp]).sort(([p], [q]) => String(p).localeCompare(String(q)));
  eq("Низкая маржа: значения", byKey(low), byKey(expectedLow));
  check("Низкая маржа: по возрастанию", low.every((r, i) => i === 0 || low[i - 1].marginBp <= r.marginBp));
  const catalog = (await x("lowMargin", { thresholdBp: 5000, basis: "catalog" })) as { product: string; marginBp: number }[];
  const expectedCatalog = [...prod.values()].filter((p) => p.price > 0 && Math.round(((p.price - p.cost) / p.price) * 10000) < 5000).map((p) => p.id).sort();
  eq("Низкая маржа по каталогу: состав", catalog.map((r) => r.product).sort(), expectedCatalog);
  // тепловая карта: число продаж по дню недели и часу (местное время)
  const heat = (await x("heatmap", {})) as { counts: number[][]; revenue: number[][]; max: number };
  const hm = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  const hr = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  for (const d of docs.filter((d) => d.kind === "sale")) {
    const dt = new Date(d.created);
    hm[dt.getDay()][dt.getHours()]++;
    hr[dt.getDay()][dt.getHours()] += d.total;
  }
  eq("Тепловая карта: число продаж", heat.counts, hm);
  eq("Тепловая карта: выручка", heat.revenue, hr);
  eq("Тепловая карта: максимум", heat.max, Math.max(...hm.flat()));
  // конструктор отчётов: набор «продажи» по категориям, дням и точкам/операциям
  {
    type Row = { doc: MD; product: string; qty: number; amount: number; cost: number; discount: number };
    const all: Row[] = [];
    for (const d of docs.filter((d) => ["sale", "return"].includes(d.kind))) {
      const ls = (await x("lines", { id: d.id })) as { product: string; qty: number; amount: number; cost: number; discount: number }[];
      for (const l of ls) all.push({ doc: d, ...l });
    }
    const keys = ["qty", "revenue", "cost", "profit", "discount", "documents", "margin", "avgPrice"];
    const expectedFor = (rows: Row[]) => {
      const sign = (r: Row) => (r.doc.kind === "sale" ? 1 : -1);
      const qty = rows.reduce((s, r) => s + sign(r) * r.qty, 0);
      const revenue = rows.reduce((s, r) => s + sign(r) * r.amount, 0);
      const cost = rows.reduce((s, r) => s + sign(r) * r.cost, 0);
      const profit = revenue - cost;
      const discount = rows.reduce((s, r) => s + sign(r) * r.discount, 0);
      const documents = new Set(rows.map((r) => r.doc.id)).size;
      const margin = revenue > 0 ? Math.round((profit * 10000) / revenue) : null;
      const avgPrice = qty > 0 ? Math.round((revenue * 1000) / qty) : null;
      return { qty, revenue, cost, profit, discount, documents, margin, avgPrice } as Record<string, number | null>;
    };
    const grouped = (key: (r: Row) => string) => {
      const groups = new Map<string, Row[]>();
      for (const r of all) groups.set(key(r), [...(groups.get(key(r)) ?? []), r]);
      return groups;
    };
    const check2 = async (title: string, groupBy: string[], key: (r: Row) => string) => {
      // не больше шести величин в одном отчёте: две выборки
      for (const measures of [keys.slice(0, 6), ["margin", "avgPrice", "qty", "revenue"]]) {
        const result = (await x("reportRun", { definition: { dataset: "sales", groupBy, measures } })) as { rows: (string | number | null)[][]; totals: (string | number | null)[] };
        const got = new Map(result.rows.map((r) => [r.slice(0, groupBy.length).join("|"), r.slice(groupBy.length)]));
        const want = new Map([...grouped(key)].map(([k, rows]) => [k, measures.map((m) => expectedFor(rows)[m])]));
        eq(`конструктор отчётов (${title}, ${measures[0]}…): группы`, [...got.keys()].sort(), [...want.keys()].sort());
        for (const [k, v] of want) eq(`конструктор отчётов (${title}, ${measures[0]}…): «${k}»`, got.get(k), v);
        // итоговая строка: аддитивные величины суммируются, доли пересчитываются
        const offset = result.totals.length - measures.length;
        eq(`конструктор отчётов (${title}, ${measures[0]}…): итого`, result.totals.slice(offset), measures.map((m) => expectedFor(all)[m]));
      }
    };
    await check2("по категориям", ["category"], (r) => prod.get(r.product)!.category || "—");
    await check2("по дням", ["day"], (r) => localDay(r.doc.created));
    await check2("по точкам и операциям", ["store", "kind"], (r) => `${r.doc.store === A ? "Склад А" : "Магазин Б"}|${r.doc.kind}`);
    await check2("по товарам", ["product"], (r) => prod.get(r.product)!.name);
    await check2("без группировки", [], () => "");
  }
  // финансы: запас по категориям складывается в общую стоимость
  const fin = (await x("financial", {})) as { stockByCategory: { name: string; value: number }[]; stockByStore: { name: string; value: number }[]; profitByCategory: { name: string; revenue: number; cost: number; profit: number }[] };
  eq("Финансы: запас по категориям = общий запас", fin.stockByCategory.reduce((s, r) => s + r.value, 0), valueNow);
  eq("Финансы: запас по точкам = общий запас", fin.stockByStore.reduce((s, r) => s + r.value, 0), valueNow);
  eq("Финансы: выручка по категориям = выручка", fin.profitByCategory.reduce((s, r) => s + r.revenue, 0), model({}).revenue);
  eq("Финансы: прибыль по категориям = валовая прибыль", fin.profitByCategory.reduce((s, r) => s + r.profit, 0), model({}).grossProfit);
}

svc.workflow.dispose();
svc.db.close();
fs.rmSync(dir, { recursive: true, force: true });
const failed = results.filter((r) => !r.ok);
console.log(`\nпроверок: ${results.length}, прошло: ${results.length - failed.length}, не прошло: ${failed.length}`);
if (failed.length) for (const f of failed) console.log(" ✗", f.title, f.detail ?? "");
process.exit(failed.length ? 1 : 0);
