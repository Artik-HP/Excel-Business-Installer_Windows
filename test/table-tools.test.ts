import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Service } from "../src/core/service";
import { autoMapping } from "../src/core/excel";
import type { Preview } from "../src/shared/contracts";
import type { CheckResult } from "../src/shared/clean";
import type { CleanResponse } from "../src/core/modules/table";

const dirs: string[] = [];
const services: Service[] = [];
afterEach(() => {
  for (const s of services.splice(0)) s.db.close();
  for (const d of dirs.splice(0))
    fs.rmSync(d, { recursive: true, force: true });
});
async function open(csv: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-tools-"));
  dirs.push(dir);
  const svc = new Service(dir);
  services.push(svc);
  const file = path.join(dir, "data.csv");
  fs.writeFileSync(file, csv);
  const preview = (await svc.execute("excelOpen", {}, file)) as Preview;
  return { svc, preview, sheet: preview.sheets[0].name, token: preview.token };
}
const csv =
  "Артикул;Название;Цена\n 007 ; чай  чёрный ;1 234,50 ₴\n 007 ; чай  чёрный ;1 234,50 ₴\n008;Кофе;abc\n";
const ops = [
  { op: "trim" },
  { op: "dedupe" },
  { op: "toNumber", columns: ["Цена"], onError: "blank" },
];

describe("Data tools on an opened table", () => {
  it("previews without changing anything, then applies to the working copy only", async () => {
    const { svc, token, sheet } = await open(csv);
    const preview = (await svc.execute("excelClean", {
      token,
      sheet,
      ops,
      apply: false,
    })) as CleanResponse;
    expect(preview).toMatchObject({
      applied: false,
      rowsBefore: 3,
      rowsAfter: 2,
      canUndo: false,
    });
    expect(preview.sample).toEqual([
      ["007", "чай чёрный", "1234.5"],
      ["008", "Кофе", ""],
    ]);
    expect(preview.reports.map((r) => [r.op, r.changed, r.removed])).toEqual([
      ["trim", 4, 0], // 2 ячейки × 2 одинаковые строки
      ["dedupe", 0, 1],
      ["toNumber", 2, 0], // 1 234,50 ₴ → 1234.5 и «abc» → пусто
    ]);
    // still the original
    expect(svc.excel.files.get(token)!.sheets[0].rows).toHaveLength(3);
    const applied = (await svc.execute("excelClean", {
      token,
      sheet,
      ops,
      apply: true,
    })) as CleanResponse;
    expect(applied).toMatchObject({
      applied: true,
      rowsAfter: 2,
      canUndo: true,
      canRedo: false,
    });
    expect(applied.preview!.sheets[0].rows).toEqual(applied.sample);
    expect(svc.excel.files.get(token)!.sheets[0].rowNumbers).toEqual([2, 4]); // source row numbers kept
    expect(
      fs.readFileSync(path.join(path.dirname(svc.db.file), "data.csv"), "utf8"),
    ).toBe(csv); // file untouched
    expect(
      svc.db.one("SELECT id FROM audit WHERE action='excel.clean'"),
    ).toBeDefined();
  });
  it("undo and redo walk through the history and a new change clears redo", async () => {
    const { svc, token, sheet } = await open(csv);
    await svc.execute("excelClean", {
      token,
      sheet,
      ops: [{ op: "trim" }],
      apply: true,
    });
    await svc.execute("excelClean", {
      token,
      sheet,
      ops: [{ op: "dedupe" }],
      apply: true,
    });
    const rows = () => svc.excel.files.get(token)!.sheets[0].rows.length;
    expect(rows()).toBe(2);
    const undo = (await svc.execute("excelUndo", { token, sheet })) as {
      canUndo: boolean;
      canRedo: boolean;
    };
    expect(undo).toMatchObject({ canUndo: true, canRedo: true });
    expect(rows()).toBe(3);
    await svc.execute("excelUndo", { token, sheet });
    expect(svc.excel.files.get(token)!.sheets[0].rows[0][0]).toBe(" 007 "); // fully back to the original
    await expect(svc.execute("excelUndo", { token, sheet })).rejects.toThrow(
      "Нечего отменять",
    );
    await svc.execute("excelRedo", { token, sheet });
    expect(svc.excel.files.get(token)!.sheets[0].rows[0][0]).toBe("007");
    await svc.execute("excelClean", {
      token,
      sheet,
      ops: [{ op: "case", mode: "upper" }],
      apply: true,
    });
    await expect(svc.execute("excelRedo", { token, sheet })).rejects.toThrow(
      "Нечего повторять",
    );
  });
  it("changes the content identity so a cleaned file is not mistaken for the original import", async () => {
    const { svc, token, sheet } = await open(csv);
    const before = svc.excel.files.get(token)!.hash;
    await svc.execute("excelClean", {
      token,
      sheet,
      ops: [{ op: "trim" }],
      apply: true,
    });
    expect(svc.excel.files.get(token)!.hash).not.toBe(before);
    await svc.execute("excelUndo", { token, sheet });
    // identity follows the content: undo returns to a state with the same rows but the hash is content-derived
    expect(svc.excel.files.get(token)!.hash).toHaveLength(64);
  });
  it("cleaned data flows into the existing catalogue import", async () => {
    const { svc, token, sheet } = await open(
      "Артикул;Название;Цена\n 007 ; чай  чёрный ;1 234,50 ₴\n008;Кофе;7,5\n",
    );
    const before = svc.excel.plan({
      token,
      sheet,
      mapping: autoMapping(["Артикул", "Название", "Цена"]),
      mode: "catalog",
      policy: "create",
    });
    expect(before.validation.errors.length).toBeGreaterThan(0); // "1 234,50 ₴" is rejected by the strict importer
    await svc.execute("excelClean", {
      token,
      sheet,
      ops: [{ op: "trim" }, { op: "toNumber", columns: ["Цена"] }],
      apply: true,
    });
    const input = {
      token,
      sheet,
      mapping: autoMapping(["Артикул", "Название", "Цена"]),
      mode: "catalog" as const,
      policy: "create" as const,
    };
    expect(svc.excel.plan(input).validation).toMatchObject({
      creates: 2,
      errors: [],
    });
    svc.excel.commit({ ...input, id: randomUUID() });
    expect(
      svc.db.one<{ price: number; name: string }>(
        "SELECT price,name FROM products WHERE sku='007'",
      ),
    ).toEqual({
      price: 123450,
      name: "чай чёрный",
    });
  });
  it("deletes selected rows (undoable) and rejects rows outside the table", async () => {
    const { svc, token, sheet } = await open(csv);
    const r = (await svc.execute("excelDeleteRows", {
      token,
      sheet,
      rows: [0, 2],
    })) as CleanResponse;
    expect(r).toMatchObject({ rowsBefore: 3, rowsAfter: 1 });
    expect(svc.excel.files.get(token)!.sheets[0].rowNumbers).toEqual([3]);
    await svc.execute("excelUndo", { token, sheet });
    expect(svc.excel.files.get(token)!.sheets[0].rows).toHaveLength(3);
    await expect(
      svc.execute("excelDeleteRows", { token, sheet, rows: [99] }),
    ).rejects.toThrow("вне таблицы");
  });
  it("runs data checks on the open sheet", async () => {
    const { svc, token, sheet } = await open(
      "Артикул;Название\nA;x\nA;\nB;y\n",
    );
    const results = (await svc.execute("excelCheck", {
      token,
      sheet,
      checks: [
        { check: "unique", columns: ["Артикул"] },
        { check: "required", columns: ["Название"] },
      ],
    })) as CheckResult[];
    expect(results[0].issues[0]).toMatchObject({ row: 3, code: "duplicate" });
    expect(results[1].issues[0]).toMatchObject({ row: 3, column: "Название" });
  });
  it("reports configuration errors with the step number and unknown tokens", async () => {
    const { svc, token, sheet } = await open(csv);
    await expect(
      svc.execute("excelClean", {
        token,
        sheet,
        ops: [{ op: "trim" }, { op: "deleteColumns", columns: ["Нет"] }],
        apply: false,
      }),
    ).rejects.toThrow("Шаг 2");
    await expect(
      svc.execute("excelClean", {
        token: randomUUID(),
        sheet,
        ops: [{ op: "trim" }],
        apply: false,
      }),
    ).rejects.toThrow("повторно");
    await expect(
      svc.execute("excelClean", {
        token,
        sheet: "Нет",
        ops: [{ op: "trim" }],
        apply: false,
      }),
    ).rejects.toThrow("повторно");
    await expect(
      svc.execute("excelClean", { token, sheet, ops: [], apply: false }),
    ).rejects.toThrow();
  });
});
