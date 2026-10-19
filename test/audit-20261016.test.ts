// Independent audit: desired contracts; failures document defects, not fixes.
// All filesystem writes are confined to fresh synthetic directories.
import { afterEach, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { Service } from "../src/core/service";
import { UserStore } from "../src/core/auth/users";
import { readTableFile, writeTableFile } from "../src/core/table/formats";
import { uniqueHeaders } from "../src/core/table/sheet";
import { runTransfer } from "../src/core/table/transfer";
import { transferDefSchema } from "../src/shared/transfer";

const roots: string[] = [];
const services: Service[] = [];
function temp() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sf-audit-20261016-"));
  roots.push(root);
  return root;
}
afterEach(() => {
  vi.restoreAllMocks();
  for (const svc of services.splice(0)) {
    svc.workflow.dispose();
    svc.db.close();
  }
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

it("AUD16-TYPES-UI: real excelExport preserves number and boolean cell types", async () => {
  const root = temp();
  const svc = new Service(path.join(root, "data"));
  services.push(svc);
  const input = path.join(root, "input.xlsx");
  const output = path.join(root, "output.xlsx");
  const book = new ExcelJS.Workbook();
  book.addWorksheet("Data").addRows([["SKU", "Price", "Qty", "Enabled"], ["007", 12.5, 5, true]]);
  await book.xlsx.writeFile(input);
  const opened = await svc.excel.open(input);
  await svc.execute("excelExport", { token: opened.token, sheet: "Data" }, output);
  const result = new ExcelJS.Workbook();
  await result.xlsx.readFile(output);
  const row = result.worksheets[0].getRow(2);
  expect(row.getCell(1).value).toBe("007");
  expect([row.getCell(2).value, row.getCell(3).value, row.getCell(4).value]).toEqual([12.5, 5, true]);
});

it("AUD16-TYPES-TEXT: table writer preserves text that resembles decimal or boolean", async () => {
  const root = temp();
  const file = path.join(root, "text.xlsx");
  await writeTableFile(file, ["Version", "Text"], [["12.5", "true"]]);
  const result = new ExcelJS.Workbook();
  await result.xlsx.readFile(file);
  expect([result.worksheets[0].getCell("A2").value, result.worksheets[0].getCell("B2").value]).toEqual(["12.5", "true"]);
});

it("AUD16-AUTH-READ: unreadable users store must not disable protection", () => {
  const root = temp();
  const file = path.join(root, "users.json");
  const store = new UserStore(file);
  store.create({ name: "Synthetic owner", role: "owner", pin: "123456" });
  expect(store.protected).toBe(true);
  const original = fs.readFileSync;
  vi.spyOn(fs, "readFileSync").mockImplementation(((...args: Parameters<typeof original>) => {
    if (String(args[0]) === file) throw Object.assign(new Error("Synthetic access denied"), { code: "EACCES" });
    return original(...args);
  }) as typeof original);
  expect(store.protected).toBe(true);
});

it("AUD16-AUTH-DIRECTORY: real filesystem read error must not mean first run", () => {
  const root = temp();
  const file = path.join(root, "users.json");
  fs.mkdirSync(file);
  expect(new UserStore(file).protected).toBe(true);
});

it("AUD16-CORRUPT: invalid XLSX is rejected without touching source", async () => {
  const file = path.join(temp(), "broken.xlsx");
  const contents = Buffer.from("synthetic invalid archive");
  fs.writeFileSync(file, contents);
  await expect(readTableFile(file)).rejects.toThrow();
  expect(fs.readFileSync(file)).toEqual(contents);
});

it("AUD16-HEADERS: generated duplicate names must not collide with existing headers", () => {
  const headers = uniqueHeaders(["Price", "Price", "Price (2)"], []);
  expect(new Set(headers).size).toBe(headers.length);
});

async function split(root: string, input: string) {
  return runTransfer({
    def: transferDefSchema.parse({ mode: "copy", splitBy: "Group", columns: [{ source: "SKU", target: "SKU" }, { source: "Group", target: "Group" }] }),
    sources: [{ id: "synthetic", name: path.basename(input), path: input }],
    dryRun: false,
    hooks: { cancelled: () => false, progress: () => {} },
    output: { file: path.join(root, "result.csv"), backupDir: path.join(root, "backups") },
  });
}
it("AUD16-SPLIT-COLLISION: different groups cannot silently overwrite each other", async () => {
  const root = temp();
  const input = path.join(root, "input.csv");
  fs.writeFileSync(input, "SKU;Group\n1;A/B\n2;A\\B\n");
  const result = await split(root, input);
  expect(result.outputs.length).toBe(2);
  expect(new Set(result.outputs.map((o) => o.file.toLowerCase())).size).toBe(2);
});

it("AUD16-SPLIT-SOURCE: generated split paths must never replace the source", async () => {
  const root = temp();
  const input = path.join(root, "result - A.csv");
  const original = "SKU;Group;Note\n1;A;PRESERVE_SYNTHETIC_SOURCE\n";
  fs.writeFileSync(input, original);
  await split(root, input).catch(() => undefined); // Safe rejection is also acceptable.
  expect(fs.readFileSync(input, "utf8")).toBe(original);
});

it("AUD16-SPLIT-BACKUP: preexisting split files must remain recoverable", async () => {
  const root = temp();
  const input = path.join(root, "input.csv");
  const existing = path.join(root, "result - A.csv");
  fs.writeFileSync(input, "SKU;Group\n1;A\n");
  const original = "SKU;Group\nOLD_SYNTHETIC;A\n";
  fs.writeFileSync(existing, original);
  const result = await split(root, input);
  const kept = fs.readFileSync(existing, "utf8") === original;
  const backedUp = result.backup !== null || (fs.existsSync(path.join(root, "backups")) && fs.readdirSync(path.join(root, "backups")).some((name) => fs.readFileSync(path.join(root, "backups", name), "utf8") === original));
  expect(kept || backedUp).toBe(true);
});
