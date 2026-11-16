import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { generateKeyPairSync, sign } from "node:crypto";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { afterEach, expect, it, vi } from "vitest";
import { Service } from "../src/core/service";
import { Licensing } from "../src/core/licensing";
import { readOdsTables } from "../src/core/table/ods";
import { buildSheet, LIMITS } from "../src/core/table/sheet";
import { BackupCenter } from "../src/core/backup-center";

const root = path.resolve("local-work/stages/20261103-full-audit/unit");
fs.mkdirSync(root, { recursive: true });
const services: Service[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const svc of services.splice(0)) { svc.workflow.dispose(); svc.db.close(); }
});
function setup() {
  const dir = fs.mkdtempSync(path.join(root, "p-"));
  const svc = new Service(path.join(dir, "data"));
  services.push(svc);
  return { dir, svc };
}
function changeAfterRead(target: string, change: () => Promise<void>) {
  const original = fsp.readFile;
  let changed = false;
  vi.spyOn(fsp, "readFile").mockImplementation((async (...args: Parameters<typeof fsp.readFile>) => {
    const value = await original(...args);
    if (!changed && String(args[0]) === target) { changed = true; await change(); }
    return value;
  }) as typeof fsp.readFile);
}
it("rejects source changes during parsing instead of binding old rows to a new file hash", async () => {
  const { dir, svc } = setup(), file = path.join(dir, "changing.json");
  fs.writeFileSync(file, '[{"SKU":"A","Name":"Before"}]');
  changeAfterRead(file, () => fsp.writeFile(file, '[{"SKU":"B","Name":"After"}]'));
  await expect(svc.excel.open(file)).rejects.toThrow(/измен|повтор/i);
  expect(svc.excel.files.size).toBe(0);
});
it("keeps all three working files when opening a new file fails after parsing", async () => {
  const { dir, svc } = setup();
  for (let i = 0; i < 3; i++) {
    const file = path.join(dir, `existing-${i}.json`);
    fs.writeFileSync(file, '[{"SKU":"A","Name":"Existing"}]');
    await svc.excel.open(file);
  }
  const tokens = [...svc.excel.files.keys()], file = path.join(dir, "removed.json");
  fs.writeFileSync(file, '[{"SKU":"B","Name":"New"}]');
  changeAfterRead(file, () => fsp.unlink(file));
  await expect(svc.excel.open(file)).rejects.toThrow();
  expect([...svc.excel.files.keys()]).toEqual(tokens);
});
it("rejects an oversized source before hashing its contents", async () => {
  const { dir, svc } = setup(), file = path.join(dir, "oversized.csv");
  fs.writeFileSync(file, ""); fs.truncateSync(file, 201 * 1024 * 1024);
  await expect(svc.excel.open(file)).rejects.toThrow("200 МБ");
  expect(svc.excel.files.size).toBe(0);
});
it("exports formulas with the edited working workbook including renamed sheets", async () => {
  const { dir, svc } = setup(), source = path.join(dir, "source.xlsx"), output = path.join(dir, "formula.xlsx");
  const book = new ExcelJS.Workbook(), sheet = book.addWorksheet("Товары");
  sheet.addRows([["SKU", "Название"], ["A", "До правки"]]);
  await book.xlsx.writeFile(source);
  const before = fs.readFileSync(source), preview = await svc.excel.open(source);
  await svc.execute("excelEditRange", { token: preview.token, sheet: "Товары", row: 0, column: 1, values: [["После правки"]] });
  await svc.execute("excelSheet", { token: preview.token, sheet: "Товары", operation: "rename", name: "Изменённый" });
  await svc.execute("excelFormulaExport", { token: preview.token, sheet: "Изменённый", cell: "C2", formula: "=1+1", version: "2007", syntax: "en", confirm: true }, output);
  const saved = new ExcelJS.Workbook(); await saved.xlsx.readFile(output);
  expect(saved.getWorksheet("Изменённый")!.getCell("B2").value).toBe("После правки");
  expect(saved.getWorksheet("Изменённый")!.getCell("C2").value).toMatchObject({ formula: "1+1" });
  expect(fs.readFileSync(source)).toEqual(before);
});
it("restores source identity and formula-copy formatting when all edits are undone", async () => {
  const { dir, svc } = setup(), source = path.join(dir, "undo.xlsx"), output = path.join(dir, "undo-formula.xlsx");
  const book = new ExcelJS.Workbook(), sheet = book.addWorksheet("Data");
  sheet.addRows([["SKU", "Название"], ["A", "Original"]]); sheet.getCell("B2").font = { bold: true };
  await book.xlsx.writeFile(source);
  const preview = await svc.excel.open(source), initialHash = svc.excel.files.get(preview.token)!.hash;
  await svc.execute("excelEditRange", { token: preview.token, sheet: "Data", row: 0, column: 1, values: [["Edited"]] });
  await svc.execute("excelUndo", { token: preview.token, sheet: "Data" });
  expect(svc.excel.preview(preview.token).modified).toBe(false);
  expect(svc.excel.files.get(preview.token)!.hash).toBe(initialHash);
  await svc.execute("excelFormulaExport", { token: preview.token, sheet: "Data", cell: "C2", formula: "=1+1", version: "2007", syntax: "en", confirm: true }, output);
  const saved = new ExcelJS.Workbook(); await saved.xlsx.readFile(output);
  expect(saved.getWorksheet("Data")!.getCell("B2").font.bold).toBe(true);
});
it("preserves activation details after expiry and limits repeated anchor writes", () => {
  const dir = fs.mkdtempSync(path.join(root, "license-"));
  const keys = generateKeyPairSync("ed25519");
  let now = Date.UTC(2026, 10, 3, 12);
  const access = new Licensing({ files: [path.join(dir, "a.json"), path.join(dir, "b.json")], publicKey: keys.publicKey.export({ type: "spki", format: "pem" }).toString(), start: true, clock: () => now, monotonic: () => 0 });
  const body = Buffer.from(JSON.stringify({ product: "StoreFlow", version: 1, id: "synthetic-expiry", owner: "Test", issuedAt: new Date(now).toISOString(), expiresAt: new Date(now + 60000).toISOString(), plan: "custom", seats: 2, features: ["all"], maxVersion: "99.0.0" })).toString("base64url");
  const activated = access.activate(`SF1.${body}.${sign(null, Buffer.from(body), keys.privateKey).toString("base64url")}`);
  now += 60000;
  expect(access.status()).toMatchObject({ status: "expired", writable: false, activatedAt: activated.activatedAt, seats: 2, features: ["all"], maxVersion: "99.0.0" });
  const rename = vi.spyOn(fs, "renameSync");
  for (let i = 0; i < 20; i++) access.status();
  expect(rename).not.toHaveBeenCalled();
  now += 30000; access.status();
  expect(rename).toHaveBeenCalledTimes(2);
});
it("refuses a source-preserving formula copy when the original file has changed", async () => {
  const { dir, svc } = setup(), source = path.join(dir, "external-change.xlsx"), output = path.join(dir, "formula.xlsx");
  const book = new ExcelJS.Workbook(), sheet = book.addWorksheet("Data");
  sheet.addRows([["SKU", "Name"], ["A", "Original"]]); await book.xlsx.writeFile(source);
  const preview = await svc.excel.open(source);
  sheet.getCell("B2").value = "External change"; await book.xlsx.writeFile(source);
  await expect(svc.execute("excelFormulaExport", { token: preview.token, sheet: "Data", cell: "C2", formula: "=1+1", version: "2007", syntax: "en", confirm: true }, output)).rejects.toThrow(/изменился/);
  expect(fs.existsSync(output)).toBe(false);
});
async function ods(sheets: number, repeat = "1", columns = "1") {
  const zip = new JSZip();
  zip.file("content.xml", `<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:spreadsheet>${Array.from({ length: sheets }, (_, i) => `<table:table table:name="S${i}"><table:table-row table:number-rows-repeated="${repeat}"><table:table-cell table:number-columns-repeated="${columns}"><text:p>A</text:p></table:table-cell></table:table-row></table:table>`).join("")}</office:spreadsheet></office:body></office:document-content>`);
  return zip.generateAsync({ type: "nodebuffer" });
}
it("rejects total ODS rows across individually permitted sheets", async () => {
  await expect(readOdsTables(await ods(4, "65000"))).rejects.toThrow(/книг|суммар/i);
});
it("rejects total ODS cells before constructing downstream sheet matrices", async () => {
  await expect(readOdsTables(await ods(6, "2000", "200"))).rejects.toThrow(/книг|суммар/i);
});
it("counts padding to the widest ODS row in the workbook cell budget", async () => {
  const zip = new JSZip();
  zip.file("content.xml", '<office:document-content><office:body><office:spreadsheet><table:table table:name="Wide"><table:table-row><table:table-cell table:number-columns-repeated="200"><text:p>Header</text:p></table:table-cell></table:table-row><table:table-row table:number-rows-repeated="20000"><table:table-cell><text:p>A</text:p></table:table-cell></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>');
  const data = await zip.generateAsync({ type: "nodebuffer" });
  const error = await readOdsTables(data).then(() => "", error => String(error));
  expect(error).toMatch(/книг|суммар/i);
});
it("limits the number of ODS worksheets", async () => {
  await expect(readOdsTables(await ods(65))).rejects.toThrow(/лист/i);
});
it.each(["-1", "0", "1.5", "NaN", "Infinity"])("rejects malformed ODS repetition %s", async repeat => {
  await expect(readOdsTables(await ods(1, repeat))).rejects.toThrow(/повтор/i);
});
it("rejects invalid repeated columns rather than silently dropping nonblank cells", async () => {
  await expect(readOdsTables(await ods(1, "1", "1.5"))).rejects.toThrow(/повтор/i);
  await expect(readOdsTables(await ods(1, "1", "201"))).rejects.toThrow(/столбц/i);
});
it("honors cancellation delivered while ODS repeated rows are expanding", async () => {
  let cancelled = false, calls = 0, handle: NodeJS.Immediate | undefined;
  const data = await ods(1, "20000");
  try {
    await expect(readOdsTables(data, { cancelled: () => {
      if (++calls === 100) handle = setImmediate(() => { cancelled = true; });
      return cancelled;
    } })).rejects.toThrow("отменена");
    expect(calls).toBeGreaterThan(100);
  } finally { if (handle) clearImmediate(handle); }
});
async function odsSheet(titleRows: number, dataRows: number) {
  const cell = (value: string) => `<table:table-cell><text:p>${value}</text:p></table:table-cell>`;
  const title = titleRows ? `<table:table-row table:number-rows-repeated="${titleRows}">${cell("Отчёт")}</table:table-row>` : "";
  const zip = new JSZip();
  zip.file("content.xml", `<office:document-content><office:body><office:spreadsheet><table:table table:name="Data">${title}<table:table-row>${cell("SKU")}${cell("Name")}</table:table-row><table:table-row table:number-rows-repeated="${dataRows}">${cell("A")}${cell("B")}</table:table-row></table:table></office:spreadsheet></office:body></office:document-content>`);
  return zip.generateAsync({ type: "nodebuffer" });
}
it.each([0, LIMITS.headerScanRows - 1])("accepts the documented data-row maximum below %s ODS title rows and a header", async titleRows => {
  const [table] = await readOdsTables(await odsSheet(titleRows, LIMITS.maxRows));
  const sheet = buildSheet(table.name, table.matrix);
  expect(sheet.headerRow).toBe(titleRows + 1);
  expect(sheet.rows).toHaveLength(LIMITS.maxRows);
});
it("rejects one ODS data row beyond the per-sheet maximum", async () => {
  // The reader itself stops at the CSV ceiling (maxRows + headerScanRows + 1 materialized rows).
  await expect(readOdsTables(await odsSheet(0, LIMITS.maxRows + LIMITS.headerScanRows))).resolves.toHaveLength(1);
  await expect(readOdsTables(await odsSheet(0, LIMITS.maxRows + LIMITS.headerScanRows + 1))).rejects.toThrow(/строк/);
  const open = async () => {
    const [table] = await readOdsTables(await odsSheet(LIMITS.headerScanRows - 1, LIMITS.maxRows + 1));
    return buildSheet(table.name, table.matrix);
  };
  await expect(open()).rejects.toThrow(/строк/);
});
it.each(["oversized-manifest", "forged-size"])("rejects %s backups with a clear error and retains live data", async kind => {
  const { svc } = setup(), directory = path.join(svc.directory, "backups");
  fs.mkdirSync(directory, { recursive: true });
  const zip = new JSZip(); zip.file("manifest.json", Buffer.alloc(kind === "oversized-manifest" ? 1024 * 1024 + 1 : 65536, 0x61));
  const data = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  if (kind === "forged-size") {
    const central = data.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    expect(central).toBeGreaterThan(0); data.writeUInt32LE(1, central + 24);
  }
  fs.writeFileSync(path.join(directory, "invalid.sfbackup"), data);
  const before = svc.snapshot({});
  await expect(new BackupCenter(svc).verify("invalid.sfbackup")).rejects.toThrow(/предел распаковки|повреждена.*размер/i);
  expect(svc.snapshot({})).toEqual(before);
  expect(fs.readdirSync(directory).filter(name => name.startsWith(".verify-"))).toEqual([]);
});
