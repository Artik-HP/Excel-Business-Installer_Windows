// Проход 2: реальные числа для документа «решения владельца». Каждый раздел запускает настоящее ядро (Service, Ledger, Matcher,
// компилятор правил) на крошечных данных, чтобы владелец видел текущее поведение, а не пересказ. Ничего не пишет в рабочую базу.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";

const { Service } = await import("../../../../src/core/service.ts");
const { Matcher } = await import("../../../../src/core/table/matching.ts");
const { compileRule } = await import("../../../../src/core/table/rules.ts");

const money = (kop: number) => (kop / 100).toFixed(2);
const qty = (milli: number) => String(milli / 1000);
const dirs: string[] = [];
function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-decision-"));
  dirs.push(dir);
  const svc = new Service(dir);
  const l = svc.ledger;
  const A = l.saveStore({ name: "Центр", address: "", contact: "", active: true });
  const B = l.saveStore({ name: "Филиал", address: "", contact: "", active: true });
  return { svc, l, A, B };
}
const line = (l: any, store: string, product: string) => {
  const b = l.balance(store, product);
  return `${qty(b.qty)} шт, стоимость ${money(b.value)}${b.qty ? ` (средняя ${money(Math.round(b.value / (b.qty / 1000)))})` : ""}`;
};
const section = (title: string) => console.log("\n" + "=".repeat(8) + " " + title);

// ---------------------------------------------------------------- G5: приёмка с расхождением
{
  section("G5. Перемещение 10 шт, получатель насчитал 8");
  const { svc, l, A, B } = fresh();
  const tea = l.saveProduct({ sku: "T-1", name: "Чай", cost: 1000, price: 2000, minimum: 0 });
  l.post({ id: randomUUID(), kind: "receipt", store: A.id, lines: [{ product: tea.id, qty: 10000, price: 1000 }] });
  const t = l.post({ id: randomUUID(), kind: "transfer", store: A.id, target: B.id, lines: [{ product: tea.id, qty: 10000 }] });
  console.log("после отправки: Центр", line(l, A.id, tea.id), "| Филиал", line(l, B.id, tea.id), "| в пути:", t.status);
  try {
    l.receiveTransfer(t.id);
    console.log("принято целиком: Филиал", line(l, B.id, tea.id));
  } catch (e) { console.log("приёмка:", (e as Error).message); }
  // получатель находит 8: единственный способ сейчас — инвентаризация, списание 2 шт по себестоимости
  l.post({ id: randomUUID(), kind: "adjustment", store: B.id, note: "Недостача при приёмке", lines: [{ product: tea.id, qty: 8000 }] });
  console.log("после инвентаризации у получателя: Филиал", line(l, B.id, tea.id));
  const lost = svc.db.all<{ kind: string; total: number; cost: number }>("SELECT kind,total,cost FROM documents WHERE kind='adjustment'");
  console.log("документ-основание потери:", JSON.stringify(lost), "→ потеря", money(lost[0]?.cost ?? 0), "записана на получателя; у отправителя ничего не менялось");
  console.log("вариант «вернуть недостачу отправителю» (отдельное перемещение 2 шт обратно): Филиал → Центр");
  const back = l.post({ id: randomUUID(), kind: "transfer", store: B.id, target: A.id, lines: [{ product: tea.id, qty: 2000 }] });
  l.receiveTransfer(back.id);
  console.log("  Центр", line(l, A.id, tea.id), "| Филиал", line(l, B.id, tea.id), "| физически эти 2 шт Центр не получал — учёт и склад расходятся");
  svc.workflow.dispose(); svc.db.close();
}

// ---------------------------------------------------------------- отмена «в пути»: дрейф себестоимости
{
  section("Отмена перемещения «в пути»: сейчас — принять и отправить обратно");
  const { svc, l, A, B } = fresh();
  const tea = l.saveProduct({ sku: "T-1", name: "Чай", cost: 1000, price: 2000, minimum: 0 });
  l.post({ id: randomUUID(), kind: "receipt", store: A.id, lines: [{ product: tea.id, qty: 10000, price: 1000 }] });
  l.post({ id: randomUUID(), kind: "receipt", store: B.id, lines: [{ product: tea.id, qty: 5000, price: 2000 }] });
  console.log("исходно: Центр", line(l, A.id, tea.id), "| Филиал", line(l, B.id, tea.id));
  const out = l.post({ id: randomUUID(), kind: "transfer", store: A.id, target: B.id, lines: [{ product: tea.id, qty: 4000 }] });
  l.receiveTransfer(out.id);
  console.log("отправили и приняли 4 шт: Центр", line(l, A.id, tea.id), "| Филиал", line(l, B.id, tea.id));
  const back = l.post({ id: randomUUID(), kind: "transfer", store: B.id, target: A.id, lines: [{ product: tea.id, qty: 4000 }] });
  l.receiveTransfer(back.id);
  console.log("отправили обратно те же 4 шт: Центр", line(l, A.id, tea.id), "| Филиал", line(l, B.id, tea.id));
  console.log("→ количество вернулось, но средняя себестоимость у обеих точек сместилась; настоящая отмена «в пути» вернула бы 10 шт по 10.00 и 5 шт по 20.00");
  const total = (s: string) => l.balance(s, tea.id).value;
  console.log("общая стоимость до круговой пересылки:", money(10000 / 1000 * 1000 + 5000 / 1000 * 2000), "после:", money(total(A.id) + total(B.id)), "(стоимость в целом сохраняется, меняется её распределение между точками)");
  svc.workflow.dispose(); svc.db.close();
}

// ---------------------------------------------------------------- O4: «Мало товара»
{
  section("O4. «Мало товара»: что считается нехваткой сейчас");
  const { svc, l, A, B } = fresh();
  const p1 = l.saveProduct({ sku: "P-1", name: "Чай (минимум 5)", cost: 1000, price: 2000, minimum: 5000 });
  const p2 = l.saveProduct({ sku: "P-2", name: "Товар без минимума, не заведён", cost: 1000, price: 2000, minimum: 0 });
  const p3 = l.saveProduct({ sku: "P-3", name: "Кофе (минимум 5)", cost: 1000, price: 2000, minimum: 5000 });
  l.post({ id: randomUUID(), kind: "receipt", store: A.id, lines: [{ product: p1.id, qty: 3000, price: 1000 }, { product: p3.id, qty: 10000, price: 1000 }] });
  const rows = svc.analytics.report("low", {} as never).rows;
  console.log("2 точки × 3 товара = 6 пар; «Мало товара» перечисляет", rows.length, "из 6:");
  for (const r of rows) console.log("  ", JSON.stringify(r));
  console.log("метрика «Мало товара» на главной:", svc.analytics.metrics({} as never).low);
  console.log("→ из них осмысленны: Центр/Чай 3 при минимуме 5. Остальное — пары, где товар в точке никогда не лежал (0 ≤ 0 при минимуме 0 и 0 ≤ 5 при минимуме 5 в точке, где его не держат)");
  void B;
  svc.workflow.dispose(); svc.db.close();
}

// ---------------------------------------------------------------- O9: оборачиваемость и товар «в пути»
{
  section("O9. Дата движения при получении перемещения (влияет на периодные отчёты и оборачиваемость)");
  const { svc, l, A, B } = fresh();
  const tea = l.saveProduct({ sku: "T-1", name: "Чай", cost: 1000, price: 2000, minimum: 0 });
  l.post({ id: randomUUID(), kind: "receipt", store: A.id, lines: [{ product: tea.id, qty: 10000, price: 1000 }] });
  // отправлено 10.10 (дата документа задаётся при проведении: проведённый документ неизменяем)
  const t = l.post({ id: randomUUID(), kind: "transfer", store: A.id, target: B.id, lines: [{ product: tea.id, qty: 4000 }], created: "2026-10-10T09:00:00.000Z" } as never);
  const movementDays = () => svc.db.all<{ store: string; qty: number; day: string }>(
    "SELECT s.name store, m.qty, d.created day FROM movements m JOIN documents d ON d.id=m.document JOIN stores s ON s.id=m.store WHERE d.kind='transfer' ORDER BY m.id");
  console.log("после отправки 10.10 (в пути):", JSON.stringify(movementDays()));
  l.receiveTransfer(t.id); // получено «сегодня» (19.10), но у движения получателя дата документа
  console.log("после получения 19.10:", JSON.stringify(movementDays()));
  console.log("→ движение получателя датируется 10.10 (дата отправки), а не днём фактического получения: отчёт за 10–15 октября, построенный до и после приёмки, даёт разные остатки/обороты точки-получателя");
  svc.workflow.dispose(); svc.db.close();
}

// ---------------------------------------------------------------- D-1: ведущие нули в артикулах
{
  section("D-1. Артикулы с ведущими нулями в условиях отбора");
  const headers = ["Артикул", "Название"];
  const rows = [["7", "Семь"], ["07", "Ноль-семь"], ["007", "Два нуля"], ["0007", "Три нуля"], ["A7", "Буквенный"]];
  const pick = (op: string, value: string) => rows.filter(compileRule({ type: "cond", field: "Артикул", op, value, ...(op === "between" ? { value2: "8" } : {}) } as never, headers)).map((r) => r[0]);
  for (const [op, v] of [["eq", "7"], ["eq", "007"], ["ne", "7"], ["contains", "7"], ["startsWith", "0"], ["gt", "6"], ["gte", "7"], ["lt", "8"], ["between", "6"]] as const)
    console.log(`  Артикул ${op} ${JSON.stringify(v)} →`, JSON.stringify(pick(op, v)));
  console.log("→ «равно 7» находит только «7» (строго); «равно 007» — только «007»; числовые сравнения (больше, меньше) читают значение как число");
}

// ---------------------------------------------------------------- O18: пороги нечёткого сопоставления
{
  section("O18. Нечёткое сопоставление названий: оценки и решения при разных порогах");
  const catalog = [
    ["Чай чёрный Lipton 25 пакетиков", "TEA-B"], ["Чай зелёный Lipton 25 пакетиков", "TEA-G"],
    ["Кофе Jacobs Monarch 190 г", "COF-190"], ["Кофе Jacobs Monarch 95 г", "COF-95"],
    ["Молоко 2,5% 1 л", "MLK-25"], ["Молоко 3,2% 1 л", "MLK-32"],
    ["Вода минеральная Borjomi 0,5 л", "WTR-B"], ["Сок яблочный Sandora 1 л", "JUC-A"],
  ].map(([name, sku], i) => ({ id: "id" + i, sku, name }));
  const matcher = new Matcher(catalog);
  const queries = [
    "Чай чёрный Lipton 25 пак.", "Чай Lipton черный 25 пакетиков", "Чай Lipton 25 пакетиков", "Кофе Jacobs Monarch 190г",
    "Кофе Jacobs Monarch 100 г", "Молоко 2,5% 1л", "Молоко 3,2% 1 л", "Молоко 1 л", "Вода Borjomi 0.5", "Сок яблочный 1 л", "Сок яблочний Sandora 1л", "Tea black Lipton 25",
  ];
  const classify = (score: number, conflicts: number, margin: number, strict: boolean, lenient: boolean) => {
    const [hi, lo, m] = strict ? [0.97, 0.85, 0.1] : lenient ? [0.9, 0.7, 0.03] : [0.93, 0.78, 0.06];
    if (score >= hi && conflicts === 0 && margin >= m) return "suggested";
    if (score >= lo) return "review";
    return "none";
  };
  console.log("запрос | лучший кандидат | оценка | разрыв | противоречия | сейчас (0.93/0.78/0.06) | строже (0.97/0.85/0.10) | мягче (0.90/0.70/0.03)");
  for (const q of queries) {
    const r = matcher.match({ name: q });
    const best = r.best;
    if (!best) { console.log(`«${q}» | — | — | — | — | ${r.status} | — | —`); continue; }
    const second = r.candidates[1]?.score ?? 0;
    const margin = r.candidates.length > 1 ? best.score - second : 1;
    const name = catalog.find((c) => c.id === best.id)?.name;
    console.log(`«${q}» | «${name}» | ${best.score.toFixed(3)} | ${margin.toFixed(3)} | ${best.conflicts.length ? best.conflicts.join("; ") : "нет"} | ${r.status} | ${classify(best.score, best.conflicts.length, margin, true, false)} | ${classify(best.score, best.conflicts.length, margin, false, true)}`);
  }
}
for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
