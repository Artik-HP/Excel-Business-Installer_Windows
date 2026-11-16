import { afterEach, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import * as XLSX from "xlsx";
import ExcelJS from "exceljs";
import { Service } from "../src/core/service";
import { readTableFile } from "../src/core/table/formats";
import { nativeRows } from "../src/core/table/cell-values";

const roots: string[] = [];
const services: Service[] = [];
const temp = () => { const root = fs.mkdtempSync(path.join(os.tmpdir(), "sf-session-audit-")); roots.push(root); return root; };
const service = (dir: string) => { const svc = new Service(dir); services.push(svc); return svc; };
afterEach(() => {
  for (const svc of services.splice(0)) { svc.workflow.dispose(); svc.db.close(); }
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

it("restore must not reuse a locally trusted transfer ID with substituted file metadata", async () => {
  const root = temp();
  const target = service(path.join(root, "target"));
  const id = randomUUID();
  target.localTransfers.add(id); // Represents an ID from a legitimate local run/old backup.
  const incoming = service(path.join(root, "incoming"));
  const victim = path.join(root, "synthetic-victim.txt");
  const contents = "SYNTHETIC DATA - PRESERVE";
  fs.writeFileSync(victim, contents);
  const outputs = [{ role: "output", file: victim, rows: 1, bytes: contents.length,
    hash: createHash("sha256").update(contents).digest("hex") }];
  incoming.db.run("INSERT INTO transfer_runs(id,created,finished,mode,template,status,summary,sources,outputs,backup,log,error) VALUES(?,?,?,'copy',NULL,'done','{}','[]',?,NULL,'{}',NULL)",
    id, new Date().toISOString(), new Date().toISOString(), JSON.stringify(outputs));
  const backup = path.join(root, "incoming.sqlite");
  await incoming.db.backupTo(backup);
  await target.restore(backup);
  await expect(target.execute("transferRollback", { id })).rejects.toThrow();
  expect(fs.readFileSync(victim, "utf8")).toBe(contents);
});

it("XLSB rejects a merge outside its small worksheet dimensions without expanding rows", async () => {
  const root = temp();
  const file = path.join(root, "oversized-merge.xlsb");
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([["SKU", "Name"], ["007", "Synthetic"]]);
  sheet["!merges"] = [{ s: { r: 1, c: 0 }, e: { r: 2_000_000, c: 1 } }];
  XLSX.utils.book_append_sheet(book, sheet, "Data");
  fs.writeFileSync(file, XLSX.write(book, { type: "buffer", bookType: "xlsb" }));
  const before = fs.readFileSync(file);
  const started = Date.now();
  await expect(readTableFile(file)).rejects.toThrow(/объедин|лимит/i);
  expect(Date.now() - started).toBeLessThan(3000);
  expect(fs.readFileSync(file)).toEqual(before);
});

it("XLSB still permits merged title cells above the actual table", async () => {
  const file = path.join(temp(), "merged-title.xlsb");
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([["Synthetic title"], ["SKU", "Название"], ["007", "Чай"]]);
  sheet["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 1 } }];
  XLSX.utils.book_append_sheet(book, sheet, "Data");
  fs.writeFileSync(file, XLSX.write(book, { type: "buffer", bookType: "xlsb" }));
  expect((await readTableFile(file)).sheets[0].rows).toEqual([["007", "Чай"]]);
});

it("table cleanup preserves native cells across rename, column moves, sorting and undo", async () => {
  const root = temp();
  const svc = service(path.join(root, "data"));
  const file = path.join(root, "typed.xlsx");
  const book = new ExcelJS.Workbook();
  book.addWorksheet("Data").addRows([["SKU", "Price", "Enabled"], ["B", 12.5, true], ["A", 5, false]]);
  await book.xlsx.writeFile(file);
  const opened = await svc.excel.open(file);
  const input = { token: opened.token, sheet: "Data" };
  await svc.execute("excelClean", { ...input, apply: true, ops: [
    { op: "renameColumn", from: "Price", to: "Amount" },
    { op: "moveColumn", column: "Amount", to: 0 },
    { op: "sort", column: "SKU", direction: "asc", kind: "text" },
  ] });
  const sheet = svc.excel.files.get(opened.token)!.sheets[0];
  expect(nativeRows(sheet)).toEqual([[5, "A", false], [12.5, "B", true]]);
  await svc.execute("excelUndo", input);
  expect(nativeRows(sheet)).toEqual([["B", 12.5, true], ["A", 5, false]]);
  await svc.execute("excelRedo", input);
  expect(nativeRows(sheet)).toEqual([[5, "A", false], [12.5, "B", true]]);
  const output = path.join(root, "cleaned.xlsx");
  await svc.execute("excelExport", input, output);
  const result = new ExcelJS.Workbook();
  await result.xlsx.readFile(output);
  expect([result.worksheets[0].getCell("A2").value, result.worksheets[0].getCell("C2").value]).toEqual([5, false]);
});

it("explicit text conversion changes native types, preview is pure and undo restores types", async () => {
  const root = temp();
  const svc = service(path.join(root, "data"));
  const file = path.join(root, "typed.xlsx");
  const book = new ExcelJS.Workbook();
  book.addWorksheet("Data").addRows([["SKU", "Price"], ["007", 12.5]]);
  await book.xlsx.writeFile(file);
  const opened = await svc.excel.open(file);
  const input = { token: opened.token, sheet: "Data", ops: [{ op: "toText", columns: ["Price"] }] };
  const sheet = svc.excel.files.get(opened.token)!.sheets[0];
  await svc.execute("excelClean", { ...input, apply: false });
  expect(nativeRows(sheet)[0]).toEqual(["007", 12.5]);
  await svc.execute("excelClean", { ...input, apply: true });
  expect(nativeRows(sheet)[0]).toEqual(["007", "12.5"]);
  const output = path.join(root, "text.xlsx");
  await svc.execute("excelExport", { token: opened.token, sheet: "Data" }, output);
  const result = new ExcelJS.Workbook();
  await result.xlsx.readFile(output);
  expect(result.worksheets[0].getCell("B2").value).toBe("12.5");
  await svc.execute("excelUndo", { token: opened.token, sheet: "Data" });
  expect(nativeRows(sheet)[0]).toEqual(["007", 12.5]);
});

it("number conversion exports actual numbers while retaining long precise values as text", async () => {
  const root = temp();
  const svc = service(path.join(root, "data"));
  const file = path.join(root, "source.csv");
  fs.writeFileSync(file, "SKU;Amount\n007;12,50\n008;12345678901234567890\n");
  const opened = await svc.excel.open(file);
  const sheet = opened.sheets[0].name;
  await svc.execute("excelClean", { token: opened.token, sheet, apply: true,
    ops: [{ op: "toNumber", columns: ["Amount"], onError: "keep" }] });
  const output = path.join(root, "numbers.xlsx");
  await svc.execute("excelExport", { token: opened.token, sheet }, output);
  const result = new ExcelJS.Workbook();
  await result.xlsx.readFile(output);
  expect(result.worksheets[0].getCell("B2").value).toBe(12.5);
  expect(result.worksheets[0].getCell("B3").value).toBe("12345678901234567890");
  expect(result.worksheets[0].getCell("A2").value).toBe("007");
});
