import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { afterEach, describe, expect, it } from "vitest";
import { Service } from "../src/core/service";
import { fileCheckActions, type FileCheck } from "../src/shared/file-check";
import { checkFile } from "../src/core/file-check";
const root = path.resolve("local-work/stages/20261101-hover-trial/file-tests"); fs.mkdirSync(root, { recursive: true });
const services: Service[] = [];
afterEach(() => { for (const s of services.splice(0)) { s.workflow.dispose(); s.db.close(); } });
const hash = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
function setup() { const dir = fs.mkdtempSync(path.join(root, "p-")); const svc = new Service(path.join(dir, "data")); services.push(svc); return { dir, svc }; }
async function book(file: string, merge = false) { const b = new ExcelJS.Workbook(), s = b.addWorksheet("Товары"); s.addRow(["SKU", "Название", "Количество"]); s.addRow(["A", "Чай", 2]); if (merge) s.mergeCells("B2:C2"); await b.xlsx.writeFile(file); }
describe("operation-specific file preflight", () => {
  it("accepts a merged workbook for chat reading, rejects strict import without modifying file or DB", async () => {
    const { dir, svc } = setup(), file = path.join(dir, "merged.xlsx"); await book(file, true);
    const before = hash(file), data = JSON.stringify(svc.snapshot({}));
    const read = await checkFile(svc, fileCheckActions.filePreflight.parse({ operation: "attachment" }), file) as FileCheck;
    expect(read.status).toBe("ready");
    const strict = await checkFile(svc, fileCheckActions.filePreflight.parse({ operation: "catalog", token: read.token })) as FileCheck;
    expect(strict.status).toBe("blocked"); expect(strict.checks.some(c => /объедин/i.test(c.text) && /копии/.test(c.next))).toBe(true);
    expect(hash(file)).toBe(before); expect(JSON.stringify(svc.snapshot({}))).toBe(data);
  });
  it("explains missing mapping, permits a manual assignment, preserves established header/row coordinates", async () => {
    const { dir, svc } = setup(), file = path.join(dir, "map.csv"); fs.writeFileSync(file, "Ключ;Название;Количество\nA;Чай;2\n");
    const first = await checkFile(svc, fileCheckActions.filePreflight.parse({ operation: "catalog" }), file) as FileCheck;
    expect(first.status).toBe("blocked"); expect(first.checks.at(-1)?.next).toContain("Назначьте");
    const next = await checkFile(svc, fileCheckActions.filePreflight.parse({ operation: "catalog", token: first.token, mapping: { sku: "Ключ", name: "Название" } })) as FileCheck;
    expect(next.status).toBe("ready"); expect(next.sheets[0].headerRow).toBe(1);
  });
  it("distinguishes empty, zero, negative, missing columns and invalid numeric values through the import engine", async () => {
    const { dir, svc } = setup(); const p = svc.ledger.saveProduct({ sku: "A", name: "Чай" });
    const store = svc.ledger.saveStore({ name: "Синтетический", address: "", contact: "", active: true, kind: "store" });
    expect(p).toBeDefined();
    for (const [value, phrase] of [["", "Укажите количество"], ["0", ""], ["-1", "отриц"], ["no", "числ"]]) {
      const file = path.join(dir, `n-${value || "empty"}.csv`); fs.writeFileSync(file, `SKU;Название;Количество\nA;Чай;${value}\n`);
      const r = await checkFile(svc, fileCheckActions.filePreflight.parse({ operation: "stock", store: store.id, mapping: { sku: "SKU", quantity: "Количество" } }), file) as FileCheck;
      if (!phrase) expect(r.status).toBe("ready");
      else { expect(r.status).toBe("blocked"); expect(r.checks.some(c => !c.ok && c.row === 2)).toBe(true); }
    }
  });
  it("reports an Excel error as text for attachment and a real established cell for strict reading", async () => {
    const { dir, svc } = setup(), file = path.join(dir, "error.xlsx"); const b = new ExcelJS.Workbook(), s = b.addWorksheet("Ошибки");
    s.addRow(["SKU", "Название"]); s.addRow(["A", { error: "#N/A" }]); await b.xlsx.writeFile(file);
    const r = await checkFile(svc, fileCheckActions.filePreflight.parse({ operation: "attachment" }), file) as FileCheck;
    expect(r.status).toBe("ready");
    const strict = await checkFile(svc, fileCheckActions.filePreflight.parse({ operation: "edit", token: r.token })) as FileCheck;
    expect(strict.status).toBe("blocked"); expect(strict.checks.some(c => /#N\/A/.test(c.text))).toBe(true);
  });
  it("labels transfer and preservation checks as conditional until an actual plan exists", async () => {
    const { dir, svc } = setup(), file = path.join(dir, "clean.xlsx"); await book(file);
    const r = await checkFile(svc, fileCheckActions.filePreflight.parse({ operation: "transfer" }), file) as FileCheck;
    expect(r.status).toBe("conditional"); expect(r.checks.some(c => c.text.includes("не проверялась"))).toBe(true);
    const keep = await checkFile(svc, fileCheckActions.filePreflight.parse({ operation: "preserve", token: r.token })) as FileCheck;
    expect(keep.status).toBe("conditional");
  });
  it("distinguishes a formula with an empty cached string from a formula without a cached result", async () => {
    const { dir, svc } = setup(), file = path.join(dir, "formula.xlsx"); await book(file);
    const zip = await JSZip.loadAsync(fs.readFileSync(file)), name = "xl/worksheets/sheet1.xml";
    const original = await zip.file(name)!.async("string");
    zip.file(name, original.replace(/<c r="C2"[^>]*>[\s\S]*?<\/c>/, '<c r="C2" t="str"><f>IF(1=1,"",0)</f><v></v></c>'));
    fs.writeFileSync(file, await zip.generateAsync({ type: "nodebuffer" }));
    const cached = await checkFile(svc, fileCheckActions.filePreflight.parse({ operation: "view" }), file) as FileCheck;
    expect(cached.status).toBe("ready"); expect(cached.checks.some(c => c.cell === "C2" && c.text.includes("пустым текстовым результатом"))).toBe(true);
    zip.file(name, original.replace(/<c r="C2"[^>]*>[\s\S]*?<\/c>/, '<c r="C2"><f>1+1</f></c>'));
    fs.writeFileSync(file, await zip.generateAsync({ type: "nodebuffer" }));
    const missing = await checkFile(svc, fileCheckActions.filePreflight.parse({ operation: "view" }), file) as FileCheck;
    expect(missing.status).toBe("blocked"); expect(missing.checks.some(c => c.cell === "C2" && c.text.includes("без сохранённого результата"))).toBe(true);
  });
  it("rejects unknown handles and reports unknown parser reasons without inventing coordinates", async () => {
    const { dir, svc } = setup(), file = path.join(dir, "broken.xlsx"); fs.writeFileSync(file, "not a zip");
    const r = await checkFile(svc, fileCheckActions.filePreflight.parse({ operation: "view" }), file) as FileCheck;
    expect(r.status).toBe("blocked"); expect(r.checks.at(-1)?.row).toBeUndefined(); expect(r.checks.at(-1)?.cell).toBeUndefined();
    await expect(checkFile(svc, fileCheckActions.filePreflight.parse({ operation: "view", token: "00000000-0000-4000-8000-000000000000" }))).rejects.toThrow("повторно");
  });
});
