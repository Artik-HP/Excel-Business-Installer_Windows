import { describe, it, expect, afterEach } from "vitest";
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Service } from "../src/core/service";
import {
  composePage,
  renderBody,
  renderParts,
} from "../src/core/documents/render";
import { imageType } from "../src/core/documents";
import type {
  CompanyProfile,
  DocBuild,
  DocCell,
  DocModel,
  DocNumber,
  DocSource,
  JournalRow,
} from "../src/shared/documents";
import type { PurchaseDetail } from "../src/shared/purchasing";

const dirs: string[] = [];
const services: Service[] = [];
afterEach(() => {
  for (const s of services.splice(0)) {
    try {
      s.db.close();
    } catch {
      /* already closed */
    }
  }
  for (const d of dirs.splice(0))
    fs.rmSync(d, { recursive: true, force: true });
});
const run = <T>(svc: Service, action: string, input: unknown, file?: string) =>
  svc.execute(action as never, input, file) as Promise<T>;
const at = (month: number, day: number) =>
  new Date(2026, month - 1, day, 12).toISOString();
const num = (c: DocCell) => (c as DocNumber).n;
const text = (c: DocCell) => (typeof c === "string" ? c : c.text);
/** Первая таблица документа. */
const firstTable = (b: DocBuild) => {
  const block = b.model.blocks.find((x) => x.type === "table");
  if (!block || block.type !== "table") throw new Error("no table");
  return block.table;
};
// Минимальные картинки: сигнатуры PNG и JPEG достаточно для проверки типа.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==",
  "base64",
);

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-doc-"));
  dirs.push(dir);
  const svc = new Service(dir);
  services.push(svc);
  const l = svc.ledger;
  const store = l.saveStore({
    name: "Центр",
    address: "Киев, Крещатик 1",
    contact: "+380 44 000 00 00",
    active: true,
  });
  const depot = l.saveStore({
    name: "Склад",
    address: "",
    contact: "",
    active: true,
  });
  const alpha = l.saveSupplier({
    name: "Альфа",
    contact: "Ольга",
    phone: "+380501112233",
    address: "Львов",
    paymentTerms: "14 дней",
  });
  const tea = l.saveProduct({
    sku: "T-1",
    name: "Чай чёрный",
    barcode: "4006381333931",
    category: "Чай",
    cost: 1000,
    price: 2000,
    supplier: alpha.id,
  });
  const coffee = l.saveProduct({
    sku: "C-1",
    name: "Кофе <b>зерновой</b>",
    category: "Кофе",
    cost: 3000,
    price: 5000,
    wholesale: 4200,
    supplier: alpha.id,
  });
  const post = (
    kind: string,
    extra: Record<string, unknown>,
    id = randomUUID(),
  ) => l.post({ id, kind, created: at(10, 1), ...extra } as never);
  const receipt = post("receipt", {
    store: store.id,
    lines: [
      { product: tea.id, qty: 20000 },
      { product: coffee.id, qty: 10000 },
    ],
  });
  const sale = post("sale", {
    store: store.id,
    created: at(10, 2),
    discount: 2000,
    lines: [
      { product: tea.id, qty: 5000 },
      { product: coffee.id, qty: 2000 },
    ],
  });
  const transfer = post("transfer", {
    store: store.id,
    target: depot.id,
    created: at(10, 3),
    lines: [{ product: tea.id, qty: 3000 }],
  });
  const adjustment = post("adjustment", {
    store: store.id,
    created: at(10, 4),
    note: "Годовая инвентаризация",
    lines: [
      { product: tea.id, qty: 10000 },
      { product: coffee.id, qty: 9000 },
    ],
  });
  return {
    svc,
    l,
    store,
    depot,
    alpha,
    tea,
    coffee,
    receipt,
    sale,
    transfer,
    adjustment,
  };
}
type Ctx = ReturnType<typeof setup>;
const posted = (c: Ctx, id: string): DocSource => ({ kind: "posted", id });
const build = (c: Ctx, source: DocSource, lang = "ru") =>
  run<DocBuild>(c.svc, "docBuild", { source, lang });
const create = (c: Ctx, source: DocSource, lang = "ru") =>
  run<DocBuild>(c.svc, "docCreate", { source, lang });

describe("Company profile and logo", () => {
  it("starts empty, saves requisites and keeps one row", async () => {
    const c = setup();
    const empty = await run<CompanyProfile>(c.svc, "companyGet", {});
    expect(empty.name).toBe("");
    expect(empty.logo).toBe("");
    const saved = await run<CompanyProfile>(c.svc, "companySave", {
      name: "ТОВ «Ромашка»",
      legalName: "Товариство «Ромашка»",
      taxId: "12345678",
      address: "Київ",
      phone: "+380",
      email: "a@b.ua",
      site: "",
      bank: "Банк",
      account: "UA00",
      footer: "Дякуємо!",
    });
    expect(saved.name).toBe("ТОВ «Ромашка»");
    expect(
      c.svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM company_profile")!.n,
    ).toBe(1);
  });

  it("accepts a PNG logo from a file and rejects other content", async () => {
    const c = setup();
    const file = path.join(dirs[0], "logo.png");
    fs.writeFileSync(file, PNG);
    const profile = await run<CompanyProfile>(c.svc, "companyLogo", {}, file);
    expect(profile.logo.startsWith("data:image/png;base64,")).toBe(true);
    const svg = path.join(dirs[0], "logo.svg");
    fs.writeFileSync(
      svg,
      '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>',
    );
    await expect(run(c.svc, "companyLogo", {}, svg)).rejects.toThrow(
      /PNG, JPEG, GIF или WebP/,
    );
    const big = path.join(dirs[0], "big.png");
    fs.writeFileSync(big, Buffer.concat([PNG, Buffer.alloc(600 * 1024)]));
    await expect(run(c.svc, "companyLogo", {}, big)).rejects.toThrow(/512 КБ/);
    // без файла (диалог отменён) ничего не меняется
    expect(await run(c.svc, "companyLogo", {})).toBeNull();
    expect((await run<CompanyProfile>(c.svc, "companyGet", {})).logo).toBe(
      profile.logo,
    );
    const cleared = await run<CompanyProfile>(c.svc, "companyLogoClear", {});
    expect(cleared.logo).toBe("");
  });

  it("recognises image types by their first bytes", () => {
    expect(imageType(PNG)).toBe("image/png");
    expect(imageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe(
      "image/jpeg",
    );
    expect(imageType(Buffer.from("GIF89a....", "latin1"))).toBe("image/gif");
    expect(imageType(Buffer.from("RIFF\0\0\0\0WEBPVP8 ", "latin1"))).toBe(
      "image/webp",
    );
    expect(imageType(Buffer.from("<svg"))).toBeNull();
    expect(imageType(Buffer.alloc(0))).toBeNull();
  });
});

describe("Purchase order", () => {
  it("builds the form with parties, amounts and totals, and marks a draft", async () => {
    const c = setup();
    const draft = await run<PurchaseDetail>(c.svc, "purchaseSave", {
      supplier: c.alpha.id,
      store: c.store.id,
      note: "Срочно",
      expected: "2026-10-20",
      lines: [
        { product: c.tea.id, qty: 10000 },
        { product: c.coffee.id, qty: 3000 },
      ],
    });
    const doc = await build(c, { kind: "purchaseOrder", id: draft.order.id });
    expect(doc.model.title).toBe("Заказ поставщику");
    expect(doc.model.number).toBe(draft.order.number);
    expect(doc.model.draft).toBe(true);
    expect(doc.model.parties[0].label).toBe("Поставщик");
    expect(doc.model.parties[0].lines).toEqual(
      expect.arrayContaining(["Альфа", "Ольга", "+380501112233", "Львов"]),
    );
    expect(doc.model.parties[1].lines).toContain("Киев, Крещатик 1");
    expect(doc.model.meta.map((m) => m.value)).toEqual(
      expect.arrayContaining(["Черновик", "14 дней"]),
    );
    const t = firstTable(doc);
    expect(t.rows).toHaveLength(2);
    // сумма позиции = цена × количество, итог = сумма позиций
    const amounts = t.rows.map((r) => num(r[7]));
    expect(t.totals && num(t.totals[7])).toBeCloseTo(
      amounts[0] + amounts[1],
      2,
    );
    expect(doc.model.notes).toBe("Срочно");
    // после утверждения водяной знак исчезает
    await run(c.svc, "purchaseApprove", { id: draft.order.id });
    expect(
      (await build(c, { kind: "purchaseOrder", id: draft.order.id })).model
        .draft,
    ).toBe(false);
  });

  it("is built in the requested language and stays out of the journal", async () => {
    const c = setup();
    const d = await run<PurchaseDetail>(c.svc, "purchaseSave", {
      supplier: c.alpha.id,
      store: c.store.id,
      lines: [{ product: c.tea.id, qty: 1000 }],
    });
    const source: DocSource = { kind: "purchaseOrder", id: d.order.id };
    expect((await build(c, source, "uk")).model.title).toBe(
      "Замовлення постачальнику",
    );
    expect((await build(c, source, "en")).model.title).toBe("Purchase order");
    expect(await run<JournalRow[]>(c.svc, "docJournal", {})).toHaveLength(0);
    await expect(
      build(c, { kind: "purchaseOrder", id: randomUUID() }),
    ).rejects.toThrow(/Заказ не найден/);
  });
});

describe("Stock documents and the journal", () => {
  it("shows a draft for a sale, refuses a file until it is issued, then numbers it once", async () => {
    const c = setup();
    const source = posted(c, c.sale.id);
    const draft = await build(c, source);
    expect(draft.model.title).toBe("Расходная накладная");
    expect(draft.model.draft).toBe(true);
    expect(draft.model.number).toBe("");
    expect(draft.journalId).toBeNull();
    const t = firstTable(draft);
    expect(t.columns.map((x) => x.label)).toContain("Скидка");
    // цена за единицу до скидки: (сумма + скидка) / количество
    expect(num(t.rows[0][5])).toBe(20);
    expect(num(t.rows[0][6])).toBe(10);
    expect(num(t.rows[0][7])).toBe(90);
    expect(t.totals && num(t.totals[t.totals.length - 1])).toBe(180);
    expect(draft.model.summary.map((s) => [s.label, num(s.value)])).toEqual([
      ["в том числе скидка", 20],
    ]);
    expect(draft.model.parties.map((p) => p.label)).toEqual([
      "Продавец",
      "Покупатель",
    ]);
    await expect(run(c.svc, "docHtml", { source, lang: "ru" })).rejects.toThrow(
      /Сначала сформируйте документ/,
    );
    const issued = await create(c, source);
    expect(issued.model.number).toMatch(/^SL-\d{4}-0001$/);
    expect(issued.model.draft).toBe(false);
    expect(issued.journalId).toBeTruthy();
    // повторное формирование не расходует номер
    const again = await create(c, source);
    expect(again.model.number).toBe(issued.model.number);
    expect(again.journalId).toBe(issued.journalId);
    // после формирования предпросмотр и печать берут документ из журнала
    expect((await build(c, source)).model.number).toBe(issued.model.number);
    expect(
      (await run<DocBuild>(c.svc, "docHtml", { source, lang: "ru" })).journalId,
    ).toBe(issued.journalId);
    // следующий документ того же вида получает следующий номер
    const second = c.l.post({
      id: randomUUID(),
      kind: "sale",
      store: c.store.id,
      created: at(10, 5),
      lines: [{ product: c.tea.id, qty: 1000 }],
    });
    expect((await create(c, posted(c, second.id))).model.number).toMatch(
      /-0002$/,
    );
  });

  it("keeps an issued document unchanged when the catalogue changes later", async () => {
    const c = setup();
    const issued = await create(c, posted(c, c.sale.id));
    c.l.saveProduct({ ...c.tea, name: "Совсем другое название" });
    const reopened = await build(c, { kind: "journal", id: issued.journalId! });
    expect(JSON.stringify(reopened.model)).toContain("Чай чёрный");
    expect(JSON.stringify(reopened.model)).not.toContain("Совсем другое");
    // в журнале нет полей, которые можно менять задним числом
    expect(() =>
      c.svc.db.run(
        "UPDATE doc_journal SET title='x' WHERE id=?",
        issued.journalId!,
      ),
    ).toThrow(/изменять нельзя/);
    expect(() =>
      c.svc.db.run("DELETE FROM doc_journal WHERE id=?", issued.journalId!),
    ).toThrow(/не удаляются/);
  });

  it("cancels a document once and keeps it listed", async () => {
    const c = setup();
    const issued = await create(c, posted(c, c.sale.id));
    const list = await run<JournalRow[]>(c.svc, "docCancel", {
      id: issued.journalId,
    });
    expect(list[0].status).toBe("cancelled");
    await expect(
      run(c.svc, "docCancel", { id: issued.journalId }),
    ).rejects.toThrow(/уже отменён/);
    const reopened = await build(c, { kind: "journal", id: issued.journalId! });
    expect(reopened.model.meta.at(-1)?.value).toBe("Отменён");
    expect(reopened.model.number).toBe(issued.model.number);
    await expect(run(c.svc, "docCancel", { id: randomUUID() })).rejects.toThrow(
      /не найден/,
    );
  });

  it("describes a receipt with the supplier, order and invoice number", async () => {
    const c = setup();
    const po = await run<PurchaseDetail>(c.svc, "purchaseSave", {
      supplier: c.alpha.id,
      store: c.depot.id,
      lines: [{ product: c.tea.id, qty: 4000 }],
    });
    await run(c.svc, "purchaseApprove", { id: po.order.id });
    await run(c.svc, "purchaseSend", { id: po.order.id, confirm: true });
    const receiptId = randomUUID();
    await run(c.svc, "purchaseReceive", {
      id: po.order.id,
      receipt: receiptId,
      invoice: "ПН-77",
      lines: [{ product: c.tea.id, qty: 4000 }],
    });
    const doc = await build(c, posted(c, receiptId));
    expect(doc.model.title).toBe("Приходная накладная");
    expect(doc.model.parties.map((p) => p.label)).toEqual([
      "Поставщик",
      "Получатель",
    ]);
    expect(doc.model.meta).toEqual(
      expect.arrayContaining([
        { label: "Основание", value: `Заказ поставщику ${po.order.number}` },
        { label: "Накладная поставщика", value: "ПН-77" },
      ]),
    );
    // поступление без заказа — без сведений о поставщике
    const plain = await build(c, posted(c, c.receipt.id));
    expect(plain.model.parties.map((p) => p.label)).toEqual(["Получатель"]);
  });

  it("builds a stocktaking act with book and counted quantities", async () => {
    const c = setup();
    const doc = await build(c, posted(c, c.adjustment.id));
    expect(doc.model.title).toBe("Акт инвентаризации");
    expect(doc.model.notes).toBe("Годовая инвентаризация");
    const t = firstTable(doc);
    expect(t.columns.map((x) => x.label).slice(4)).toEqual([
      "По учёту",
      "Фактически",
      "Разница, кол-во",
      "Разница, сумма",
    ]);
    const tea = t.rows.find((r) => r[1] === "T-1")!;
    // было 12 (20 − 5 − 3), посчитали 10: недостача 2 по цене 10,00
    expect([num(tea[4]), num(tea[5]), num(tea[6]), num(tea[7])]).toEqual([
      12, 10, -2, -20,
    ]);
    const coffee = t.rows.find((r) => r[1] === "C-1")!;
    expect([
      num(coffee[4]),
      num(coffee[5]),
      num(coffee[6]),
      num(coffee[7]),
    ]).toEqual([8, 9, 1, 30]);
    expect(t.totals && num(t.totals[7])).toBe(10);
    expect(doc.model.signatures).toEqual([
      "Члены комиссии",
      "Материально ответственное лицо",
    ]);
  });

  it("shows both points and the state of a transfer", async () => {
    const c = setup();
    const inTransit = await build(c, posted(c, c.transfer.id));
    expect(inTransit.model.parties.map((p) => [p.label, p.lines[0]])).toEqual([
      ["Откуда", "Центр"],
      ["Куда", "Склад"],
    ]);
    expect(inTransit.model.meta[0]).toEqual({
      label: "Статус",
      value: "В пути",
    });
    c.l.receiveTransfer(c.transfer.id);
    expect((await build(c, posted(c, c.transfer.id))).model.meta[0].value).toBe(
      "Получено",
    );
  });

  it("builds returns and refuses documents without a form", async () => {
    const c = setup();
    const line = c.l.lines(c.sale.id)[0];
    const ret = c.l.returnSale({
      id: randomUUID(),
      sale: c.sale.id,
      lines: [{ line: line.id, qty: 1000 }],
    });
    const doc = await build(c, posted(c, ret.id));
    expect(doc.model.title).toBe("Возврат от покупателя");
    expect(doc.model.notes).toBe("");
    expect(doc.model.meta[0].label).toBe("Основание");
    expect((await build(c, posted(c, c.sale.id), "en")).model.title).toBe(
      "Delivery note",
    );
    await expect(build(c, posted(c, randomUUID()))).rejects.toThrow(
      /Документ не найден/,
    );
  });
});

describe("Commercial offer and invoice", () => {
  const data = {
    customer: "ТОВ «Клієнт»",
    customerDetails: "Одеса\nЄДРПОУ 1",
    validUntil: "2026-11-01",
    note: "Доставка за наш рахунок",
    lines: [
      { sku: "A-1", name: "Позиція A", unit: "шт", qty: 2500, price: 10050 },
      { sku: "", name: "Послуга", unit: "", qty: 1000, price: 99999 },
    ],
  };

  it("calculates exact amounts and numbers the two kinds separately", async () => {
    const c = setup();
    await run(c.svc, "companySave", {
      name: "Ромашка",
      legalName: "ТОВ Ромашка",
      taxId: "777",
      address: "",
      phone: "",
      email: "",
      site: "",
      bank: "ПриватБанк",
      account: "UA123",
      footer: "",
    });
    const draft = await build(c, { kind: "invoice", data });
    expect(draft.model.draft).toBe(true);
    expect(draft.model.parties.map((p) => p.label)).toEqual([
      "Покупатель",
      "Реквизиты для оплаты",
    ]);
    expect(draft.model.parties[0].lines).toEqual([
      "ТОВ «Клієнт»",
      "Одеса",
      "ЄДРПОУ 1",
    ]);
    expect(draft.model.parties[1].lines).toEqual([
      "ТОВ Ромашка",
      "ПриватБанк",
      "Счёт / IBAN: UA123",
    ]);
    const t = firstTable(draft);
    // 2,5 × 100,50 = 251,25; 1 × 999,99 = 999,99
    expect(t.rows.map((r) => num(r[6]))).toEqual([251.25, 999.99]);
    expect(draft.model.summary[0]).toMatchObject({
      label: "Всего к оплате",
      strong: true,
    });
    expect(num(draft.model.summary[0].value)).toBeCloseTo(1251.24, 2);
    const invoice = await create(c, { kind: "invoice", data });
    const offer = await create(c, { kind: "offer", data });
    expect(invoice.model.number).toMatch(/^IV-\d{4}-0001$/);
    expect(offer.model.number).toMatch(/^OF-\d{4}-0001$/);
    expect(offer.model.title).toBe("Коммерческое предложение");
    expect(offer.model.parties).toHaveLength(1);
    expect(offer.model.meta.some((m) => m.label === "Действительно до")).toBe(
      true,
    );
    // каждое формирование — новый документ
    expect((await create(c, { kind: "invoice", data })).model.number).toMatch(
      /-0002$/,
    );
    const list = await run<JournalRow[]>(c.svc, "docJournal", {});
    expect(list.map((r) => r.kind).sort()).toEqual([
      "invoice",
      "invoice",
      "offer",
    ]);
    expect(
      await run<JournalRow[]>(c.svc, "docJournal", { kind: "offer" }),
    ).toHaveLength(1);
  });

  it("does not number kinds that are built on demand", async () => {
    const c = setup();
    await expect(
      create(c, {
        kind: "priceList",
        priceKind: "retail",
        inStockOnly: false,
        barcode: true,
      }),
    ).rejects.toThrow(/не получает номера/);
  });
});

describe("Price list and price tags", () => {
  it("lists active products with filters, price kind and barcode column", async () => {
    const c = setup();
    const all = await build(c, {
      kind: "priceList",
      priceKind: "retail",
      inStockOnly: false,
      barcode: true,
    });
    const t = firstTable(all);
    expect(t.columns.map((x) => x.label)).toEqual([
      "№",
      "Артикул",
      "Штрихкод",
      "Наименование",
      "Категория",
      "Ед.",
      "Цена",
    ]);
    // категории по алфавиту: Кофе, Чай
    expect(t.rows.map((r) => r[1])).toEqual(["C-1", "T-1"]);
    expect(t.rows[1][2]).toBe("4006381333931");
    const wholesale = firstTable(
      await build(c, {
        kind: "priceList",
        priceKind: "wholesale",
        inStockOnly: false,
        barcode: false,
      }),
    );
    expect(wholesale.columns.map((x) => x.label)).not.toContain("Штрихкод");
    expect(num(wholesale.rows[0][5])).toBe(42);
    // у чая оптовой цены нет — прочерк, а не 0,00
    expect(wholesale.rows[1][5]).toBe("—");
    const tea = firstTable(
      await build(c, {
        kind: "priceList",
        category: "Чай",
        priceKind: "retail",
        inStockOnly: false,
        barcode: false,
      }),
    );
    expect(tea.rows).toHaveLength(1);
    expect(tea.columns.map((x) => x.label)).not.toContain("Категория");
    // товар без остатка не попадает в «только в наличии»
    c.l.saveProduct({ sku: "N-1", name: "Нет на складе", cost: 1, price: 2 });
    const stocked = firstTable(
      await build(c, {
        kind: "priceList",
        store: c.store.id,
        priceKind: "retail",
        inStockOnly: true,
        barcode: false,
      }),
    );
    expect(stocked.rows.map((r) => r[1])).toEqual(["C-1", "T-1"]);
  });

  it("shortens the preview but not the file", async () => {
    const c = setup();
    for (let i = 0; i < 250; i++)
      c.l.saveProduct({ sku: `P-${i}`, name: `Товар ${i}`, cost: 1, price: 2 });
    const source: DocSource = {
      kind: "priceList",
      priceKind: "retail",
      inStockOnly: false,
      barcode: false,
    };
    const preview = await build(c, source);
    expect(firstTable(preview).rows).toHaveLength(200);
    const note = preview.model.blocks.at(-1);
    expect(note).toMatchObject({ type: "text" });
    expect(note && note.type === "text" && note.text).toBe(
      "Показаны первые 200 из 252 строк. В файле PDF и XLSX — все строки.",
    );
    const full = await run<DocBuild>(c.svc, "docHtml", { source, lang: "ru" });
    expect(firstTable(full).rows).toHaveLength(252);
  });

  it("chooses a suitable code for every tag", async () => {
    const c = setup();
    const cyr = c.l.saveProduct({
      sku: "САХ-1",
      name: "Сахар",
      cost: 1,
      price: 2,
    });
    const items = [
      { product: c.tea.id, copies: 2 },
      { product: c.coffee.id, copies: 1 },
      { product: cyr.id, copies: 1 },
    ];
    const tags = async (extra: Record<string, unknown>) => {
      const doc = await build(c, {
        kind: "priceTags",
        items,
        layout: "a4-3x8",
        code: "auto",
        showSku: true,
        ...extra,
      } as DocSource);
      const block = doc.model.blocks[0];
      if (block.type !== "tags") throw new Error("no tags");
      return block.tags;
    };
    const auto = await tags({});
    expect(auto).toHaveLength(4);
    expect(auto.map((t) => t.code?.format)).toEqual([
      "ean13",
      "ean13",
      "code128",
      "qr",
    ]);
    expect(auto[0].price).toMatch(/20,00/);
    expect((await tags({ code: "none" })).every((t) => t.code === null)).toBe(
      true,
    );
    expect(
      (await tags({ code: "qr" })).every((t) => t.code?.format === "qr"),
    ).toBe(true);
    expect(
      (await tags({ code: "code128" })).map((t) => t.code?.format),
    ).toEqual(["code128", "code128", "code128", "qr"]);
    expect((await tags({ showSku: false }))[0].sku).toBe("");
    // рулонная этикетка: страница равна размеру этикетки
    const roll = await build(c, {
      kind: "priceTags",
      items,
      layout: "roll-58x40",
      code: "auto",
      showSku: true,
    });
    expect(roll.model.page).toMatchObject({ width: 58, height: 40, margin: 0 });
    expect(roll.pageCss).toBe("@page{size:58mm 40mm;margin:0}");
    expect(roll.model.disclaimer).toBe("");
    await expect(
      build(c, {
        kind: "priceTags",
        items: [
          { product: c.tea.id, copies: 500 },
          ...Array.from({ length: 11 }, () => ({
            product: c.coffee.id,
            copies: 500,
          })),
        ],
        layout: "a4-3x8",
        code: "auto",
        showSku: true,
      }),
    ).rejects.toThrow(/не более 5000/);
  });
});

describe("Reports", () => {
  it("prints a standard report as a table with formatted numbers", async () => {
    const c = setup();
    const doc = await build(c, { kind: "report", report: "stock" });
    expect(doc.model.title).toBe("Остатки по точкам");
    const t = firstTable(doc);
    expect(t.rows.length).toBeGreaterThan(0);
    // числовые столбцы выровнены вправо, текстовые — влево
    expect(t.columns[0].align).toBeUndefined();
    expect(t.columns.some((x) => x.align === "right")).toBe(true);
    expect(doc.model.meta[0]).toEqual({
      label: "Период",
      value: "за всё время",
    });
    const uk = await build(c, { kind: "report", report: "sales" }, "uk");
    expect(uk.model.title).toBe("Продажі");
    expect(uk.model.meta[0].value).toBe("за весь час");
  });

  it("prints a builder report with labels in the document language", async () => {
    const c = setup();
    const definition = {
      dataset: "sales",
      groupBy: ["category"],
      measures: ["revenue", "margin"],
      filters: {},
      limit: 500,
      chart: "table",
    };
    const ru = await build(c, { kind: "builder", definition } as DocSource);
    expect(firstTable(ru).columns.map((x) => x.label)).toEqual([
      "Категория",
      "Выручка",
      "Маржа, %",
    ]);
    const en = await build(
      c,
      { kind: "builder", definition } as DocSource,
      "en",
    );
    expect(firstTable(en).columns.map((x) => x.label)).toEqual([
      "Category",
      "Revenue",
      "Margin, %",
    ]);
    const t = firstTable(en);
    expect(t.totals?.[0]).toBe("Total");
    // выручка по чаю: 5 × 20,00 − скидка 10,00 = 90,00; по кофе: 2 × 50,00 − 10,00 = 90,00
    const byName = Object.fromEntries(
      t.rows.map((r) => [text(r[0]), num(r[1])]),
    );
    expect(byName).toEqual({ Чай: 90, Кофе: 90 });
    expect(t.totals && num(t.totals[1])).toBe(180);
  });

  it("shows the builder dates as local calendar days and fills an open end with today", async () => {
    const c = setup();
    const definition = (filters: Record<string, string>) =>
      ({
        kind: "builder",
        definition: {
          dataset: "sales",
          groupBy: [],
          measures: ["revenue"],
          filters,
          limit: 500,
          chart: "table",
        },
      }) as DocSource;
    const closed = await build(
      c,
      definition({ from: "2026-10-01", to: "2026-10-31" }),
    );
    expect(closed.model.meta.find((m) => m.label === "Период")?.value).toBe(
      "01.10.2026 — 31.10.2026",
    );
    const open = await build(c, definition({ from: "2026-10-01" }));
    const today = new Date().toLocaleDateString("ru-RU", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
    expect(open.model.meta.find((m) => m.label === "Период")?.value).toBe(
      `01.10.2026 — ${today}`,
    );
  });

  it("translates unit codes in standard report tables", async () => {
    const c = setup();
    const ru = firstTable(await build(c, { kind: "report", report: "stock" }));
    const unit = ru.rows.map(
      (r) => r[ru.columns.findIndex((x) => x.label === "Единица")],
    );
    expect(unit.length).toBeGreaterThan(0);
    expect(unit.every((u) => u === "шт")).toBe(true);
    const en = firstTable(
      await build(c, { kind: "report", report: "stock" }, "en"),
    );
    expect(
      en.rows.every(
        (r) => r[en.columns.findIndex((x) => x.label === "Единица")] === "pcs",
      ),
    ).toBe(true);
  });

  it("prints a management report with changes against the previous period", async () => {
    const c = setup();
    c.l.post({
      id: randomUUID(),
      kind: "sale",
      store: c.store.id,
      created: at(9, 20),
      lines: [{ product: c.tea.id, qty: 1000 }],
    });
    const doc = await build(c, {
      kind: "management",
      from: new Date(2026, 9, 1).toISOString(),
      to: new Date(2026, 9, 31, 23, 59, 59).toISOString(),
    });
    expect(doc.model.title).toBe("Отчёт руководству");
    const kpis = doc.model.blocks[0];
    if (kpis.type !== "kpis") throw new Error("no kpis");
    expect(kpis.items.map((k) => k.label)).toEqual([
      "Выручка",
      "Валовая прибыль",
      "Маржа",
      "Продажи",
      "Средний чек",
      "Стоимость запасов",
    ]);
    // октябрь: 180,00 против сентября 20,00 → +800 %
    expect(kpis.items[0].value).toMatch(/180,00/);
    expect(kpis.items[0].delta).toContain("+800,0%");
    expect(kpis.items[0].trend).toBe("up");
    expect(
      doc.model.blocks.filter((b) => b.type === "table").length,
    ).toBeGreaterThanOrEqual(2);
  });
});

describe("Rendering", () => {
  const model = (over: Partial<DocModel> = {}): DocModel => ({
    version: 1,
    kind: "priceList",
    lang: "ru",
    title: "Прайс <script>alert(1)</script>",
    number: "A&B-1",
    date: "01.10.2026",
    company: {
      name: 'ООО "Тест" <img src=x onerror=alert(1)>',
      lines: ["Адрес & улица"],
    },
    parties: [{ label: "Поставщик", lines: ["<b>жирный</b>"] }],
    meta: [{ label: 'a"b', value: "'; DROP TABLE x;--" }],
    blocks: [
      {
        type: "table",
        table: {
          columns: [{ label: "Название" }, { label: "Цена", align: "right" }],
          rows: [
            ["Кофе <b>зерновой</b>", { n: 1, text: "1,00 ₴", fmt: "money" }],
          ],
        },
      },
    ],
    summary: [],
    notes: "<iframe src=//evil></iframe>",
    signatures: ["Подпись"],
    footer: "",
    disclaimer: "",
    page: { width: 210, height: 297, landscape: false, margin: 12 },
    draft: false,
    ...over,
  });

  it("escapes every piece of text and never produces a script", () => {
    const html = renderBody(model());
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<img src=x/i);
    expect(html).not.toMatch(/<iframe/i);
    expect(html).not.toContain("<b>жирный</b>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("Кофе &lt;b&gt;зерновой&lt;/b&gt;");
    expect(html).toContain("A&amp;B-1");
    expect(html).toContain("a&quot;b");
    expect(html).toContain("&#39;; DROP TABLE x;--");
    expect(html).toContain("1,00 ₴");
    const page = composePage(renderParts(model()));
    expect(page.startsWith("<!doctype html>")).toBe(true);
    expect(page).toContain(
      "<title>A&amp;B-1 Прайс &lt;script&gt;alert(1)&lt;/script&gt;</title>",
    );
    expect(page).not.toMatch(/<script/i);
  });

  it("accepts only image data URLs as a logo", () => {
    const ok = `data:image/png;base64,${PNG.toString("base64")}`;
    expect(renderBody(model(), { logo: ok })).toContain(
      `<img class="sfd-logo" alt="" src="${ok}">`,
    );
    for (const bad of [
      "javascript:alert(1)",
      "https://evil.example/x.png",
      'data:image/png;base64,AAAA" onerror="alert(1)',
      "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
      "data:text/html;base64,PHNjcmlwdD4=",
    ])
      expect(renderBody(model(), { logo: bad })).not.toContain("<img");
  });

  it("adds a watermark to drafts, print rules to the page and a footer with the number", () => {
    expect(renderBody(model({ draft: true }))).toContain(
      '<div class="sfd-watermark">ЧЕРНОВИК</div>',
    );
    expect(renderBody(model({ draft: true, lang: "en" }))).toContain(">DRAFT<");
    expect(renderBody(model())).not.toContain("sfd-watermark");
    const css = renderParts(model()).pageCss;
    expect(css).toContain("size:210mm 297mm");
    // «&», «<», «>» записаны кодами CSS, чтобы название не могло закрыть элемент <style>
    expect(css).toContain(
      '@bottom-left{content:"A\\26 B-1 · Прайс \\3c script\\3e alert(1)\\3c /script\\3e "',
    );
    expect(css).not.toContain("<");
    expect(css).toContain(
      'content:"Стр." " " counter(page) " / " counter(pages)',
    );
    // кавычки и обратная косая в названии не ломают правило
    const odd = renderParts(model({ number: 'N"1\\' })).pageCss;
    expect(odd).toContain('content:"N\\"1\\\\ · ');
  });

  it("splits tags into sheets with the label grid and no header", () => {
    const tag = {
      name: "Чай",
      price: "20,00 ₴",
      sku: "T-1",
      unit: "шт",
      code: { format: "ean13" as const, value: "4006381333931" },
    };
    const html = renderBody(
      model({
        kind: "priceTags",
        blocks: [
          {
            type: "tags",
            layout: "a4-3x8",
            tags: Array.from({ length: 30 }, () => tag),
          },
        ],
      }),
    );
    expect((html.match(/class="sfd-sheet"/g) ?? []).length).toBe(2);
    expect((html.match(/class="sfd-tag"/g) ?? []).length).toBe(30);
    expect(html).toContain("grid-template-columns:repeat(3,70mm)");
    expect(html).toContain("grid-auto-rows:37mm");
    expect(html).not.toContain("sfd-head");
    expect(html).toContain('<svg class="sfd-code"');
    // цифры под штрихкодом — обычный текст, а не часть растягиваемой картинки
    expect(html).toContain('<span class="sfd-code-text">4006381333931</span>');
  });
});

describe("XLSX", () => {
  it("writes numbers as numbers, a totals row and the header block", async () => {
    const c = setup();
    await run(c.svc, "companySave", {
      name: "Ромашка",
      legalName: "",
      taxId: "",
      address: "Київ",
      phone: "",
      email: "",
      site: "",
      bank: "",
      account: "",
      footer: "Дякуємо",
    });
    const issued = await create(c, posted(c, c.sale.id));
    const file = path.join(dirs[0], "doc.xlsx");
    expect(
      await run(
        c.svc,
        "docXlsx",
        { source: { kind: "journal", id: issued.journalId }, lang: "ru" },
        file,
      ),
    ).toBe(file);
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(file);
    const sheet = book.worksheets[0];
    expect(sheet.name).toBe("Расходная накладная");
    // Пустые строки-разделители eachRow пропускает, поэтому запоминаем настоящие номера строк.
    const rows: unknown[][] = [];
    const numbers: number[] = [];
    sheet.eachRow((row, n) => {
      rows.push((row.values as unknown[]).slice(1));
      numbers.push(n);
    });
    expect(rows[0]).toEqual(["Ромашка"]);
    const title = rows.find((r) => r[0] === "Расходная накладная");
    expect(title?.[1]).toContain(issued.model.number);
    const head = rows.findIndex((r) => r[0] === "№");
    expect(rows[head]).toEqual([
      "№",
      "Артикул",
      "Наименование",
      "Ед.",
      "Кол-во",
      "Цена",
      "Скидка",
      "Сумма",
    ]);
    const tea = rows[head + 1];
    expect(tea.slice(1, 3)).toEqual(["T-1", "Чай чёрный"]);
    expect(tea.slice(4)).toEqual([5, 20, 10, 90]);
    const totals = rows[head + 3];
    expect(totals[2]).toBe("Итого");
    expect(totals[7]).toBe(180);
    // числа записаны числами с форматом, шапка таблицы залита цветом
    const teaRow = sheet.getRow(numbers[head + 1]);
    expect(teaRow.getCell(6).numFmt).toBe("#,##0.00");
    expect(teaRow.getCell(5).numFmt).toBe("#,##0.###");
    expect(sheet.getRow(numbers[head]).getCell(1).fill).toMatchObject({
      type: "pattern",
    });
    expect(rows.flat().some((v) => v === "Дякуємо")).toBe(true);
    expect(
      rows
        .flat()
        .some(
          (v) => typeof v === "string" && v.startsWith("Документ сформирован"),
        ),
    ).toBe(true);
  });

  it("cancels a save without a file and refuses a draft", async () => {
    const c = setup();
    const source = posted(c, c.sale.id);
    expect(await run(c.svc, "docXlsx", { source, lang: "ru" })).toBeNull();
    await expect(
      run(
        c.svc,
        "docXlsx",
        { source, lang: "ru" },
        path.join(dirs[0], "x.xlsx"),
      ),
    ).rejects.toThrow(/Сначала сформируйте/);
    expect(fs.existsSync(path.join(dirs[0], "x.xlsx"))).toBe(false);
  });

  it("writes tags and a builder report", async () => {
    const c = setup();
    const file = path.join(dirs[0], "tags.xlsx");
    await run(
      c.svc,
      "docXlsx",
      {
        source: {
          kind: "priceTags",
          items: [{ product: c.tea.id, copies: 2 }],
          layout: "a4-3x8",
          code: "auto",
          showSku: true,
        },
        lang: "en",
      },
      file,
    );
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(file);
    const values: unknown[] = [];
    book.worksheets[0].eachRow((r) =>
      values.push(...(r.values as unknown[]).slice(1)),
    );
    expect(values.filter((v) => v === "Чай чёрный")).toHaveLength(2);
    expect(values).toContain("4006381333931");
  });
});

describe("Migration", () => {
  it("creates the profile row and the journal on a fresh database", () => {
    const c = setup();
    const tables = c.svc.db
      .all<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('company_profile','doc_journal')",
      )
      .map((r) => r.name)
      .sort();
    expect(tables).toEqual(["company_profile", "doc_journal"]);
    expect(
      c.svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM company_profile")!.n,
    ).toBe(1);
    expect(() =>
      c.svc.db.run("INSERT INTO company_profile(id) VALUES(2)"),
    ).toThrow();
  });
});
