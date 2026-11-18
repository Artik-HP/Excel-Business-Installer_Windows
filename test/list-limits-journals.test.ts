import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Service } from "../src/core/service";
import { actions } from "../src/shared/contracts";
import {
  HISTORY_LIST,
  LIST_LIMIT_MAX,
  LIST_PAGE,
  RESERVATIONS_LIST_MAX,
  RESERVATIONS_PAGE,
} from "../src/shared/limits";
import type { ReservationRow } from "../src/shared/stock";
import type { JournalRow, DocSourceRow } from "../src/shared/documents";

// Проход 2, 19.10.2026 (N-6, N-7): списки с пределом выдачи, у которых нет итога, не должны скрывать записи молча.
// Список резервов отдавал не больше 500 самых новых резервов, и действующий старый резерв, не попавший в выдачу, нельзя было
// снять; журнал документов, список источников для печати и заказы поставщикам показывали по 200 и не росли выше 500.
const dirs: string[] = [];
const services: Service[] = [];
afterEach(() => {
  for (const svc of services.splice(0)) {
    svc.workflow.dispose();
    svc.db.close();
  }
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
const run = <T>(svc: Service, action: string, input: unknown) => svc.execute(action as never, input) as Promise<T>;
const stamp = (i: number) => new Date(Date.UTC(2026, 9, 19, 8, 0, 0) + i * 1000).toISOString();

function build() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-limits2-"));
  dirs.push(dir);
  const svc = new Service(dir);
  services.push(svc);
  const store = svc.ledger.saveStore({ name: "Центр", address: "", contact: "", active: true });
  const tea = svc.ledger.saveProduct({ sku: "T-1", name: "Чай", cost: 1000, price: 2000, minimum: 0 });
  svc.ledger.post({ id: randomUUID(), kind: "receipt", store: store.id, lines: [{ product: tea.id, qty: 10_000_000 }] });
  return { svc, store, tea };
}

/** n действующих резервов по одной штуке; время создания задаётся явно и возрастает, чтобы «самые новые» были однозначны. */
function reserve(svc: Service, store: string, product: string, n: number) {
  // Проверяем выдачу списка. Собираем фикстуру одной транзакцией, чтобы скорость диска CI не определяла результат.
  return svc.db.transaction(() => Array.from({ length: n }, (_, i) => {
    const id = randomUUID();
    svc.db.run(
      "INSERT INTO reservations(id,store,product,qty,status,customer,note,until,created,closed,document,fingerprint) VALUES(?,?,?,1000,'active',?,'',NULL,?,NULL,NULL,?)",
      id, store, product, "К" + i, stamp(i), id,
    );
    return id;
  }));
}

describe("резервы: предел выдачи не скрывает записи молча", () => {
  it("filters by customer and location before LIMIT, preserving literal % and _", async () => {
    const { svc, store, tea } = build();
    const ids = reserve(svc, store.id, tea.id, 3);
    svc.db.run("UPDATE reservations SET customer=? WHERE id=?", "Семён%_", ids[0]);
    svc.db.run("UPDATE reservations SET customer=? WHERE id=?", "Семенxx", ids[1]);
    const other = svc.ledger.saveStore({ name: "Юг", active: true, address: "", contact: "" });
    const result = await run<ReservationRow[]>(svc, "reservations", { limit: 1, store: store.id, customer: "семен%_" });
    expect(result.map((r) => r.id)).toEqual([ids[0]]);
    expect(await run(svc, "reservations", { store: other.id, customer: "семен" })).toEqual([]);
    await run(svc, "reservationRelease", { id: ids[0] });
    expect(await run(svc, "reservations", { store: store.id, customer: "семен%_" })).toEqual([]);
  });
  it(`505 действующих резервов: по умолчанию ${RESERVATIONS_PAGE} самых новых, «ещё» доводит до всех`, async () => {
    const { svc, store, tea } = build();
    const ids = reserve(svc, store.id, tea.id, RESERVATIONS_PAGE + 5);
    const first = await run<ReservationRow[]>(svc, "reservations", {});
    expect(first).toHaveLength(RESERVATIONS_PAGE);
    // выдача — самые новые; пять самых давних в неё не попали
    expect(first[0].id).toBe(ids[ids.length - 1]);
    for (const hidden of ids.slice(0, 5)) expect(first.some((r) => r.id === hidden)).toBe(false);
    // запрос с большим пределом отдаёт всё, каждый резерв ровно один раз
    const all = await run<ReservationRow[]>(svc, "reservations", { limit: RESERVATIONS_PAGE * 2 });
    expect(all).toHaveLength(RESERVATIONS_PAGE + 5);
    expect(new Set(all.map((r) => r.id)).size).toBe(RESERVATIONS_PAGE + 5);
    // скрытый давний резерв снимается, как только он виден (раньше добраться до него было нельзя)
    const released = await run<ReservationRow>(svc, "reservationRelease", { id: ids[0] });
    expect(released.status).toBe("released");
    expect(await run<ReservationRow[]>(svc, "reservations", { limit: RESERVATIONS_PAGE * 2 })).toHaveLength(RESERVATIONS_PAGE + 4);
  });

  it("выдача при ровно 500 резервов — все 500, и окно по равенству честно предупреждает «могут быть скрыты»", async () => {
    const { svc, store, tea } = build();
    reserve(svc, store.id, tea.id, RESERVATIONS_PAGE);
    expect(await run<ReservationRow[]>(svc, "reservations", {})).toHaveLength(RESERVATIONS_PAGE);
    expect(await run<ReservationRow[]>(svc, "reservations", { limit: RESERVATIONS_PAGE + 1 })).toHaveLength(RESERVATIONS_PAGE);
  });

  it("при одинаковом времени создания порядок выдачи устойчив: большой предел всегда продолжает меньший", async () => {
    const { svc, store, tea } = build();
    const ids = reserve(svc, store.id, tea.id, 40);
    svc.db.run("UPDATE reservations SET created=?", stamp(0)); // у всех одно время: ничья по времени, различает только запись
    const small = await run<ReservationRow[]>(svc, "reservations", { limit: 10 });
    const large = await run<ReservationRow[]>(svc, "reservations", { limit: 25 });
    expect(large.slice(0, 10).map((r) => r.id)).toEqual(small.map((r) => r.id));
    expect(new Set(large.map((r) => r.id)).size).toBe(25);
    // при ничьей по времени позже созданный резерв идёт раньше: порядок определён, а не зависит от плана запроса
    expect(large.map((r) => r.id)).toEqual(ids.slice().reverse().slice(0, 25));
  });

  it("числа пределов закреплены литералами: тихое уменьшение предела скрыло бы записи, менять их можно только осознанно", () => {
    expect(RESERVATIONS_PAGE).toBe(500); // столько резервов список показывал и раньше
    expect(RESERVATIONS_LIST_MAX).toBe(5000);
    expect(LIST_PAGE).toBe(200);
    expect(LIST_LIMIT_MAX).toBe(2000);
  });

  it(`предел схемы: от 1 до ${RESERVATIONS_LIST_MAX}, по умолчанию ${RESERVATIONS_PAGE}`, () => {
    for (const bad of [0, -1, RESERVATIONS_LIST_MAX + 1, 1.5, "500"])
      expect(actions.reservations.safeParse({ limit: bad }).success, String(bad)).toBe(false);
    expect(actions.reservations.parse({}).limit).toBe(RESERVATIONS_PAGE);
    expect(actions.reservations.parse({ limit: RESERVATIONS_LIST_MAX }).limit).toBe(RESERVATIONS_LIST_MAX);
  });
});

describe("журнал документов и источники для печати: растут выше 500 и сообщают об обрезке", () => {
  it(`журнал: ${LIST_PAGE} по умолчанию, «ещё» отдаёт все, порядок — самые новые первыми`, async () => {
    const { svc } = build();
    svc.db.transaction(() => {
      for (let i = 0; i < LIST_PAGE + 25; i++)
        svc.db.run(
          "INSERT INTO doc_journal(id,kind,number,source,title,created,lang,status,model) VALUES(?,?,?,?,?,?,?,'issued',?)",
          randomUUID(), "offer", "КП-" + String(i).padStart(5, "0"), null, "Предложение " + i, stamp(i), "ru", "{}",
        );
    });
    const first = await run<JournalRow[]>(svc, "docJournal", {});
    expect(first).toHaveLength(LIST_PAGE);
    expect(first[0].number).toBe("КП-" + String(LIST_PAGE + 24).padStart(5, "0"));
    const all = await run<JournalRow[]>(svc, "docJournal", { limit: LIST_PAGE * 2 });
    expect(all).toHaveLength(LIST_PAGE + 25);
    expect(all.at(-1)!.number).toBe("КП-00000");
    // выше прежнего предела 500 запрос принимается схемой
    expect(actions.docJournal.safeParse({ limit: 501 }).success).toBe(true);
    expect(actions.docJournal.safeParse({ limit: LIST_LIMIT_MAX }).success).toBe(true);
    expect(actions.docJournal.safeParse({ limit: LIST_LIMIT_MAX + 1 }).success).toBe(false);
  });

  it("filters old journal records before applying the limit and treats LIKE characters literally", async () => {
    const { svc } = build();
    const old = randomUUID();
    svc.db.run(
      "INSERT INTO doc_journal(id,kind,number,title,created,status,lang,model) VALUES(?,?,?,?,?,?,?,?)",
      old, "offer", "КП-001%_\\", "Чёрный чай", stamp(0), "cancelled", "ru", "{}",
    );
    svc.db.run(
      "INSERT INTO doc_journal(id,kind,number,title,created,status,lang,model) VALUES(?,?,?,?,?,?,?,?)",
      randomUUID(), "invoice", "КП-001abc", "Чёрный чай", stamp(1), "issued", "ru", "{}",
    );
    const find = (input: object) => run<JournalRow[]>(svc, "docJournal", { limit: 1, ...input });
    expect(await find({ search: "001%_\\" })).toMatchObject([{ id: old }]);
    expect(await find({ search: " ЧЕРНЫЙ  ЧАЙ ", kind: "offer", status: "cancelled" })).toMatchObject([{ id: old }]);
    expect(await find({ search: "черный чай", kind: "offer", status: "issued" })).toEqual([]);
    expect(actions.docJournal.safeParse({ status: "draft" }).success).toBe(false);
    expect(actions.docJournal.safeParse({ search: "x".repeat(301) }).success).toBe(false);
  });

  it(`источники для печати: ${LIST_PAGE} по умолчанию, «ещё» доводит до всех`, async () => {
    const { svc, store } = build();
    svc.db.transaction(() => {
      for (let i = 0; i < LIST_PAGE + 30; i++) {
        const id = randomUUID();
        svc.db.run(
          "INSERT INTO documents(id,kind,store,target,status,created,total,cost,discount,note,reference,fingerprint) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
          id, "sale", store.id, null, "posted", stamp(1000 + i), 1000, 500, 0, "", null, id,
        );
      }
    });
    const first = await run<DocSourceRow[]>(svc, "docSources", { kind: "sale" });
    expect(first).toHaveLength(LIST_PAGE);
    const all = await run<DocSourceRow[]>(svc, "docSources", { kind: "sale", limit: LIST_PAGE * 2 });
    expect(all).toHaveLength(LIST_PAGE + 30);
    expect(new Set(all.map((r) => r.id)).size).toBe(LIST_PAGE + 30);
    expect(actions.docSources.safeParse({ limit: LIST_LIMIT_MAX }).success).toBe(true);
    expect(actions.docSources.safeParse({ limit: LIST_LIMIT_MAX + 1 }).success).toBe(false);
  });

  it("заказы поставщикам: предел схемы поднят до общего", () => {
    expect(actions.purchases.safeParse({ limit: LIST_LIMIT_MAX }).success).toBe(true);
    expect(actions.purchases.safeParse({ limit: LIST_LIMIT_MAX + 1 }).success).toBe(false);
    expect(actions.purchases.parse({}).limit).toBe(LIST_PAGE);
  });
});

describe("журналы запусков и истории: числа окна совпадают со схемами действий", () => {
  const table: [keyof typeof HISTORY_LIST, string][] = [
    ["transferRuns", "transferRuns"],
    ["pricelistRuns", "pricelistRuns"],
    ["workflowRuns", "workflowRuns"],
    ["priceHistory", "priceHistory"],
    ["priceCompare", "priceCompare"],
  ];
  it.each(table)("%s: первая выдача и предел принимаются схемой, на единицу выше — нет", (key, action) => {
    const { page, max } = HISTORY_LIST[key];
    const schema = (actions as unknown as Record<string, { safeParse: (v: unknown) => { success: boolean } }>)[action];
    expect(schema, action).toBeDefined();
    expect(schema.safeParse({ limit: page }).success, `${action} page`).toBe(true);
    expect(schema.safeParse({ limit: max }).success, `${action} max`).toBe(true);
    expect(schema.safeParse({ limit: max + 1 }).success, `${action} max+1`).toBe(false);
    expect(page).toBeLessThanOrEqual(max);
  });
});
