import path from "node:path";
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import { Service } from "../src/core/service";
import type { Validation } from "../src/shared/contracts";
import { unitDirectory } from "./unit-directory";

let svc: Service;
afterEach(() => {
  svc.workflow.dispose();
  svc.db.close();
});

async function setup(rows: (string | number)[][] = [["00123", 2, 9], ["KG", 1.25, 7]]) {
  const dir = unitDirectory("sf-stock-review-");
  svc = new Service(dir);
  const store = svc.ledger.saveStore({ name: "Центр", address: "", contact: "", active: true });
  const tea = svc.ledger.saveProduct({ sku: "00123", name: "Чай", cost: 200 });
  const coffee = svc.ledger.saveProduct({ sku: "KG", name: "Кофе", unit: "kg", cost: 100 });
  const post = (kind: "receipt" | "writeoff", qty: number) => svc.ledger.post({
    id: randomUUID(), kind, store: store.id, lines: [{ product: tea.id, qty }],
  });
  post("receipt", 10000);
  svc.ledger.reserve({ id: randomUUID(), store: store.id, product: tea.id, qty: 3000, customer: "", note: "" });
  const file = path.join(dir, "count.xlsx");
  await svc.excel.write(file, ["SKU", "Количество", "Закупочная цена"], rows);
  const opened = await svc.excel.open(file);
  const request = {
    token: opened.token, sheet: opened.sheets[0].name, store: store.id,
    mapping: { sku: "SKU", quantity: "Количество", cost: "Закупочная цена" },
    mode: "stock" as const, policy: "create" as const,
  };
  return { request, store, tea, coffee, post, file };
}

const validate = async (input: unknown) => await svc.execute("excelValidate", input) as Validation;

it("shows inventory effects without writing and applies exactly the reviewed count", async () => {
  const { request, store, tea, coffee } = await setup();
  const revision = svc.db.revision;
  const validation = await validate(request);
  expect(validation.stockReview).toMatchObject({ storeName: "Центр", differences: 2, reserveShortages: 1,
    rows: [
      { sourceRow: 2, sku: "00123", onHand: 10000, counted: 2000, difference: -8000, reserved: 3000, valueChange: -1600 },
      { sourceRow: 3, sku: "KG", onHand: 0, counted: 1250, difference: 1250, reserved: 0, valueChange: 875 },
    ],
  });
  expect(svc.db.revision).toBe(revision);
  const importRequest = { ...request, id: randomUUID(), stockReviewHash: validation.stockReview?.hash };
  await expect(svc.execute("excelCommit", importRequest)).resolves.toContain("2");
  expect(svc.ledger.balance(store.id, tea.id)).toEqual({ qty: 2000, value: 400 });
  expect(svc.ledger.balance(store.id, coffee.id)).toEqual({ qty: 1250, value: 875 });
  await expect(svc.execute("excelCommit", { ...importRequest, id: randomUUID() })).rejects.toThrow(/уже проведён/);
});

it("requires stock review at the normal boundary and rejects movements with the same net quantity", async () => {
  const { request, tea, store, post } = await setup();
  const validation = await validate(request);
  const importRequest = { ...request, id: randomUUID() };
  await expect(svc.execute("excelCommit", importRequest)).rejects.toThrow(/сверку/);
  await expect(svc.execute("excelValidate", request, undefined, undefined, undefined, ["data"])).rejects.toThrow(/прав/);
  await expect(svc.execute("excelCommit", { ...importRequest, stockReviewHash: validation.stockReview?.hash },
    undefined, undefined, undefined, ["data"])).rejects.toThrow(/прав/);
  post("receipt", 1000);
  post("writeoff", 1000);
  await expect(svc.execute("excelCommit", { ...importRequest, stockReviewHash: validation.stockReview?.hash })).rejects.toThrow(/изменились/);
  expect(svc.ledger.balance(store.id, tea.id)).toEqual({ qty: 10000, value: 2000 });
  expect(svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM imports")?.n).toBe(0);
});

it("requires another review after reservation or working-book changes and accepts explicit zero", async () => {
  const { request, store, tea } = await setup([["00123", 0, 9]]);
  const first = (await validate(request)).stockReview!;
  expect(first.rows[0]).toMatchObject({ counted: 0 });
  svc.ledger.reserve({ id: randomUUID(), store: store.id, product: tea.id, qty: 1000, customer: "", note: "" });
  const commit = (stockReviewHash: string) => svc.execute("excelCommit", { ...request, id: randomUUID(), stockReviewHash });
  await expect(commit(first.hash)).rejects.toThrow(/изменились/);
  const second = (await validate(request)).stockReview!;
  svc.excel.edit({ token: request.token, sheet: request.sheet, row: 0, column: 1, value: "1" });
  await expect(commit(second.hash)).rejects.toThrow(/изменились/);
  expect(svc.ledger.balance(store.id, tea.id).qty).toBe(10000);
});

it("keeps invalid import rows in validation without offering an applicable review", async () => {
  const { request } = await setup([["00123", "", 9], ["KG", 1, 7]]);
  const result = await validate(request);
  expect(result.errors).toMatchObject([{ row: 2 }]);
  expect(result.stockReview).toBeUndefined();
});

it("rejects a modified source file and an all-matching adjustment", async () => {
  const { request, tea, store, file } = await setup([["00123", 10, 9]]);
  const review = (await validate(request)).stockReview!;
  expect(review.differences).toBe(0);
  const commit = { ...request, id: randomUUID(), stockReviewHash: review.hash };
  await expect(svc.execute("excelCommit", commit)).rejects.toThrow(/Расхождений нет/);
  await fs.appendFile(file, "changed");
  await expect(svc.execute("excelCommit", commit)).rejects.toThrow(/Исходный файл изменился/);
  expect(svc.ledger.balance(store.id, tea.id).qty).toBe(10000);
});

it("returns all review rows through bounded pages with the original row numbers", async () => {
  const rows = [["00123", 2, 9]];
  for (let i = 0; i < 102; i++) rows.push([`SKU-${i}`, 1, 2]);
  const { request } = await setup(rows);
  for (let i = 0; i < 102; i++) svc.ledger.saveProduct({ sku: `SKU-${i}`, name: `Товар ${i}` });
  const review = (await validate(request)).stockReview!;
  expect(review.total).toBe(103);
  expect(review.rows).toHaveLength(100);
  await expect(svc.execute("excelStockReviewRows", { hash: review.hash, offset: 100 })).resolves.toMatchObject([
    { sourceRow: 102, sku: "SKU-99" }, { sourceRow: 103, sku: "SKU-100" }, { sourceRow: 104, sku: "SKU-101" },
  ]);
  await expect(svc.execute("excelStockReviewRows", { hash: review.hash }, undefined, undefined, undefined, ["data"])).rejects.toThrow(/прав/);
});

it("rolls back the reviewed import if the user cancels after the first adjustment", async () => {
  const { request, store, tea, coffee } = await setup();
  const review = (await validate(request)).stockReview!;
  const id = randomUUID();
  svc.excel.progress = (phase) => { if (phase === "import") svc.excel.cancelled = true; };
  await expect(svc.execute("excelCommit", { ...request, id, stockReviewHash: review.hash })).rejects.toThrow(/откачены/);
  expect(svc.ledger.balance(store.id, tea.id)).toEqual({ qty: 10000, value: 2000 });
  expect(svc.ledger.balance(store.id, coffee.id)).toEqual({ qty: 0, value: 0 });
  expect(svc.db.one("SELECT id FROM imports WHERE id=?", id)).toBeUndefined();
});
