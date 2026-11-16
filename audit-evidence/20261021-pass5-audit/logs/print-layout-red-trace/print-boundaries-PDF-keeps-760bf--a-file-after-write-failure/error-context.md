# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: print-boundaries.spec.ts >> PDF keeps long Cyrillic names and identifiers inside every page and preserves a file after write failure
- Location: test\ui\print-boundaries.spec.ts:7:1

# Error details

```
Error: expect(received).toEqual(expected) // deep equality

- Expected  - 1
+ Received  + 5

- Array []
+ Array [
+   "sfd-company",
+   "sfd-party",
+   "sfd-party",
+ ]
```

# Test source

```ts
  1  | import { test, expect, _electron } from "@playwright/test";
  2  | import fs from "node:fs";
  3  | import os from "node:os";
  4  | import path from "node:path";
  5  | import type { DocBuild } from "../../src/shared/documents";
  6  | 
  7  | test("PDF keeps long Cyrillic names and identifiers inside every page and preserves a file after write failure", async ({}, info) => {
  8  |   const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-pass5-print-"));
  9  |   const output = info.outputPath("long-document.pdf");
  10 |   const env = { ...process.env, STOREFLOW_TEST_DATA: dir };
  11 |   delete env.ELECTRON_RUN_AS_NODE;
  12 |   const app = await _electron.launch({ executablePath: process.env.STOREFLOW_PACKAGED_EXE, args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."], env });
  13 |   try {
  14 |     const page = await app.firstWindow();
  15 |     await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
  16 |     await page.evaluate(() => window.storeflow.call("companySave", { name: "Организация" + "Ж".repeat(140), address: "Адрес" + "У".repeat(200), footer: "Конец документа" }));
  17 |     const built = await page.evaluate(() => window.storeflow.call<DocBuild>("docCreate", {
  18 |       source: { kind: "invoice", data: {
  19 |         customer: "Покупатель" + "К".repeat(180), customerDetails: "Контакт" + "С".repeat(250),
  20 |         note: "Примечание " + "длинный текст ".repeat(50),
  21 |         lines: Array.from({ length: 45 }, (_, i) => ({ sku: `ID-${i}-` + "7".repeat(75), name: `Строка ${i} ` + "Товар с длинным названием ".repeat(6), qty: 1250, price: 12345 })),
  22 |       } }, lang: "ru",
  23 |     }));
  24 |     await app.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, output);
  25 |     await page.evaluate((id) => window.storeflow.call("docPdf", { source: { kind: "journal", id }, lang: "ru" }), built.journalId!);
  26 |     const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  27 |     const task = pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(output)), verbosity: 0 });
  28 |     const pdf = await task.promise;
  29 |     const overflow: { page: number; text: string; right: number; width: number }[] = [];
  30 |     const texts: string[] = [];
  31 |     for (let i = 1; i <= pdf.numPages; i++) {
  32 |       const sheet = await pdf.getPage(i);
  33 |       const width = sheet.view[2] - sheet.view[0];
  34 |       const content = await sheet.getTextContent();
  35 |       texts.push(content.items.map(item => "str" in item ? item.str : "").join(" "));
  36 |       for (const item of content.items) if ("str" in item && item.str.trim()) {
  37 |         const left = item.transform[4];
  38 |         const right = left + item.width;
  39 |         if (left < -1 || right > width + 1) overflow.push({ page: i, text: item.str.slice(0, 35), right, width });
  40 |       }
  41 |     }
  42 |     await task.destroy();
  43 |     await info.attach("PDF geometry", { body: JSON.stringify({ pages: texts.length, overflow }, null, 2), contentType: "application/json" });
  44 |     expect(texts.join(" ")).toContain("Строка 44");
  45 |     expect(overflow).toEqual([]);
  46 |     // The destination exists but cannot be replaced by a file. Preserve it and clean the operation's temp file.
  47 |     const blocked = path.join(dir, "blocked.pdf");
  48 |     fs.mkdirSync(blocked);
  49 |     fs.writeFileSync(path.join(blocked, "keep.txt"), "original");
  50 |     await app.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, blocked);
  51 |     await expect(page.evaluate((id) => window.storeflow.call("docPdf", { source: { kind: "journal", id }, lang: "ru" }), built.journalId!)).rejects.toThrow();
  52 |     expect(fs.readFileSync(path.join(blocked, "keep.txt"), "utf8")).toBe("original");
  53 |     expect(fs.readdirSync(dir).filter(name => /^blocked\.pdf\..*\.tmp$/.test(name))).toEqual([]);
  54 |     await page.locator("nav").getByRole("button", { name: "Документы", exact: true }).click();
  55 |     await page.getByRole("tab", { name: "Журнал", exact: true }).click();
  56 |     await page.getByRole("button", { name: "Открыть", exact: true }).click();
  57 |     await expect(page.locator(".doc-paper")).toBeVisible();
  58 |     const overlap = await page.locator(".doc-paper").evaluate((paper) => {
  59 |       const result: string[] = [];
  60 |       for (const element of paper.querySelectorAll(".sfd-company,.sfd-party")) {
  61 |         const box = element.getBoundingClientRect();
  62 |         const range = document.createRange();
  63 |         range.selectNodeContents(element);
  64 |         if ([...range.getClientRects()].some(rect => rect.right > box.right + 1 || rect.left < box.left - 1)) result.push(element.className);
  65 |       }
  66 |       return result;
  67 |     });
  68 |     await page.locator(".doc-paper").screenshot({ path: info.outputPath("preview.png") });
> 69 |     expect(overlap).toEqual([]);
     |                     ^ Error: expect(received).toEqual(expected) // deep equality
  70 |   } finally {
  71 |     await app.close();
  72 |     fs.rmSync(dir, { recursive: true, force: true });
  73 |   }
  74 | });
  75 | 
```