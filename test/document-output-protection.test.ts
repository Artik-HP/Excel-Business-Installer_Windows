import fs from "node:fs";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { Service } from "../src/core/service";
import { Database } from "../src/core/database";
import type { DocBuild } from "../src/shared/documents";

const root = path.resolve("local-work/stages/20261119-capability-audit/ut");
const services: Service[] = [];
const directories: string[] = [];
afterEach(() => {
  for (const svc of services.splice(0)) { svc.workflow.dispose(); svc.db.close(); }
  for (const dir of directories.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
async function setup() {
  fs.mkdirSync(root, { recursive: true });
  const dir = fs.mkdtempSync(path.join(root, "p-"));
  directories.push(dir);
  const svc = new Service(dir);
  services.push(svc);
  const demo = path.join(dir, "demo.sqlite");
  new Database(demo).close();
  const built = await svc.execute("docCreate", {
    source: { kind: "invoice", data: { customer: "Проверочный покупатель", lines: [{ sku: "001", name: "Чай", qty: 1000, price: 1234 }] } },
    lang: "ru",
  }) as DocBuild;
  const input = { source: { kind: "journal", id: built.journalId }, lang: "ru" };
  return { dir, svc, demo, input };
}

it("document XLSX cannot replace the closed demo database", async () => {
  const t = await setup(), before = fs.readFileSync(t.demo);
  const result = await t.svc.execute("docXlsx", t.input, t.demo).catch((error: unknown) => error);
  expect(fs.readFileSync(t.demo)).toEqual(before);
  expect(result).toBeInstanceOf(Error);
});

it("document XLSX cannot create a SQLite sidecar selected through a junction", async () => {
  const t = await setup(), alias = path.join(t.dir, "alias");
  fs.symlinkSync(t.dir, alias, process.platform === "win32" ? "junction" : "dir");
  try {
    const output = path.join(alias, "demo.sqlite-wal");
    const result = await t.svc.execute("docXlsx", t.input, output).catch((error: unknown) => error);
    expect(fs.existsSync(output)).toBe(false);
    expect(result).toBeInstanceOf(Error);
  } finally { fs.unlinkSync(alias); }
});

it("document XLSX refuses a database hard link even with the XLSX extension", async () => {
  const t = await setup(), alias = path.join(t.dir, "database.xlsx");
  fs.linkSync(t.demo, alias);
  const result = await t.svc.execute("docXlsx", t.input, alias).catch((error: unknown) => error);
  expect(fs.statSync(alias).nlink).toBe(2);
  expect(result).toBeInstanceOf(Error);
});

it("document XLSX leaves an existing file with the wrong extension unchanged", async () => {
  const t = await setup(), output = path.join(t.dir, "keep.json");
  fs.writeFileSync(output, '{"synthetic":"preserved"}');
  const result = await t.svc.execute("docXlsx", t.input, output).catch((error: unknown) => error);
  expect(fs.readFileSync(output, "utf8")).toBe('{"synthetic":"preserved"}');
  expect(result).toBeInstanceOf(Error);
});

it("a normal document XLSX remains numeric, readable and replaceable", async () => {
  const t = await setup(), output = path.join(t.dir, "invoice.xlsx");
  await t.svc.execute("docXlsx", t.input, output);
  await t.svc.execute("docXlsx", t.input, output);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(output);
  const numbers: number[] = [];
  workbook.worksheets[0].eachRow(row => row.eachCell(cell => {
    if (typeof cell.value === "number") numbers.push(cell.value);
  }));
  expect(numbers).toContain(12.34);
  expect(Database.diagnose(t.demo).issues).toEqual([]);
});
