import { afterEach, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { createHash } from "node:crypto";
import {
  openTradeFiles,
  exportOriginal,
  editColumn,
  excludeTradeRows,
  undoTrade,
  tradeView,
} from "../src/core/trading/workbook";
import {
  readTradeSession,
  compareTradeSession,
  writeTradeSession,
  SESSION_LIMITS,
} from "../src/core/trading/session-file";
import {
  allocationRuleSchema,
  type TradeDraft,
  type TradeView,
  type TradeSessionOpened,
  type TradeTable,
} from "../src/shared/trading";
import { Service } from "../src/core/service";
import { capabilityOf } from "../src/shared/permissions";
import { analyze } from "../src/core/trading/planner";

const dirs: string[] = [];
const services: Service[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const svc of services.splice(0)) {
    svc.workflow.dispose();
    svc.db.close();
  }
  for (const dir of dirs.splice(0))
    await fs.rm(dir, { recursive: true, force: true });
});
const draft = (view: TradeView): TradeDraft => ({
  selected: view.tables.map((t) => t.id),
  table: view.tables[0].id,
  mapping: {},
  rules: [allocationRuleSchema.parse({ name: "1" })],
  blankNumbers: "reject",
  scope: "store",
  excelVersion: "2007",
  search: "001",
  onlyPurchase: true,
});
async function service(dir: string) {
  const database = path.join(dir, "data");
  await fs.mkdir(database);
  const svc = new Service(database);
  services.push(svc);
  return svc;
}
async function rewrite(
  file: string,
  mutate: (
    state: Record<string, unknown>,
    manifest: Record<string, unknown>,
  ) => void,
) {
  const bytes = await fs.readFile(file),
    length = bytes.readUInt32LE(8);
  const manifest = JSON.parse(bytes.subarray(12, 12 + length).toString());
  const state = JSON.parse(
    bytes.subarray(12 + length, 12 + length + manifest.state.bytes).toString(),
  );
  const originals = bytes.subarray(12 + length + manifest.state.bytes);
  mutate(state, manifest);
  const data = Buffer.from(JSON.stringify(state));
  manifest.state = {
    bytes: data.length,
    hash: createHash("sha256").update(data).digest("hex"),
  };
  const metadata = Buffer.from(JSON.stringify(manifest)),
    header = Buffer.from(bytes.subarray(0, 12));
  header.writeUInt32LE(metadata.length, 8);
  await fs.writeFile(file, Buffer.concat([header, metadata, data, originals]));
}
async function fixture() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-session-"));
  dirs.push(dir);
  const source = path.join(dir, "source.xlsx");
  const book = new ExcelJS.Workbook();
  book.addWorksheet("Data").addRows([
    ["SKU", "Store", "Stock"],
    ["001", "A", 12],
    ["001", "B", 1],
  ]);
  await book.xlsx.writeFile(source);
  return { dir, source, bytes: await fs.readFile(source) };
}

it("compares a live draft against a verified saved session without changing either", async () => {
  const { dir, source } = await fixture();
  const session = await openTradeFiles([source]);
  const file = path.join(dir, "compare.sftsession");
  await writeTradeSession(session, draft(tradeView(session)), file);
  const before = await fs.readFile(file);
  const fresh = await openTradeFiles([source]);
  expect(await compareTradeSession(fresh, draft(tradeView(fresh)), file)).toMatchObject({
    settingsChanged: false, tables: [{ status: "same", changedRows: 0 }],
  });
  editColumn(fresh, fresh.tables[0].id, { operation: "fill", column: "Stock", value: 5 });
  const current = structuredClone(fresh.tables);
  expect(await compareTradeSession(fresh, { ...draft(tradeView(fresh)), onlyPurchase: false }, file)).toMatchObject({
    settingsChanged: true, tables: [{ status: "changed", changedRows: 2, headersChanged: false, sourceChanged: false }],
  });
  expect(await fs.readFile(file)).toEqual(before);
  expect(fresh.tables).toEqual(current);
});

it("exports the in-memory original after its former source path disappears", async () => {
  const { dir, source, bytes } = await fixture();
  const session = await openTradeFiles([source]);
  await fs.unlink(source);
  const output = path.join(dir, "restored.xlsx");
  await exportOriginal(session, session.tables[0].id, output);
  expect(await fs.readFile(output)).toEqual(bytes);
});

it("round trips grouped identifier formulas normalized by the existing adapter", async () => {
  const { dir, source } = await fixture();
  const book = new ExcelJS.Workbook(),
    sheet = book.addWorksheet("Grouped");
  sheet.addRows([
    ["Code", "Name", "Stock"],
    ["Артикул", "Название", "Остаток"],
    ["Store A", null, null],
    [{ formula: ' "001" ', result: "001" }, "Item", 2],
  ]);
  sheet.mergeCells("A3:B3");
  await book.xlsx.writeFile(source);
  const s = await openTradeFiles([source]),
    file = path.join(dir, "grouped.sftsession");
  expect(tradeView(s).tables[0].grouped).toBe(true);
  await writeTradeSession(s, draft(tradeView(s)), file);
  expect((await readTradeSession(file)).session.tables).toEqual(s.tables);
});

it("rejects non-finite working data before replacing the last saved container", async () => {
  const { dir, source } = await fixture(),
    s = await openTradeFiles([source]);
  const file = path.join(dir, "validated.sftsession");
  await writeTradeSession(s, draft(tradeView(s)), file);
  const before = await fs.readFile(file);
  s.tables[0].rows[0][2] = Infinity;
  await expect(writeTradeSession(s, draft(tradeView(s)), file)).rejects.toThrow(
    "повреждён",
  );
  expect(await fs.readFile(file)).toEqual(before);
});

it("round trips edited copies, excluded rows, hidden columns, five undo entries and a partial draft", async () => {
  const { dir, source } = await fixture(),
    s = await openTradeFiles([source]),
    id = s.tables[0].id;
  for (let i = 0; i < 4; i++)
    editColumn(s, id, { operation: "fill", column: "Stock", value: i });
  editColumn(s, id, { operation: "hide", column: "Stock" });
  excludeTradeRows(s, [{ table: id, row: 3 }]);
  const file = path.join(dir, "work.sftsession"),
    before = structuredClone(s.tables);
  const settings = draft(tradeView(s));
  settings.mapping = { sku: "SKU" };
  settings.rules[0].name = "";
  settings.rules[0].periodDays = 0;
  await writeTradeSession(s, settings, file);
  await fs.unlink(source);
  const restored = await readTradeSession(file);
  expect(restored.session.id).not.toBe(s.id);
  expect(restored.session.tables).toEqual(before);
  expect(restored.draft).toEqual(settings);
  expect(restored.session.undo).toHaveLength(5);
  expect(restored.session.hidden.get(id)?.has("Stock")).toBe(true);
  expect(restored.session.plan).toBeUndefined();
  expect(restored.session.analysis).toBeUndefined();
  undoTrade(restored.session);
  expect(restored.session.tables[0].rows).toHaveLength(2);
  undoTrade(restored.session);
  expect(restored.session.hidden.get(id)?.has("Stock") ?? false).toBe(false);
});

it("preserves original bytes once for several sheets, cell types, formula and native dates", async () => {
  const { dir, source } = await fixture();
  const book = new ExcelJS.Workbook();
  book.addWorksheet("Types").addRows([
    ["SKU", "Empty", "Space", "Bool", "Date", "Formula", "Zero", "TextZero"],
    [
      "001",
      null,
      " ",
      true,
      new Date("2026-10-20T00:00:00Z"),
      { formula: "1+1", result: 2 },
      0,
      "0",
    ],
  ]);
  book.addWorksheet("Second").addRows([
    ["SKU", "Stock"],
    ["01", 0.125],
  ]);
  await book.xlsx.writeFile(source);
  const bytes = await fs.readFile(source),
    s = await openTradeFiles([source]),
    file = path.join(dir, "types.sftsession");
  await writeTradeSession(s, draft(tradeView(s)), file);
  const container = await fs.readFile(file),
    metadata = JSON.parse(
      container.subarray(12, 12 + container.readUInt32LE(8)).toString(),
    );
  expect(metadata.sources).toHaveLength(1);
  await fs.unlink(source);
  const { session } = await readTradeSession(file);
  expect(session.tables).toEqual(s.tables);
  expect(session.tables[0].rows[0]).toEqual([
    "001",
    null,
    " ",
    true,
    "2026-10-20",
    "=1+1",
    0,
    "0",
  ]);
  const output = path.join(dir, "types-copy.xlsx");
  await exportOriginal(session, session.tables[0].id, output);
  expect(await fs.readFile(output)).toEqual(bytes);
});

it("can reparse multiple embedded formats without consulting saved paths", async () => {
  const { dir, source } = await fixture(),
    csv = path.join(dir, "table.csv");
  await fs.writeFile(csv, "SKU;Store;Stock\n01;B;0,125\n");
  const s = await openTradeFiles([source, csv]),
    file = path.join(dir, "multi.sftsession");
  await writeTradeSession(s, draft(tradeView(s)), file);
  await rewrite(file, (_state, m) => {
    for (const source of m.sources as { originalPath: string }[])
      source.originalPath = "\\\\unreachable.invalid\\private\\book.xlsx";
  });
  await fs.unlink(source);
  await fs.unlink(csv);
  const spy = vi.spyOn(fs, "stat");
  const { session } = await readTradeSession(file);
  expect(session.tables).toEqual(s.tables);
  expect(
    spy.mock.calls.some(([p]) => String(p).includes("unreachable.invalid")),
  ).toBe(false);
});

it("treats Windows device names as display metadata, never as temporary write targets", async () => {
  const { dir } = await fixture(),
    source = path.join(dir, "table.csv");
  await fs.writeFile(source, "SKU;Store;Stock\n001;A;2\n");
  const s = await openTradeFiles([source]),
    file = path.join(dir, "name.sftsession");
  await writeTradeSession(s, draft(tradeView(s)), file);
  await rewrite(file, (state, manifest) => {
    (manifest.sources as { name: string }[])[0].name = "NUL.csv";
    (manifest.tables as { sheet: string }[])[0].sheet = "NUL";
    const current = state.current as { tables: TradeTable[] };
    current.tables[0].file = "NUL.csv";
    current.tables[0].sheet = "NUL";
  });
  const writes = vi.spyOn(fs, "writeFile");
  const { session } = await readTradeSession(file);
  expect(session.tables[0].file).toBe("NUL.csv");
  expect(session.tables[0].sheet).toBe("NUL");
  expect(
    writes.mock.calls.some(([p]) => path.basename(String(p)) === "NUL.csv"),
  ).toBe(false);
});

it.each([
  "version",
  "checksum",
  "truncated",
  "huge",
  "duplicate",
  "path",
  "manifest",
])("refuses %s containers before registration", async (kind) => {
  const { dir, source } = await fixture(),
    s = await openTradeFiles([source]),
    file = path.join(dir, "bad.sftsession");
  await writeTradeSession(s, draft(tradeView(s)), file);
  if (kind === "version")
    await rewrite(file, (_s, m) => {
      m.version = 2;
    });
  if (kind === "duplicate")
    await rewrite(file, (_s, m) => {
      (m.tables as unknown[]).push((m.tables as unknown[])[0]);
    });
  if (kind === "path")
    await rewrite(file, (_s, m) => {
      (m.sources as { name: string }[])[0].name = "../outside.xlsx";
    });
  if (kind === "manifest") {
    const b = await fs.readFile(file);
    b.writeUInt32LE(SESSION_LIMITS.manifest + 1, 8);
    await fs.writeFile(file, b);
  }
  if (kind === "checksum" || kind === "truncated") {
    const b = await fs.readFile(file);
    b[b.length - 1] ^= 1;
    await fs.writeFile(
      file,
      kind === "truncated" ? b.subarray(0, b.length - 1) : b,
    );
  }
  if (kind === "huge") {
    const h = await fs.open(file, "r+");
    await h.truncate(SESSION_LIMITS.file + 1);
    await h.close();
  }
  await expect(readTradeSession(file)).rejects.toThrow();
});

it("retains array-formula restrictions after restoring the embedded original", async () => {
  const { dir, source } = await fixture(),
    book = new ExcelJS.Workbook();
  book.addWorksheet("Array").addRows([
    ["SKU", "Store", "Stock", "Array1", "Array2"],
    [
      "007",
      "A",
      10,
      { formula: "{1,2}", shareType: "array", ref: "D2:E2", result: 1 },
      2,
    ],
  ]);
  await book.xlsx.writeFile(source);
  const s = await openTradeFiles([source]),
    file = path.join(dir, "array.sftsession");
  await writeTradeSession(s, draft(tradeView(s)), file);
  await fs.unlink(source);
  const { session } = await readTradeSession(file),
    id = session.tables[0].id;
  expect(session.tables[0].rows[0][4]).toBe("#ARRAY_RESULT:D2:E2");
  await exportOriginal(session, id, path.join(dir, "copy.xlsx"));
  editColumn(session, id, { operation: "fill", column: "Stock", value: 5 });
  await expect(
    exportOriginal(session, id, path.join(dir, "changed.xlsx")),
  ).rejects.toThrow("массива");
});

it("preserves incoming and the maximum-constrained shortage through a new calculation", async () => {
  const { dir, source } = await fixture(),
    book = new ExcelJS.Workbook();
  book.addWorksheet("Data").addRows([
    [
      "SKU",
      "Store",
      "Stock",
      "Sales",
      "Reserve",
      "Pack",
      "Incoming",
      "Maximum",
    ],
    ["001", "A", 8, 10, 7, 5, 5, 12],
  ]);
  await book.xlsx.writeFile(source);
  const s = await openTradeFiles([source]),
    d = draft(tradeView(s)),
    file = path.join(dir, "incoming.sftsession");
  const mapping = {
    sku: "SKU",
    store: "Store",
    stock: "Stock",
    sales: "Sales",
    reserve: "Reserve",
    pack: "Pack",
    incoming: "Incoming",
    maximum: "Maximum",
  };
  d.mapping = mapping;
  await writeTradeSession(s, d, file);
  const restored = await readTradeSession(file);
  const report = analyze(
    restored.session.tables,
    mapping,
    10,
    10,
    "reject",
    restored.draft.scope,
  );
  expect(report.products[0]).toMatchObject({
    sku: "001",
    stock: 8,
    incoming: 5,
    projectedAvailable: 6,
    purchase: 0,
    uncovered: 4,
  });
});

it("refuses forged date provenance, hidden references and truncated formula rows", async () => {
  const { dir, source } = await fixture(),
    book = new ExcelJS.Workbook();
  book.addWorksheet("Data").addRows([
    ["SKU", "Date", "Formula"],
    ["001", new Date("2026-10-20T00:00:00Z"), { formula: "1+1", result: 2 }],
  ]);
  await book.xlsx.writeFile(source);
  const s = await openTradeFiles([source]),
    file = path.join(dir, "provenance.sftsession");
  for (const kind of ["date", "hidden", "formula"]) {
    await writeTradeSession(s, draft(tradeView(s)), file);
    await rewrite(file, (state) => {
      const current = state.current as {
        tables: TradeTable[];
        hidden: unknown[];
      };
      if (kind === "date")
        current.tables[0].dateCells!["2:1"].text = "1999-01-01";
      if (kind === "hidden") current.hidden = [[s.tables[0].id, ["missing"]]];
      if (kind === "formula") current.tables[0].rows[0] = ["001"];
    });
    await expect(readTradeSession(file)).rejects.toThrow("повреждён");
  }
});

it("continues to protect an original hardlink after the original path is gone and the session was restored", async () => {
  const { dir, source } = await fixture(),
    s = await openTradeFiles([source]);
  const file = path.join(dir, "identity.sftsession"),
    linked = path.join(dir, "linked.xlsx");
  await fs.link(source, linked);
  await writeTradeSession(s, draft(tradeView(s)), file);
  await fs.unlink(source);
  const { session } = await readTradeSession(file);
  await expect(
    exportOriginal(session, session.tables[0].id, linked),
  ).rejects.toThrow("Исходный файл защищён");
});

it("rebuilds formula provenance and rejects a forged value/flag even with recalculated hashes", async () => {
  const { dir, source } = await fixture(),
    book = new ExcelJS.Workbook();
  book.addWorksheet("F").addRows([
    ["SKU", "Formula"],
    ["001", { formula: "1+1", result: 2 }],
  ]);
  await book.xlsx.writeFile(source);
  const s = await openTradeFiles([source]),
    file = path.join(dir, "forged.sftsession");
  await writeTradeSession(s, draft(tradeView(s)), file);
  await rewrite(file, (state) => {
    const current = state.current as {
      tables: { formulaCells: string[]; rows: unknown[][] }[];
    };
    current.tables[0].formulaCells = [];
    current.tables[0].rows[0][1] = 999;
  });
  await expect(readTradeSession(file)).rejects.toThrow("повреждён");
});

it("keeps the last saved container intact on write failure and removes only its own temporary file", async () => {
  const { dir, source } = await fixture(),
    s = await openTradeFiles([source]),
    file = path.join(dir, "atomic.sftsession");
  await writeTradeSession(s, draft(tradeView(s)), file);
  const before = await fs.readFile(file),
    sibling = file + ".foreign.tmp";
  await fs.writeFile(sibling, "preserve");
  vi.spyOn(fs, "rename").mockRejectedValueOnce(
    Object.assign(new Error("synthetic disk failure"), { code: "ENOSPC" }),
  );
  await expect(writeTradeSession(s, draft(tradeView(s)), file)).rejects.toThrow(
    "synthetic disk failure",
  );
  expect(await fs.readFile(file)).toEqual(before);
  expect(await fs.readdir(dir)).toEqual(
    expect.arrayContaining(["atomic.sftsession.foreign.tmp"]),
  );
  expect(
    (await fs.readdir(dir)).filter((n) => n.endsWith(".tmp")),
  ).toHaveLength(1);
});

it("IPC replacement is atomic, old plans fail after restore and ledger documents are untouched", async () => {
  const { dir, source } = await fixture(),
    svc = await service(dir),
    output = path.join(dir, "ipc.sftsession");
  const view = (await svc.execute("tradeOpen", {}, undefined, undefined, [
    source,
  ])) as TradeView;
  const plan = (await svc.execute("tradePlan", {
    session: view.session,
    tables: [view.tables[0].id],
    recipe: {
      version: 1,
      mapping: { sku: "SKU", store: "Store", stock: "Stock" },
      rules: [{ name: "move", sources: ["A"], targets: ["B"], targetStock: 5 }],
    },
  })) as { id: string };
  const applied = (await svc.execute("tradeApply", {
    session: view.session,
    plan: plan.id,
    confirm: true,
  })) as TradeView;
  const settings = draft(applied);
  const saving = svc.execute(
    "tradeSessionSave",
    {
      session: view.session,
      revision: applied.revision,
      draft: settings,
      saveAs: true,
    },
    output,
  );
  await expect(
    svc.execute("tradeUndo", { session: view.session }),
  ).rejects.toThrow("Дождитесь");
  await saving;
  const bad = path.join(dir, "bad.sftsession");
  await fs.writeFile(bad, "bad");
  await expect(
    svc.execute(
      "tradeSessionOpen",
      { replace: view.session, revision: applied.revision },
      bad,
    ),
  ).rejects.toThrow();
  expect(
    await svc.execute("tradeCompatibility", {
      session: view.session,
      version: "2007",
    }),
  ).toBeDefined();
  const opened = (await svc.execute(
    "tradeSessionOpen",
    { replace: view.session, revision: applied.revision },
    output,
  )) as TradeSessionOpened;
  expect(opened.view.tables[0].sample.map((r) => r[2])).toEqual([8, 5]);
  await expect(
    svc.execute("tradeApply", {
      session: opened.view.session,
      plan: plan.id,
      confirm: true,
    }),
  ).rejects.toThrow("устарел");
  await expect(
    svc.execute("tradeUndo", { session: view.session }),
  ).rejects.toThrow("Сеанс закрыт");
  expect(
    svc.db.one<{ n: number }>("SELECT count(*) AS n FROM documents")?.n,
  ).toBe(0);
});

it("checks data rights in core and classifies all new IPC actions", async () => {
  const { dir } = await fixture(),
    svc = await service(dir);
  for (const action of [
    "tradeSessionOpen",
    "tradeSessionSave",
    "tradeSessionSource",
  ] as const) {
    expect(capabilityOf(action)).toBe("data");
    const id = "11111111-1111-4111-8111-111111111111";
    const input =
      action === "tradeSessionOpen"
        ? {}
        : action === "tradeSessionSource"
          ? { session: id, table: id }
          : {
              session: id,
              revision: 0,
              draft: draft({
                session: id,
                revision: 0,
                canUndo: false,
                tables: [{ id } as never],
              }),
            };
    await expect(
      svc.execute(action, input, undefined, undefined, undefined, ["read"]),
    ).rejects.toThrow("Недостаточно прав");
  }
});

it("guards original sources/hardlinks across sessions and explicitly reconnects only identical bytes", async () => {
  const { dir, source } = await fixture(),
    svc = await service(dir),
    file = path.join(dir, "protected.sftsession");
  const view = (await svc.execute("tradeOpen", {}, undefined, undefined, [
    source,
  ])) as TradeView;
  await expect(
    svc.execute(
      "tradeSessionSave",
      { session: view.session, revision: 0, draft: draft(view), saveAs: true },
      source,
    ),
  ).rejects.toThrow("Исходный файл защищён");
  const link = path.join(dir, "linked.sftsession");
  await fs.link(source, link);
  await expect(
    svc.execute(
      "tradeSessionSave",
      { session: view.session, revision: 0, draft: draft(view), saveAs: true },
      link,
    ),
  ).rejects.toThrow("Исходный файл защищён");
  await svc.execute(
    "tradeSessionSave",
    { session: view.session, revision: 0, draft: draft(view), saveAs: true },
    file,
  );
  const opened = (await svc.execute(
    "tradeSessionOpen",
    { replace: view.session, revision: 0 },
    file,
  )) as TradeSessionOpened;
  const changed = path.join(dir, "changed.xlsx");
  await fs.writeFile(changed, "different");
  await expect(
    svc.execute(
      "tradeSessionSource",
      { session: opened.view.session, table: opened.draft.table },
      changed,
    ),
  ).rejects.toThrow("отличается");
  const renamed = path.join(dir, "renamed.xlsx");
  await fs.copyFile(source, renamed);
  expect(
    await svc.execute(
      "tradeSessionSource",
      { session: opened.view.session, table: opened.draft.table },
      renamed,
    ),
  ).toBe(true);
  await svc.execute("tradeSessionSave", {
    session: opened.view.session,
    revision: 0,
    draft: opened.draft,
  });
  expect((await readTradeSession(file)).session.tables[0].file).toBe(
    "source.xlsx",
  );
});
