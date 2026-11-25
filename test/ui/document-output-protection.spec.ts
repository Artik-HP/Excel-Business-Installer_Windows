import { test, expect, _electron } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DocBuild } from "../../src/shared/documents";

test("PDF export preserves the demo database and rejects a non-PDF destination", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-output-"));
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined));
  delete env.ELECTRON_RUN_AS_NODE;
  env.STOREFLOW_TEST_DATA = dir;
  const executablePath = process.env.STOREFLOW_PACKAGED_EXE;
  const app = await _electron.launch({ executablePath, args: executablePath ? ["--verify"] : ["."], env });
  try {
    const page = await app.firstWindow();
    await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
    const id = await page.evaluate(async () => {
      await window.storeflow.call("demo", { enabled: true });
      await window.storeflow.call("demo", { enabled: false });
      const built = await window.storeflow.call<DocBuild>("docCreate", {
        source: { kind: "invoice", data: { customer: "Пример", lines: [{ sku: "001", name: "Чай", qty: 1000, price: 1234 }] } }, lang: "ru",
      });
      return built.journalId!;
    });
    const demo = path.join(dir, "demo.sqlite"), before = fs.readFileSync(demo);
    const print = async (file: string) => {
      await app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath });
      }, file);
      return page.evaluate(async id => {
        try { return await window.storeflow.call("docPdf", { source: { kind: "journal", id }, lang: "ru" }); }
        catch (error) { return { error: String(error) }; }
      }, id);
    };
    const result = await print(demo);
    expect(fs.readFileSync(demo).equals(before)).toBe(true);
    expect(result).toHaveProperty("error");
    const wrong = path.join(dir, "keep.json");
    fs.writeFileSync(wrong, '{"preserved":true}');
    expect(await print(wrong)).toHaveProperty("error");
    expect(fs.readFileSync(wrong, "utf8")).toBe('{"preserved":true}');
    const output = path.join(dir, "invoice.pdf");
    expect(await print(output)).toBe(output);
    expect(fs.readFileSync(output).subarray(0, 5).toString()).toBe("%PDF-");
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
