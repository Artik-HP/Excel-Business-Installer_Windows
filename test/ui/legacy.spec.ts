import { test, expect, _electron } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as XLSX from "xlsx";
test("Excel UI opens real XLS and XLSB through the native dialog", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sf-legacy-ui-"));
  const data = path.join(root, "data");
  fs.mkdirSync(data);
  const env: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        (e): e is [string, string] => e[1] !== undefined,
      ),
    ),
    STOREFLOW_TEST_DATA: data,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({
    executablePath: process.env.STOREFLOW_PACKAGED_EXE,
    args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."],
    env,
  });
  try {
    const page = await app.firstWindow();
    await page
      .locator("nav")
      .getByRole("button", { name: "Excel", exact: true })
      .click();
    for (const ext of ["xls", "xlsb"] as const) {
      const file = path.join(root, "legacy." + ext);
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(
        book,
        XLSX.utils.aoa_to_sheet([
          ["SKU", "Название"],
          ["0007", "Чай legacy"],
        ]),
        "Data",
      );
      fs.writeFileSync(
        file,
        XLSX.write(book, {
          type: "buffer",
          bookType: ext === "xls" ? "biff8" : "xlsb",
        }),
      );
      await app.evaluate(({ dialog }, file) => {
        dialog.showOpenDialog = async () => ({
          canceled: false,
          filePaths: [file],
        });
      }, file);
      await page
        .getByRole("button", { name: "Открыть таблицу", exact: true })
        .click();
      await expect(page.getByText("legacy." + ext).first()).toBeVisible();
      await expect(
        page.getByRole("cell", { name: "0007", exact: true }).first(),
      ).toBeVisible();
      await expect(
        page.getByRole("cell", { name: "Чай legacy", exact: true }).first(),
      ).toBeVisible();
    }
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
