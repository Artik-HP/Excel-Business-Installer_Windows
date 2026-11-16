import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { Service } from "../src/core/service";
import { actions, type Action } from "../src/shared/contracts";
import {
  type TradeTable,
  type TradeMapping,
  type TradeView,
  type TradePlan,
  type TradeTransferPreview,
  type TradeTransferBatch,
  tradeDraftSchema,
} from "../src/shared/trading";
import { analyze } from "../src/core/trading/planner";
import { demandHistory } from "../src/core/trading/demand-history";
import { Database } from "../src/core/database";
import { LATEST_VERSION } from "../src/core/migrations";
import { inspectTradeData } from "../src/core/trading/quality";

const mapping: TradeMapping = {
  sku: "SKU",
  store: "Store",
  stock: "Stock",
  sales: "Sales",
  incoming: "Incoming",
  incomingReceived: "Received",
  incomingDate: "Due",
};
function table(rows: TradeTable["rows"], extra: string[] = []): TradeTable {
  return {
    id: randomUUID(),
    file: "synthetic.xlsx",
    sheet: "Data",
    headers: [
      "SKU",
      "Store",
      "Stock",
      "Sales",
      "Incoming",
      "Received",
      "Due",
      ...extra,
    ],
    rows,
    rowNumbers: rows.map((_, i) => i + 2),
    formulaCells: [],
    warnings: [],
  };
}
const dated = (due: string, incoming = 8, received = 3) =>
  analyze(
    [table([["001", "A", 3, 10, incoming, received, due]])],
    mapping,
    10,
    10,
    "reject",
    "store",
    "2026-10-24",
  ).products[0];
describe("dated outstanding receipts", () => {
  it("reports invalid receipt dates and over-receipt in the normal quality check", () => {
    const report = inspectTradeData(
      [
        table([
          ["001", "A", 3, 10, 8, 9, "2026-10-24"],
          ["002", "A", 3, 10, 8, 3, "2026-02-30"],
        ]),
      ],
      mapping,
      "reject",
    );
    expect(report.issues.map((x) => x.field).sort()).toEqual([
      "Due",
      "Received",
    ]);
    expect(dated("", 0, 0).incoming).toBe(0);
  });
  it("subtracts received once and retains only horizon receipts, including both endpoints", () => {
    for (const date of ["2026-10-24", "2026-11-03"]) {
      const row = dated(date);
      expect(row).toMatchObject({
        stock: 3,
        incoming: 5,
        incomingReceived: 3,
        projectedAvailable: 8,
        purchase: 2,
        incomingLater: 0,
        incomingOverdue: 0,
      });
    }
  });
  it("overdue and later quantities do not cover the shortage", () => {
    expect(dated("2026-10-23")).toMatchObject({
      incoming: 0,
      incomingOverdue: 5,
      purchase: 7,
    });
    expect(dated("2026-11-04")).toMatchObject({
      incoming: 0,
      incomingLater: 5,
      purchase: 7,
    });
  });
  it("rejects impossible days, missing as-of, over-receipt and invalid quantities", () => {
    for (const day of ["2026-02-30", "2026-13-01", "24.10.2026", ""])
      expect(() => dated(day)).toThrow("дата поступления");
    expect(() => dated("2026-10-24", 2, 3)).toThrow("Получено больше");
    expect(() =>
      analyze(
        [table([["001", "A", 3, 10, 8, 3, "2026-10-24"]])],
        mapping,
        10,
        10,
        "reject",
      ),
    ).toThrow("действительную дату");
    expect(() => dated("2026-10-24", 8, -1)).toThrow("неотрицательное");
  });
  it("keeps flat incoming semantics when the optional fields are not mapped", () => {
    const legacy: TradeMapping = {
      sku: "SKU",
      store: "Store",
      stock: "Stock",
      sales: "Sales",
      incoming: "Incoming",
    };
    expect(
      analyze(
        [table([["001", "A", 3, 10, 8, 999, "bad"]])],
        legacy,
        10,
        10,
        "reject",
      ).products[0],
    ).toMatchObject({ incoming: 8, projectedAvailable: 11, purchase: 0 });
  });
  it("handles native date provenance and partial receipt without adding physical stock", () => {
    const value = table([
      ["001", "A", 3, 10, 8, 3, "2026-10-25T14:00:00.000Z"],
    ]);
    value.dateCells = {
      "2:6": { text: "2026-10-25T14:00:00.000Z", format: "yyyy-mm-dd" },
    };
    expect(
      analyze([value], mapping, 10, 10, "reject", "store", "2026-10-24")
        .products[0],
    ).toMatchObject({ stock: 3, incoming: 5 });
  });
});

describe("monthly history is observed data", () => {
  const base = { sku: "SKU", store: "Store", stock: "Stock" };
  const history = ["2025-01", "2025-02", "2025-03"].map((month) => ({
    month,
    column: month,
  }));
  it("classifies known X/Y/Z vectors and does not invent a class for zero demand", () => {
    const rows = table(
      [
        ["X", "A", 0, 0, 0, 0, "", 100, 100, 100],
        ["Y", "A", 0, 0, 0, 0, "", 80, 100, 120],
        ["Z", "A", 0, 0, 0, 0, "", 0, 0, 100],
        ["0", "A", 0, 0, 0, 0, "", 0, 0, 0],
      ],
      history.map((x) => x.month),
    );
    const result = demandHistory([rows], base, history, "store", "reject");
    expect(result.products.map((x) => [x.sku, x.xyz, x.cv])).toEqual([
      ["X", "X", 0],
      ["Y", "Y", 16.33],
      ["Z", "Z", 141.42],
      ["0", null, null],
    ]);
    expect(result.products.every((x) => x.seasonality === null)).toBe(true);
  });
  it("sums monthly vectors before classifying network scope", () => {
    const rows = table(
      [
        ["001", "A", 0, 0, 0, 0, "", 0, 100, 0],
        ["001", "B", 0, 0, 0, 0, "", 100, 0, 100],
      ],
      history.map((x) => x.month),
    );
    expect(
      demandHistory([rows], base, history, "network", "reject").products[0],
    ).toMatchObject({ xyz: "X", cv: 0 });
    expect(
      demandHistory([rows], base, history, "store", "reject").products.every(
        (x) => x.xyz === "Z",
      ),
    ).toBe(true);
  });
  it("requires three observed months, rejects duplicate month/column, negative and missing quantities", () => {
    const rows = table(
      [["001", "A", 0, 0, 0, 0, "", 1, 2, 3]],
      history.map((x) => x.month),
    );
    expect(
      demandHistory([rows], base, history.slice(0, 2), "store", "reject")
        .products[0].xyz,
    ).toBeNull();
    expect(() =>
      demandHistory([rows], base, [history[0], history[0]], "store", "reject"),
    ).toThrow("повторяться");
    rows.rows[0][8] = -1;
    expect(() =>
      demandHistory([rows], base, history, "store", "reject"),
    ).toThrow("неотрицательное");
    rows.rows[0][8] = null;
    expect(() =>
      demandHistory([rows], base, history, "store", "reject"),
    ).toThrow("Пустое количество");
    expect(
      demandHistory([rows], base, history, "store", "zero").products[0].xyz,
    ).not.toBeNull();
  });
  it("computes known 24-month indices and refuses a calendar gap", () => {
    const periods = Array.from({ length: 24 }, (_, i) => {
      const month = `${2024 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
      return { month, column: month };
    });
    const rows = table(
      [
        [
          "001",
          "A",
          0,
          0,
          0,
          0,
          "",
          ...periods.map((_, i) => (i % 12 === 0 ? 20 : 10)),
        ],
      ],
      periods.map((x) => x.month),
    );
    const seasonal = demandHistory([rows], base, periods, "store", "reject")
      .products[0].seasonality!;
    expect(seasonal[0]).toBe(1.8462);
    expect(seasonal.slice(1).every((x) => x === 0.9231)).toBe(true);
    periods[23] = { ...periods[23], month: "2026-01" };
    expect(
      demandHistory([rows], base, periods, "store", "reject").products[0]
        .seasonality,
    ).toBeNull();
  });
});

const roots: string[] = [],
  services: Service[] = [];
afterEach(async () => {
  for (const service of services.splice(0)) {
    service.workflow.dispose();
    service.db.close();
  }
  for (const root of roots.splice(0)) {
    const target = path.resolve(root);
    if (
      path.dirname(target).toLowerCase() !==
        path.resolve(os.tmpdir()).toLowerCase() ||
      !/^sf-(trade-next|migration11)-/.test(path.basename(target))
    )
      throw new Error("Unsafe next-stage cleanup");
    await fs.rm(root, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});
async function setup() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sf-trade-next-"));
  roots.push(root);
  const svc = new Service(path.join(root, "data"));
  services.push(svc);
  const stores = ["A", "B", "C"].map((name) =>
    svc.ledger.saveStore({ name, address: "", contact: "", active: true }),
  );
  const product = svc.ledger.saveProduct({
    sku: "001",
    name: "Synthetic",
    unit: "pcs",
    cost: 100,
    price: 200,
  });
  svc.ledger.post({
    id: randomUUID(),
    kind: "receipt",
    store: stores[0].id,
    lines: [{ product: product.id, qty: 10000 }],
  });
  const file = path.join(root, "stock.xlsx"),
    book = new ExcelJS.Workbook();
  book.addWorksheet("Data").addRows([
    ["SKU", "Store", "Stock"],
    ["001", "A", 20],
    ["001", "B", 0],
    ["001", "C", 0],
  ]);
  await book.xlsx.writeFile(file);
  const call = <T>(
    action: Action,
    input: unknown,
    owner = "alice",
    caps: readonly ("data" | "stock")[] = ["data", "stock"],
  ) =>
    svc.execute(
      action,
      input,
      undefined,
      undefined,
      action === "tradeOpen" ? [file] : undefined,
      caps,
      owner,
    ) as Promise<T>;
  const view = await call<TradeView>("tradeOpen", {});
  const plan = await call<TradePlan>("tradePlan", {
    session: view.session,
    tables: view.tables.map((x) => x.id),
    recipe: {
      version: 1,
      mapping: { sku: "SKU", store: "Store", stock: "Stock" },
      rules: [
        {
          name: "Send",
          mode: "fixed",
          sources: ["A"],
          targets: ["B", "C"],
          fixed: 4,
        },
      ],
    },
  });
  const input = {
    session: view.session,
    plan: plan.id,
    stores: stores.map((store) => ({ label: store.name, store: store.id })),
  };
  const preview = await call<TradeTransferPreview>(
    "tradeTransferPreview",
    input,
  );
  return { svc, stores, product, call, view, plan, input, preview };
}
describe("plan → persisted transfer drafts → existing ledger", () => {
  it("drafts survive closing the database, and demo uses its own empty namespace", async () => {
    const x = await setup();
    const batch = await x.call<TradeTransferBatch>("tradeTransferCreate", {
      ...x.input,
      hash: x.preview.hash,
      confirm: true,
    });
    x.svc.db.close();
    x.svc.open();
    expect(
      (await x.call<TradeTransferBatch[]>("tradeTransferList", {}))[0].id,
    ).toBe(batch.id);
    await x.svc.execute("demo", { enabled: true });
    expect(await x.call("tradeTransferList", {})).toEqual([]);
    await x.svc.execute("demo", { enabled: false });
    expect(
      (await x.call<TradeTransferBatch[]>("tradeTransferList", {}))[0].id,
    ).toBe(batch.id);
  });
  it("rechecks reservations and refuses missing confirmation without inventory changes", async () => {
    const x = await setup(),
      batch = await x.call<TradeTransferBatch>("tradeTransferCreate", {
        ...x.input,
        hash: x.preview.hash,
        confirm: true,
      });
    x.svc.ledger.reserve(
      actions.reservationCreate.parse({
        store: x.stores[0].id,
        product: x.product.id,
        qty: 3000,
      }),
    );
    await expect(
      x.call("tradeTransferPost", { id: batch.id, confirm: true }),
    ).rejects.toThrow("резерве");
    await expect(
      x.call("tradeTransferPost", { id: batch.id, confirm: false }),
    ).rejects.toThrow();
    expect(x.svc.ledger.balance(x.stores[0].id, x.product.id).qty).toBe(10000);
  });
  it("a changed catalog and a damaged stored payload block posting", async () => {
    const x = await setup(),
      batch = await x.call<TradeTransferBatch>("tradeTransferCreate", {
        ...x.input,
        hash: x.preview.hash,
        confirm: true,
      });
    x.svc.ledger.saveProduct({
      ...x.svc.ledger.product(x.product.id),
      sku: "002",
    });
    await expect(
      x.call("tradeTransferPost", { id: batch.id, confirm: true }),
    ).rejects.toThrow("Каталог изменился");
    const payload = JSON.parse(
      x.svc.db.one<{ payload: string }>(
        "SELECT payload FROM trade_transfer_drafts WHERE id=?",
        batch.id,
      )!.payload,
    );
    payload.groups[0].lines[0].qty++;
    x.svc.db.run(
      "UPDATE trade_transfer_drafts SET payload=? WHERE id=?",
      JSON.stringify(payload),
      batch.id,
    );
    await expect(
      x.call("tradeTransferPost", { id: batch.id, confirm: true }),
    ).rejects.toThrow("повреждён");
    expect(x.svc.ledger.balance(x.stores[0].id, x.product.id).qty).toBe(10000);
  });
  it("fractional pieces never become ledger lines", async () => {
    const x = await setup();
    const plan = await x.call<TradePlan>("tradePlan", {
      session: x.view.session,
      tables: x.view.tables.map((t) => t.id),
      recipe: {
        version: 1,
        mapping: { sku: "SKU", store: "Store", stock: "Stock" },
        rules: [
          {
            name: "fractional",
            sources: ["A"],
            targets: ["B"],
            mode: "fixed",
            fixed: 0.5,
            pack: 0.5,
          },
        ],
      },
    });
    await expect(
      x.call("tradeTransferPreview", {
        ...x.input,
        plan: plan.id,
        stores: x.input.stores.filter((s) => s.label !== "C"),
      }),
    ).rejects.toThrow("несовместимо");
    expect(await x.call("tradeTransferList", {})).toEqual([]);
  });
  it("draft creation is atomic/idempotent and changes neither stock nor posted documents", async () => {
    const x = await setup(),
      before = x.svc.db.one<{ n: number }>(
        "SELECT COUNT(*) n FROM documents",
      )!.n;
    const request = { ...x.input, hash: x.preview.hash, confirm: true };
    const first = await x.call<TradeTransferBatch>(
        "tradeTransferCreate",
        request,
      ),
      again = await x.call<TradeTransferBatch>("tradeTransferCreate", request);
    expect(first).toEqual(again);
    expect(first.groups).toHaveLength(2);
    expect(first.status).toBe("draft");
    expect(x.svc.ledger.balance(x.stores[0].id, x.product.id).qty).toBe(10000);
    expect(
      x.svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM documents")!.n,
    ).toBe(before);
    expect(await x.call("tradeTransferList", {}, "bob")).toEqual([]);
    await expect(
      x.call("tradeTransferPost", { id: first.id, confirm: true }, "bob"),
    ).rejects.toThrow("этого пользователя");
    await expect(
      x.call("tradeTransferList", {}, "alice", ["stock"]),
    ).rejects.toThrow("Недостаточно прав");
    await expect(
      x.call("tradeTransferList", {}, "alice", ["data"]),
    ).rejects.toThrow("Недостаточно прав");
  });
  it("explicit posting uses transit and current ledger costing, retry does not debit twice", async () => {
    const x = await setup(),
      batch = await x.call<TradeTransferBatch>("tradeTransferCreate", {
        ...x.input,
        hash: x.preview.hash,
        confirm: true,
      });
    const posted = await x.call<TradeTransferBatch>("tradeTransferPost", {
      id: batch.id,
      confirm: true,
    });
    expect(posted.status).toBe("posted");
    expect(x.svc.ledger.balance(x.stores[0].id, x.product.id).qty).toBe(2000);
    for (const group of posted.groups) {
      expect(x.svc.ledger.document(group.id).status).toBe("transit");
      expect(x.svc.ledger.balance(group.target, x.product.id).qty).toBe(0);
    }
    await x.call("tradeTransferPost", { id: batch.id, confirm: true });
    expect(x.svc.ledger.balance(x.stores[0].id, x.product.id).qty).toBe(2000);
    expect(
      await x.call<TradeTransferBatch>("tradeTransferCreate", {
        ...x.input,
        hash: x.preview.hash,
        confirm: true,
      }),
    ).toMatchObject({ id: batch.id, status: "posted" });
  });
  it("insufficient stock in a later document rolls back every earlier document and batch status", async () => {
    const x = await setup(),
      batch = await x.call<TradeTransferBatch>("tradeTransferCreate", {
        ...x.input,
        hash: x.preview.hash,
        confirm: true,
      });
    x.svc.ledger.post({
      id: randomUUID(),
      kind: "writeoff",
      store: x.stores[0].id,
      lines: [{ product: x.product.id, qty: 5000 }],
    });
    await expect(
      x.call("tradeTransferPost", { id: batch.id, confirm: true }),
    ).rejects.toThrow("Недостаточно товара");
    expect(x.svc.ledger.balance(x.stores[0].id, x.product.id).qty).toBe(5000);
    for (const group of batch.groups)
      expect(
        x.svc.db.one("SELECT id FROM documents WHERE id=?", group.id),
      ).toBeUndefined();
    expect(
      (await x.call<TradeTransferBatch[]>("tradeTransferList", {}))[0].status,
    ).toBe("draft");
  });
  it("cancel is durable, stale plans and duplicate store mappings are rejected", async () => {
    const x = await setup();
    await expect(
      x.call("tradeTransferPreview", {
        ...x.input,
        stores: x.input.stores.map((store) => ({
          ...store,
          store: x.stores[0].id,
        })),
      }),
    ).rejects.toThrow("Сопоставьте");
    const batch = await x.call<TradeTransferBatch>("tradeTransferCreate", {
      ...x.input,
      hash: x.preview.hash,
      confirm: true,
    });
    await x.call("tradeTransferCancel", { id: batch.id, confirm: true });
    await expect(
      x.call("tradeTransferPost", { id: batch.id, confirm: true }),
    ).rejects.toThrow("Отменённый");
    await x.call("tradeColumn", {
      session: x.view.session,
      table: x.view.tables[0].id,
      operation: "add",
      name: "New",
    });
    await expect(x.call("tradeTransferPreview", x.input)).rejects.toThrow(
      "План устарел",
    );
  });
});
it("migration 11 preserves existing ledgers and creates a checked pre-migration backup", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sf-migration11-"));
  roots.push(root);
  const file = path.join(root, "synthetic.sqlite");
  const previous = new Database(file, { targetVersion: 10 });
  previous.run("INSERT INTO settings VALUES('synthetic','preserved')");
  previous.close();
  const next = new Database(file);
  try {
    expect(LATEST_VERSION).toBeGreaterThanOrEqual(11);
    expect(
      next.one<{ value: string }>(
        "SELECT value FROM settings WHERE key='synthetic'",
      )!.value,
    ).toBe("preserved");
    expect(next.migrationBackupFile).toBeTruthy();
    expect(
      next.one<{ n: number }>("SELECT COUNT(*) n FROM trade_transfer_drafts")!
        .n,
    ).toBe(0);
  } finally {
    next.close();
  }
});
it("old drafts remain valid and new analysis settings survive the schema", () => {
  const base = {
    selected: [],
    table: randomUUID(),
    mapping: {},
    rules: [
      {
        name: "a",
        sources: [],
        targets: [],
        mode: "fixed",
        priority: 0,
        minimum: 0,
        targetStock: 1,
        pack: 1,
        fixed: 1,
        periodDays: 10,
        coverDays: 10,
        useDemand: false,
      },
    ],
    blankNumbers: "reject",
    scope: "store",
    excelVersion: "2007",
  };
  expect(tradeDraftSchema.parse(base).history).toBeUndefined();
  expect(
    tradeDraftSchema.parse({
      ...base,
      analysisDate: "2026-10-24",
      history: [{ month: "2025-01", column: "Jan" }],
    }),
  ).toMatchObject({
    analysisDate: "2026-10-24",
    history: [{ month: "2025-01", column: "Jan" }],
  });
  expect(
    actions.tradeAnalyze.parse({
      session: randomUUID(),
      tables: [randomUUID()],
      mapping: { sku: "S", store: "B", stock: "Q" },
      periodDays: 10,
      coverDays: 10,
    }).asOf,
  ).toBeUndefined();
});
