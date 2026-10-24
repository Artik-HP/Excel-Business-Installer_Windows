import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import ExcelJS from "exceljs";
import { Service } from "../src/core/service";
import { analyze } from "../src/core/trading/planner";
import { demandHistory } from "../src/core/trading/demand-history";
import { calendarDay } from "../src/core/trading/dates";
import type { Action } from "../src/shared/contracts";
import type {
  MonthHistory,
  TradeTable,
  TradeView,
  TradePlan,
  TradeTransferBatch,
  TradeTransferPreview,
} from "../src/shared/trading";

const roots: string[] = [];
const services: Service[] = [];
afterEach(async () => {
  for (const svc of services.splice(0)) {
    svc.workflow.dispose();
    svc.db.close();
  }
  for (const root of roots.splice(0)) {
    if (
      path.dirname(root) !== path.resolve(os.tmpdir()) ||
      !path.basename(root).startsWith("sf-ca-")
    )
      throw new Error("Unsafe audit cleanup");
    await fs.rm(root, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});
const digest = (data: Buffer) =>
  createHash("sha256").update(data).digest("hex");
const history: MonthHistory = Array.from({ length: 60 }, (_, i) => {
  const month = `${2020 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
  return { month, column: month };
});
function table(
  rows: TradeTable["rows"],
  columns = history.map((x) => x.column),
): TradeTable {
  return {
    id: randomUUID(),
    file: "synthetic.xlsx",
    sheet: "Data",
    headers: ["SKU", "Store", "Stock", ...columns],
    rows,
    rowNumbers: rows.map((_, i) => i + 2),
    formulaCells: [],
    warnings: [],
  };
}
const mapping = { sku: "SKU", store: "Store", stock: "Stock" };

describe("independent continuation checks", () => {
  it("calendar arithmetic crosses leap days, year ends and DST as calendar days", () => {
    for (const [a, b, distance] of [
      ["2024-02-28", "2024-03-01", 2],
      ["2026-12-31", "2027-01-01", 1],
      ["2026-03-28", "2026-03-30", 2],
      ["2026-10-24", "2026-10-26", 2],
    ] as const)
      expect(calendarDay(b) - calendarDay(a)).toBe(distance);
    for (const bad of ["2026-02-29", "2024-02-30", "2026-04-31"])
      expect(() => calendarDay(bad)).toThrow();
  });

  it("dated network totals match the sum of independently calculated store quantities", () => {
    const fields = {
      ...mapping,
      sales: "Sales",
      incoming: "Incoming",
      incomingReceived: "Received",
      incomingDate: "Due",
    };
    const rows = table(
      [
        ["007", "A", 3, 10, 8, 3, "2026-12-31"],
        ["007", "B", 3, 10, 8, 3, "2026-12-30"],
        ["007", "C", 3, 10, 8, 3, "2027-01-11"],
      ],
      ["Sales", "Incoming", "Received", "Due"],
    );
    const stores = analyze(
      [rows],
      fields,
      10,
      10,
      "reject",
      "store",
      "2026-12-31",
    ).products;
    const network = analyze(
      [rows],
      fields,
      10,
      10,
      "reject",
      "network",
      "2026-12-31",
    ).products[0];
    for (const key of [
      "stock",
      "sales",
      "incoming",
      "incomingReceived",
      "incomingOverdue",
      "incomingLater",
      "projectedAvailable",
      "purchase",
    ] as const)
      expect(network[key]).toBe(
        stores.reduce((sum, row) => sum + (row[key] ?? 0), 0),
      );
    expect(network).toMatchObject({
      stock: 9,
      incoming: 5,
      incomingReceived: 9,
      incomingOverdue: 5,
      incomingLater: 5,
      purchase: 16,
    });
  });

  it("sixty shuffled observed months produce independently computed network statistics", () => {
    const a = history.map((_, i) => ((i % 12) + 1) * 10);
    const b = history.map((_, i) => (12 - (i % 12)) * 10);
    const value = table([
      ["007", "A", 0, ...a],
      ["007", "B", 0, ...b],
    ]);
    const before = JSON.stringify(value);
    const result = demandHistory(
      [value],
      mapping,
      [...history].reverse(),
      "network",
      "reject",
    );
    expect(result.periods).toEqual(history.map((x) => x.month));
    expect(result.products).toHaveLength(1);
    expect(result.products[0]).toMatchObject({
      sku: "007",
      cv: 0,
      xyz: "X",
      seasonality: Array(12).fill(1),
    });
    expect(JSON.stringify(value)).toBe(before);
    const stores = demandHistory([value], mapping, history, "store", "reject");
    expect(stores.products.every((x) => x.xyz === "Z")).toBe(true);
  });

  it("monthly history cannot convert a formula without a numeric cached value into zero", () => {
    const value = table(
      [["007", "A", 0, "=SUM(A1:A2)", 10, 10]],
      history.slice(0, 3).map((x) => x.column),
    );
    expect(() =>
      demandHistory([value], mapping, history.slice(0, 3), "store", "zero"),
    ).toThrow("формулы");
  });

  it("a complete batch rolls back when the second target is archived; retry succeeds after reactivation", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "sf-ca-"));
    roots.push(root);
    const svc = new Service(path.join(root, "data"));
    services.push(svc);
    const stores = ["A", "B", "C"].map((name) =>
      svc.ledger.saveStore({ name, address: "", contact: "", active: true }),
    );
    const product = svc.ledger.saveProduct({
      sku: "007",
      name: "Synthetic",
      unit: "pcs",
      price: 200,
      cost: 100,
    });
    svc.ledger.post({
      id: randomUUID(),
      kind: "receipt",
      store: stores[0].id,
      lines: [{ product: product.id, qty: 10000 }],
    });
    const source = path.join(root, "stock.xlsx"),
      book = new ExcelJS.Workbook();
    book.addWorksheet("Data").addRows([
      ["SKU", "Store", "Stock"],
      ["007", "A", 10],
      ["007", "B", 0],
      ["007", "C", 0],
    ]);
    await book.xlsx.writeFile(source);
    const before = digest(await fs.readFile(source));
    const call = <T>(action: Action, input: unknown) =>
      svc.execute(
        action,
        input,
        undefined,
        undefined,
        action === "tradeOpen" ? [source] : undefined,
        ["data", "stock"],
        "audit",
      ) as Promise<T>;
    const view = await call<TradeView>("tradeOpen", {});
    const plan = await call<TradePlan>("tradePlan", {
      session: view.session,
      tables: view.tables.map((x) => x.id),
      recipe: {
        version: 1,
        mapping,
        rules: [
          {
            name: "Move",
            mode: "fixed",
            sources: ["A"],
            targets: ["B", "C"],
            fixed: 4,
          },
        ],
      },
    });
    const request = {
      session: view.session,
      plan: plan.id,
      stores: stores.map((x) => ({ label: x.name, store: x.id })),
    };
    const preview = await call<TradeTransferPreview>(
      "tradeTransferPreview",
      request,
    );
    const batch = await call<TradeTransferBatch>("tradeTransferCreate", {
      ...request,
      hash: preview.hash,
      confirm: true,
    });
    const last = stores.find((x) => x.id === batch.groups[1].target)!;
    svc.ledger.saveStore({ ...last, active: false });
    await expect(
      call("tradeTransferPost", { id: batch.id, confirm: true }),
    ).rejects.toThrow();
    expect(svc.ledger.balance(stores[0].id, product.id).qty).toBe(10000);
    expect(
      svc.db.one<{ n: number }>(
        "SELECT COUNT(*) n FROM documents WHERE kind='transfer'",
      )!.n,
    ).toBe(0);
    expect(
      (await call<TradeTransferBatch[]>("tradeTransferList", {}))[0].status,
    ).toBe("draft");
    svc.ledger.saveStore({ ...last, active: true });
    await call("tradeTransferPost", { id: batch.id, confirm: true });
    await call("tradeTransferPost", { id: batch.id, confirm: true });
    expect(svc.ledger.balance(stores[0].id, product.id).qty).toBe(2000);
    expect(
      svc.db.one<{ n: number }>(
        "SELECT COUNT(*) n FROM documents WHERE kind='transfer'",
      )!.n,
    ).toBe(2);
    expect(digest(await fs.readFile(source))).toBe(before);
  });
});
