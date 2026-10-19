import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { createHash } from "node:crypto";
import { read, utils, write } from "xlsx";
import {
  openTradeFiles,
  exportOriginal,
} from "../../src/core/trading/workbook.js";
import { simulate } from "../../src/core/trading/planner.js";
import { inspectTradeData } from "../../src/core/trading/quality.js";
import { tradeRecipeSchema } from "../../src/shared/trading.js";
const root = await fs.mkdtemp(path.join(os.tmpdir(), "sf-tradebench-"));
const output: Record<string, unknown> = {
  scope: "synthetic local benchmark, single process, not a speed guarantee",
  node: process.version,
  physicalRows: 99981,
  products: 4999,
  stores: 20,
};
const phases: Record<string, { ms: number; rssMiB: number }> = {};
async function measure<T>(name: string, fn: () => T | Promise<T>): Promise<T> {
  const start = performance.now(),
    value = await fn();
  phases[name] = {
    ms: Math.round(performance.now() - start),
    rssMiB: Math.round(process.memoryUsage().rss / 1048576),
  };
  return value;
}
const digest = (b: Buffer) => createHash("sha256").update(b).digest("hex");
try {
  const source = path.join(root, "large.xlsx"),
    copy = path.join(root, "copy.xlsx");
  await measure("writeFixture", async () => {
    const rows: (string | number)[][] = [
      ["SKU", "Name", "Store", "Stock", "Sales", "Reserve", "Pack"],
    ];
    for (let sku = 0; sku < 4999; sku++)
      for (let store = 0; store < 20; store++)
        rows.push([
          "SKU" + String(sku).padStart(5, "0"),
          "Product " + sku,
          "Store" + String(store).padStart(2, "0"),
          store === 0 ? 40 : 0,
          store,
          0,
          1,
        ]);
    const book = utils.book_new();
    utils.book_append_sheet(book, utils.aoa_to_sheet(rows), "Inventory");
    await fs.writeFile(
      source,
      write(book, { type: "buffer", bookType: "xlsx", compression: true }),
    );
  });
  output.fileBytes = (await fs.stat(source)).size;
  const before = digest(await fs.readFile(source));
  const session = await measure("open", () => openTradeFiles([source]));
  const mapping = {
    sku: "SKU",
    name: "Name",
    store: "Store",
    stock: "Stock",
    sales: "Sales",
    reserve: "Reserve",
    pack: "Pack",
  };
  const quality = await measure("quality", () =>
    inspectTradeData(session.tables, mapping, "reject"),
  );
  if (quality.issueCount) throw new Error("Synthetic fixture has conflicts");
  const recipe = tradeRecipeSchema.parse({
    version: 1,
    mapping,
    rules: [
      { name: "Replenish", sources: ["Store00"], minimum: 1, targetStock: 5 },
    ],
  });
  const result = await measure("simulate", () =>
    simulate(session.tables, recipe, 0),
  );
  if (
    result.plan.before !== 199960 ||
    result.plan.after !== 199960 ||
    result.plan.quantity !== 194961 ||
    result.plan.lines.length !== 94981
  )
    throw new Error("Large-plan invariant mismatch");
  await measure("exportOriginal", () =>
    exportOriginal(session, session.tables[0].id, copy),
  );
  const parsed = read(await fs.readFile(copy), {
    type: "buffer",
    sheetRows: 2,
  });
  if (parsed.Sheets.Inventory.A2.v !== "SKU00000")
    throw new Error("Identifier roundtrip mismatch");
  output.sourceUnchanged = before === digest(await fs.readFile(source));
  output.copyByteIdentical = before === digest(await fs.readFile(copy));
  output.plan = {
    lines: result.plan.lines.length,
    quantity: result.plan.quantity,
    before: result.plan.before,
    after: result.plan.after,
  };
  output.phases = phases;
  await fs.writeFile(
    "excel-audit/20261017-200935/benchmark.json",
    JSON.stringify(output, null, 2),
  );
  console.log(JSON.stringify(output, null, 2));
} finally {
  const resolved = await fs.realpath(root),
    tempRoot = await fs.realpath(os.tmpdir());
  if (
    !resolved.startsWith(tempRoot + path.sep) ||
    !path.basename(resolved).startsWith("sf-tradebench-")
  )
    throw new Error("Unexpected cleanup path");
  await fs.rm(resolved, { recursive: true, force: true });
}

