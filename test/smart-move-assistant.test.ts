import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import type { Plan } from "../src/shared/assistant";
import type { Action } from "../src/shared/contracts";
import type { SmartMoveRun, SmartMoveSpec } from "../src/shared/smart-move";
import { cleanup, network, setup } from "./helpers/smart-ledger";

afterEach(cleanup);

type Network = ReturnType<typeof network>;
const ask = (c: Network, query: string, extra: { modelAnswer?: string } = {}) =>
  c.svc.assistant.plan({ query, ...extra }) as Plan;
const spec = (plan: Plan) => (plan.intent as { spec: SmartMoveSpec }).spec;
const ids = (c: Network, ...n: number[]) => n.map((x) => c.S[x].id);
const run = (c: Network, plan: Plan, step = 1) => {
  const call = plan.steps[step].call!;
  return c.svc.execute(call.action as Action, call.input);
};

describe("Smart move: local text interpreter (no model)", () => {
  it("understands the main command: empty Приход in stores 1, 3 and 4 → other stores, lowest sales first", () => {
    const c = network();
    const plan = ask(
      c,
      "Возьми все товары, где столбец Приход пустой, из магазинов 1, 3 и 4. Перемести их в другие магазины. Распределяй сначала туда, где продажи конкретного товара самые низкие.",
    );
    expect(plan.recognized).toBe(true);
    expect(plan.engine).toBe("local");
    expect(plan.intent?.name).toBe("smartMove");
    const s = spec(plan);
    expect(s.sources).toEqual({ mode: "only", stores: ids(c, 1, 3, 4) });
    expect(s.targets).toEqual({ mode: "all" });
    expect(s.filter).toEqual({ type: "cond", field: "Приход", op: "empty" });
    expect(s.strategy).toEqual({ preset: "lowestSales" });
    // настоящий предпросмотр движка с причинами, без записи
    expect(plan.preview!.rows.length).toBe(7);
    expect(plan.preview!.columns.map((x) => x.label)).toContain("Почему");
    expect(plan.steps.map((x) => x.kind)).toEqual(["read", "write"]);
    expect(plan.steps[1].call!.action).toBe("smartMovePost");
    expect(plan.steps[1].call!.input).toMatchObject({ confirm: true, origin: "text" });
    expect(plan.warnings.join(" ")).toContain("в пути");
  });

  it("understands the second wording from the task", () => {
    const c = network();
    const plan = ask(
      c,
      "Найди товары с пустой ячейкой Приход в магазинах 1, 3 и 4, распредели их по остальным магазинам, начиная с магазинов с минимальными продажами каждого товара.",
    );
    const s = spec(plan);
    expect(s.sources).toEqual({ mode: "only", stores: ids(c, 1, 3, 4) });
    expect(s.filter).toEqual({ type: "cond", field: "Приход", op: "empty" });
    expect(s.strategy).toEqual({ preset: "lowestSales" });
    expect(plan.preview!.total).toBe(7);
  });

  it("reads one store to another with a reserve to keep", () => {
    const c = network();
    const plan = ask(c, "Перемести товары из магазина 3 в магазин 5, но оставь минимум 2 штуки.");
    const s = spec(plan);
    expect(s.sources).toEqual({ mode: "only", stores: ids(c, 3) });
    expect(s.targets).toEqual({ mode: "only", stores: ids(c, 5) });
    expect(s.constraints.keepMin).toBe(2000);
    expect(plan.preview!.rows.every((r) => r[2] === "Магазин 3" && r[3] === "Магазин 5")).toBe(true);
  });

  it("redistributes the whole network starting from the lowest sales", () => {
    const c = network();
    const s = spec(ask(c, "Распредели остатки между всеми магазинами, начиная с самых низких продаж."));
    expect(s.sources).toEqual({ mode: "all" });
    expect(s.targets).toEqual({ mode: "all" });
    expect(s.strategy).toEqual({ preset: "lowestSales" });
  });

  it("understands English and Ukrainian", () => {
    const c = network();
    const en = spec(
      ask(c, "Move all products with empty Receipts from stores 1, 3 and 4 to the other stores, starting with the lowest sales of each product."),
    );
    expect(en.sources).toEqual({ mode: "only", stores: ids(c, 1, 3, 4) });
    expect(en.filter).toEqual({ type: "cond", field: "Приход", op: "empty" });
    expect(en.strategy).toEqual({ preset: "lowestSales" });
    const uk = spec(
      ask(c, "Перемісти товари, де Прихід порожній, з магазинів 1, 3 і 4 в інші магазини, спочатку в ті де продажі найнижчі."),
    );
    expect(uk.sources).toEqual({ mode: "only", stores: ids(c, 1, 3, 4) });
    expect(uk.filter).toEqual({ type: "cond", field: "Приход", op: "empty" });
    expect(uk.strategy).toEqual({ preset: "lowestSales" });
  });

  it("reads numeric conditions, combined strategies, fixed amounts and a recipient limit", () => {
    const c = network();
    const cond = spec(ask(c, "Перемести товары из магазина 1 в магазин 2, где остаток больше 5 и продажи меньше 3."));
    expect(cond.filter).toEqual({
      type: "group",
      op: "and",
      rules: [
        { type: "cond", field: "Остаток", op: "gt", value: "5" },
        { type: "cond", field: "Продажи", op: "lt", value: "3" },
      ],
    });
    const either = spec(ask(c, "Перемести товары из магазина 1 в магазин 2, где остаток равен 0 или продажи больше 8."));
    expect((either.filter as { op: string }).op).toBe("or");
    const split = spec(
      ask(c, "Распредели товары из магазина 1 по остальным магазинам: 70% по минимальным остаткам, остальные 30% пропорционально продажам."),
    );
    expect(split.strategy).toEqual({
      kind: "split",
      parts: [
        { share: 70, strategy: { preset: "lowestStock" } },
        { share: 30, strategy: { preset: "proportionalSales" } },
      ],
    });
    const fixed = spec(ask(c, "Перемести по 3 штуки каждого товара из магазина 1 в магазины 2 и 3."));
    expect(fixed.quantity).toEqual({ mode: "fixed", qty: 3000 });
    expect(fixed.targets).toEqual({ mode: "only", stores: ids(c, 2, 3) });
    const top = spec(ask(c, "Перемести товары из магазина 1 в 2 магазина с самыми низкими продажами."));
    expect(top.constraints.maxRecipients).toBe(2);
    expect(top.targets).toEqual({ mode: "all" });
    expect(top.strategy).toEqual({ preset: "lowestSales" });
    const percent = spec(ask(c, "Перемести 50% остатка из магазина 1 в магазин 2."));
    expect(percent.quantity).toEqual({ mode: "percent", percent: 50 });
    const period = spec(ask(c, "Перемести товары из магазина 1 в магазин 2, начиная с самых низких продаж за 60 дней."));
    expect(period.period).toEqual({ days: 60 });
  });

  it("refuses rather than guesses: unknown or ambiguous stores, stray numbers, mixed and/or", () => {
    const c = network();
    const unknown = ask(c, "Перемести товары из «Нет такого» в магазин 2.");
    expect(unknown).toMatchObject({ recognized: false, intent: null, steps: [] });
    expect(unknown.warnings.join(" ")).toContain("Нет такого");
    expect(ask(c, "Перемести товары из магазина 9 в магазин 2.")).toMatchObject({ recognized: false, steps: [] });
    const stray = ask(c, "Перемести товары из магазина 1 в магазин 2 и ещё 7 куда-то.");
    expect(stray).toMatchObject({ recognized: false, steps: [] });
    const mixed = ask(c, "Перемести товары из магазина 1, где остаток больше 1 и продажи меньше 2 или приход пустой.");
    expect(mixed).toMatchObject({ recognized: false, steps: [] });
    expect(mixed.warnings.join(" ")).toContain("и / или");
    expect(ask(c, "Перемести товары")).toMatchObject({ recognized: false });
    // дефицит без целевого запаса не угадывается
    expect(ask(c, "Перемести товары из магазина 1 по остальным магазинам, сначала туда, где самый большой дефицит.")).toMatchObject({ recognized: false });
    const twin = setup();
    twin.l.saveStore({ name: "Центр", address: "", contact: "", active: true });
    twin.l.saveStore({ name: "центр", address: "", contact: "", active: true });
    expect(ask(twin as unknown as Network, "Перемести товары из Центр в центр.")).toMatchObject({ recognized: false, steps: [] });
  });

  it("keeps the older flows: quoted move-all and table transfers", () => {
    const c = network();
    expect(ask(c, 'Перемести все товары из «Магазин 1» в «Магазин 2»').intent?.name).toBe("stockTransfer");
    expect(ask(c, "Перенеси товары категории Чай из таблицы в таблицу").intent?.name).toBe("transferByCategory");
  });

  it("answers the other requests from the task", () => {
    const c = network();
    expect(ask(c, "Покажи магазины, где продажи товара снизились.").intent?.name).toBe("salesDecline");
    expect(ask(c, "Найди товары с нулевыми продажами за 60 дней.").intent).toMatchObject({ name: "deadStock", days: 60 });
    expect(ask(c, "Покажи товары, которых осталось меньше пяти.").intent).toMatchObject({ name: "lowStock", threshold: 5 });
    expect(ask(c, "Покажи товары, которые давно не продаются.").intent?.name).toBe("deadStock");
    const report = ask(c, "Создай отчёт за последний год.");
    expect(report.recognized).toBe(true);
    expect(report.intent?.name).toBe("summary");
    expect(ask(c, "Отмени последнее перемещение.").intent?.name).toBe("undoSmartMove");
    expect(ask(c, "Почему ты выбрал именно эти магазины?").intent?.name).toBe("explainSmartMove");
  });

  it("does not take unrelated questions for the transfer commands", () => {
    const c = network();
    // вопрос про продажи в магазине — не «объясни выбор магазинов»
    expect(ask(c, "Почему упали продажи в магазине 2?").intent?.name).toBe("salesDecline");
    // «операция» без слова «перемещение» может быть чем угодно: отменять перемещение по ней нельзя
    expect(ask(c, "Отмени последнюю операцию.").intent?.name).not.toBe("undoSmartMove");
  });
});

describe("Smart move: assistant plan → run → explain → undo", () => {
  it("the plan only reads; the confirmed step posts; explanation and undo work from chat phrases", async () => {
    const c = network();
    const before = JSON.stringify(
      ["documents", "movements", "audit", "smart_move_runs"].map((t) => c.svc.db.one(`SELECT COUNT(*) n FROM ${t}`)),
    );
    const plan = ask(c, "Найди товары с пустой ячейкой Приход в магазинах 1, 3 и 4, распредели их по остальным магазинам, начиная с магазинов с минимальными продажами каждого товара.");
    expect(
      JSON.stringify(["documents", "movements", "audit", "smart_move_runs"].map((t) => c.svc.db.one(`SELECT COUNT(*) n FROM ${t}`))),
    ).toBe(before);
    const posted = (await run(c, plan)) as SmartMoveRun;
    expect(posted.origin).toBe("text");
    expect(c.qty(1, 1)).toBe(0);

    const why = ask(c, "Почему ты выбрал именно эти магазины?");
    expect(why.recognized).toBe(true);
    expect(why.steps.map((s) => s.kind)).toEqual(["read"]);
    expect(why.preview!.columns.map((x) => x.label)).toContain("Почему");

    const undo = ask(c, "Отмени последнее перемещение.");
    expect(undo.recognized).toBe(true);
    expect(undo.steps[1].call!.action).toBe("smartMoveRevert");
    expect(undo.warnings.join(" ")).toContain("в пути");
    await run(c, undo);
    expect(c.qty(1, 1)).toBe(10);
    expect(c.qty(5, 1)).toBe(7);
    expect(ask(c, "Отмени последнее перемещение.").steps).toEqual([]);
  });

  it("explain without a previous plan says so, and sales decline is a read-only report", () => {
    const c = setup();
    const none = ask(c as unknown as Network, "Почему ты выбрал именно эти магазины?");
    expect(none.warnings.join(" ")).toContain("Нет последнего плана");
    const net = network();
    net.sale(2, 1, 1);
    const decline = ask(net, "Покажи магазины, где продажи товара снизились.");
    expect(decline.recognized).toBe(true);
    expect(decline.steps.every((s) => s.kind === "read")).toBe(true);
  });

  it("uses the interface language for the plan texts", () => {
    const c = network();
    c.svc.db.run("INSERT OR REPLACE INTO settings(key,value) VALUES('language','uk')");
    const uk = ask(c, "Перемісти товари, де Прихід порожній, з магазинів 1, 3 і 4 в інші магазини, спочатку в ті де продажі найнижчі.");
    expect(uk.title).toBe("Розумне переміщення товарів");
    expect(uk.params.map((p) => p.label)).toContain("Звідки");
    expect(uk.steps[1].label).toBe("Виконати розумне переміщення");
    c.svc.db.run("INSERT OR REPLACE INTO settings(key,value) VALUES('language','en')");
    const en = ask(c, "Move all products with empty Receipts from stores 1, 3 and 4 to the other stores, starting with the lowest sales of each product.");
    expect(en.title).toBe("Smart stock transfer");
    expect(en.params.map((p) => p.label)).toContain("From");
    expect(en.preview!.rows[0][8]).toContain("place");
  });
});

describe("Smart move: model answers are untrusted structured data", () => {
  const answer = (c: Network, body: object) => JSON.stringify({ name: "smartMove", ...body, __stores: c.S.length });

  it("T17 accepts only the strict schema; garbage never reaches the engine or the data", () => {
    const c = network();
    const before = JSON.stringify(c.svc.db.one("SELECT COUNT(*) n FROM documents"));
    for (const bad of [
      "not json at all",
      "{ broken",
      JSON.stringify({ name: "smartMove", action: "post", confirm: true }),
      JSON.stringify({ name: "smartMove", sources: { mode: "only", stores: [] } }),
      JSON.stringify({ name: "smartMove", strategy: { preset: "dropTables" } }),
      JSON.stringify({ name: "smartMove", filter: { type: "cond", field: "x", op: "sql" } }),
      JSON.stringify({ name: "smartMove", quantity: { mode: "fixed", qty: "-5" } }),
      JSON.stringify({ name: "smartMove", strategy: { kind: "split", parts: [{ share: 60, strategy: { preset: "equal" } }, { share: 30, strategy: { preset: "equal" } }] } }),
    ]) {
      const plan = ask(c, "переведи всё куда-нибудь", { modelAnswer: bad });
      expect(plan.recognized, bad).toBe(false);
      expect(plan.steps, bad).toEqual([]);
    }
    expect(JSON.stringify(c.svc.db.one("SELECT COUNT(*) n FROM documents"))).toBe(before);
  });

  it("maps a valid model answer to store ids and marks the engine as model", async () => {
    const c = network();
    const plan = ask(c, "Распредели товары без прихода", {
      modelAnswer: answer(c, {
        sources: { mode: "only", stores: ["Магазин 1", "Магазин 3", "Магазин 4"] },
        targets: { mode: "all" },
        filter: { type: "cond", field: "Приход", op: "empty" },
        strategy: { preset: "lowestSales" },
        quantity: { mode: "all" },
      }).replace(',"__stores":6', ""),
    });
    expect(plan.engine).toBe("model");
    expect(spec(plan).sources).toEqual({ mode: "only", stores: ids(c, 1, 3, 4) });
    expect(plan.preview!.rows.length).toBe(7);
    expect(plan.steps[1].call!.input).toMatchObject({ origin: "ai" });
    const posted = (await run(c, plan)) as SmartMoveRun;
    expect(posted.origin).toBe("ai");
  });

  it("refuses model answers with an unknown, ambiguous or invented store or column", () => {
    const c = network();
    const send = (body: object) => ask(c, "перемести", { modelAnswer: JSON.stringify({ name: "smartMove", ...body }) });
    expect(send({ sources: { mode: "only", stores: ["Магазин 42"] } })).toMatchObject({ recognized: false, steps: [] });
    const invented = send({ filter: { type: "cond", field: "Несуществующий", op: "eq", value: "1" } });
    // столбец не выдумывается: план показывает проблему и не предлагает выполнить
    expect(invented.recognized).toBe(true);
    expect(invented.steps.map((s) => s.kind)).toEqual(["read"]);
    expect(invented.warnings.join(" ")).toContain("Несуществующий");
  });

  it("refuses a model answer with only one end of the period instead of silently using 30 days", () => {
    const c = network();
    const send = (body: object) => ask(c, "перемести", { modelAnswer: JSON.stringify({ name: "smartMove", ...body }) });
    expect(send({ from: "2026-01-01" })).toMatchObject({ recognized: false, steps: [] });
    expect(send({ to: "2026-01-31" })).toMatchObject({ recognized: false, steps: [] });
    const both = send({ from: "2026-01-01", to: "2026-01-31" });
    expect(spec(both).period).toEqual({ from: "2026-01-01", to: "2026-01-31" });
  });

  it("decimal quantities, priorities and percentages from the model keep their meaning", () => {
    const c = network();
    const plan = ask(c, "перемести", {
      modelAnswer: JSON.stringify({
        name: "smartMove",
        sources: { mode: "only", stores: ["Магазин 1"] },
        keepMin: "1,5",
        quantity: { mode: "percent", percent: 50 },
        strategy: { preset: "priority" },
        storePriority: { "Магазин 2": 3, "Магазин 5": 1 },
      }),
    });
    const s = spec(plan);
    expect(s.constraints.keepMin).toBe(1500);
    expect(s.quantity).toEqual({ mode: "percent", percent: 50 });
    expect(s.storeParams.priority).toEqual({ [c.S[2].id]: 3, [c.S[5].id]: 1 });
  });
});

describe("Smart move: sales decline report", () => {
  it("compares the last N days with the previous N days and lists only real declines", () => {
    const c = setup();
    const { l, S, P } = c;
    const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
    l.post({ id: randomUUID(), kind: "receipt", store: S[2].id, created: day(300), lines: [{ product: P[1].id, qty: 100_000 }, { product: P[2].id, qty: 100_000 }] });
    l.post({ id: randomUUID(), kind: "receipt", store: S[3].id, created: day(300), lines: [{ product: P[1].id, qty: 100_000 }] });
    const sell = (store: number, product: number, qty: number, ago: number) =>
      l.post({ id: randomUUID(), kind: "sale", store: S[store].id, created: day(ago), lines: [{ product: P[product].id, qty: qty * 1000 }] });
    sell(2, 1, 10, 45); // прошлый период (30–59 дней назад)
    sell(2, 1, 4, 5); //  текущий период
    sell(2, 2, 3, 40);
    sell(2, 2, 9, 3); //   рост — в отчёт не попадает
    sell(3, 1, 8, 50);
    //                    у магазина 4 текущих продаж нет совсем: снижение на 100%
    const plan = ask(c as unknown as Network, "Покажи магазины, где продажи товара снизились.");
    expect(plan.recognized).toBe(true);
    const rows = plan.preview!.rows;
    expect(rows.map((r) => [r[0], r[1], r[3], r[4], r[5]])).toEqual([
      ["Магазин 3", "SKU-1", 8000, 0, 10000],
      ["Магазин 2", "SKU-1", 10000, 4000, 6000],
    ]);
    expect(plan.params.map((p) => p.value)).toContain("30");
    const one = ask(c as unknown as Network, "Покажи, где снизились продажи в магазине 2 за 30 дней");
    expect(one.preview!.rows.map((r) => r[0])).toEqual(["Магазин 2"]);
  });
});
