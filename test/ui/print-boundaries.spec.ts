import { test, expect, _electron } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DocBuild } from "../../src/shared/documents";

test("PDF export drops a save request after the initiating session ends", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-pdf-session-"));
  const output = path.join(dir, "private.pdf");
  const env: Record<string, string> = { ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)), STOREFLOW_TEST_DATA: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({ executablePath: process.env.STOREFLOW_PACKAGED_EXE, args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."], env });
  try {
    const page = await app.firstWindow();
    await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
    const journalId = await page.evaluate(async () => {
      await window.storeflow.call("userCreate", { name: "Owner", pin: "123456", role: "owner" });
      const doc = await window.storeflow.call<DocBuild>("docCreate", { source: { kind: "invoice", data: { customer: "Покупатель", lines: [{ sku: "A", name: "Чай", qty: 1000, price: 100 }] } }, lang: "ru" });
      return doc.journalId!;
    });
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = () => new Promise(resolve => {
        Reflect.set(globalThis, "finishStoreFlowPdfSave", () => resolve({ canceled: false, filePath }));
      });
    }, output);
    const printing = page.evaluate(async id => {
      try {
        await window.storeflow.call("docPdf", { source: { kind: "journal", id }, lang: "ru" });
        return "completed";
      } catch (error) {
        return String(error);
      }
    }, journalId);
    await expect.poll(() => app.evaluate(() => Reflect.has(globalThis, "finishStoreFlowPdfSave"))).toBe(true);
    await page.evaluate(() => window.storeflow.call("logout", {}));
    await app.evaluate(() => Reflect.get(globalThis, "finishStoreFlowPdfSave")());
    expect(await printing).toContain("Требуется вход в программу");
    expect(fs.existsSync(output)).toBe(false);
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("PDF keeps long Cyrillic names and identifiers inside every page and preserves a file after write failure", async ({}, info) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-pass5-print-"));
  const output = info.outputPath("long-document.pdf");
  const env: Record<string, string> = { ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)), STOREFLOW_TEST_DATA: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({ executablePath: process.env.STOREFLOW_PACKAGED_EXE, args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."], env });
  try {
    const page = await app.firstWindow();
    await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
    await page.evaluate(() => window.storeflow.call("companySave", { name: "Организация" + "Ж".repeat(140), address: "Адрес" + "У".repeat(200), footer: "Конец документа" }));
    const built = await page.evaluate(() => window.storeflow.call<DocBuild>("docCreate", {
      source: { kind: "invoice", data: {
        customer: "Покупатель" + "К".repeat(180), customerDetails: "Контакт" + "С".repeat(250),
        note: "Примечание " + "длинный текст ".repeat(50),
        lines: Array.from({ length: 45 }, (_, i) => ({ sku: `ID-${i}-` + "7".repeat(75), name: `Строка ${i} ` + "Товар с длинным названием ".repeat(6), qty: 1250, price: 12345 })),
      } }, lang: "ru",
    }));
    await app.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, output);
    await page.evaluate((id) => window.storeflow.call("docPdf", { source: { kind: "journal", id }, lang: "ru" }), built.journalId!);
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const task = pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(output)), verbosity: 0 });
    const pdf = await task.promise;
    const overflow: { page: number; text: string; right: number; width: number }[] = [];
    const texts: string[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const sheet = await pdf.getPage(i);
      const width = sheet.view[2] - sheet.view[0];
      const content = await sheet.getTextContent();
      texts.push(content.items.map(item => "str" in item ? item.str : "").join(" "));
      for (const item of content.items) if ("str" in item && item.str.trim()) {
        const left = item.transform[4];
        const right = left + item.width;
        if (left < -1 || right > width + 1) overflow.push({ page: i, text: item.str.slice(0, 35), right, width });
      }
    }
    await task.destroy();
    await info.attach("PDF geometry", { body: JSON.stringify({ pages: texts.length, overflow }, null, 2), contentType: "application/json" });
    expect(texts.join(" ")).toContain("Строка 44");
    expect(overflow).toEqual([]);
    // The destination exists but cannot be replaced by a file. Preserve it and clean the operation's temp file.
    const blocked = path.join(dir, "blocked.pdf");
    fs.mkdirSync(blocked);
    fs.writeFileSync(path.join(blocked, "keep.txt"), "original");
    await app.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, blocked);
    await expect(page.evaluate((id) => window.storeflow.call("docPdf", { source: { kind: "journal", id }, lang: "ru" }), built.journalId!)).rejects.toThrow();
    expect(fs.readFileSync(path.join(blocked, "keep.txt"), "utf8")).toBe("original");
    expect(fs.readdirSync(dir).filter(name => /^blocked\.pdf\..*\.tmp$/.test(name))).toEqual([]);
    await page.locator("nav").getByRole("button", { name: "Документы", exact: true }).click();
    await page.getByRole("tab", { name: "Журнал", exact: true }).click();
    await page.getByRole("button", { name: "Открыть", exact: true }).click();
    await expect(page.locator(".doc-paper")).toBeVisible();
    const overlap = await page.locator(".doc-paper").evaluate((paper) => {
      const result: string[] = [];
      for (const element of Array.from(paper.querySelectorAll(".sfd-company,.sfd-party"))) {
        const box = element.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(element);
        if (Array.from(range.getClientRects()).some(rect => rect.right > box.right + 1 || rect.left < box.left - 1)) result.push(element.className);
      }
      return result;
    });
    await page.locator(".doc-paper").screenshot({ path: info.outputPath("preview.png") });
    expect(overlap).toEqual([]);
    // A long identifier must wrap instead of reducing the product description to a one-word column.
    const widths = await page.locator(".doc-paper tbody tr").first().evaluate((row) => ({ sku: row.children[1].getBoundingClientRect().width, name: row.children[2].getBoundingClientRect().width }));
    expect(widths.name).toBeGreaterThanOrEqual(widths.sku / 2);
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
