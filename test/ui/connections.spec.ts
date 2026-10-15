import { test, expect, _electron } from "@playwright/test";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
test("connections: GUI config, Windows secret vault, REST download/upload and saved sync", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sf-connections-ui-"));
  const data = path.join(root, "data");
  fs.mkdirSync(data);
  const received: { authorization: string | undefined; body: string }[] = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    received.push({ authorization: req.headers.authorization, body });
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify(
        req.method === "POST" ? { ok: true } : [{ SKU: "007", Name: "Чай" }],
      ),
    );
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/`;
  const env:Record<string,string> = { ...Object.fromEntries(Object.entries(process.env).filter((e):e is [string,string]=>e[1]!==undefined)), STOREFLOW_TEST_DATA: data };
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
      .getByRole("button", { name: "Интеграции", exact: true })
      .click();
    const panel = page
      .locator("section")
      .filter({
        has: page.getByRole("heading", {
          name: "Облачные подключения и REST / CRM / POS",
          exact: true,
        }),
      });
    await panel
      .getByLabel("Название подключения", { exact: true })
      .fill("Local REST");
    await panel.getByLabel("Провайдер", { exact: true }).selectOption("rest");
    await panel.getByLabel("Адрес REST API", { exact: true }).fill(base);
    await panel.getByRole("button", { name: "Сохранить", exact: true }).click();
    await panel
      .getByLabel("Client secret / Bearer-токен (только запись)", {
        exact: true,
      })
      .fill("private-ui-token");
    await panel
      .getByRole("button", { name: "Сохранить секрет", exact: true })
      .click();
    await expect(
      panel.getByLabel("Client secret / Bearer-токен (только запись)", {
        exact: true,
      }),
    ).toHaveValue("");
    expect(
      fs.readFileSync(path.join(data, "connections.json"), "utf8"),
    ).not.toContain("private-ui-token");
    await panel
      .getByLabel("Spreadsheet ID / путь OneDrive / REST-ресурс", {
        exact: true,
      })
      .fill("data");
    await panel
      .getByRole("button", { name: "Посмотреть ресурс", exact: true })
      .click();
    await expect(
      panel.getByRole("cell", { name: "2 записей", exact: true }),
    ).toHaveCount(0);
    const output = path.join(root, "download.csv");
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    }, output);
    await panel
      .getByRole("button", { name: "Скачать в файл", exact: true })
      .click();
    await expect.poll(() => fs.existsSync(output)).toBe(true);
    expect(fs.readFileSync(output, "utf8")).toContain("007;Чай");
    expect(
      received.some((r) => r.authorization === "Bearer private-ui-token"),
    ).toBe(true);
    fs.writeFileSync(output, "SKU;Name\n008;Coffee\n");
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [file],
      });
    }, output);
    await panel
      .getByRole("button", { name: "Загрузить из файла", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "Подтверждение" })
      .getByRole("button", { name: "Подтверждение", exact: true })
      .click();
    await expect
      .poll(() => received.some((r) => r.body.includes("Coffee")))
      .toBe(true);
    await panel
      .getByRole("button", {
        name: "Выбрать файл и сохранить профиль",
        exact: true,
      })
      .click();
    await page
      .getByRole("dialog", { name: "Подтверждение" })
      .getByRole("button", { name: "Подтверждение", exact: true })
      .click();
    await expect(
      panel.getByRole("button", {
        name: "Синхронизировать сейчас",
        exact: true,
      }),
    ).toBeVisible();
    await panel
      .getByRole("button", { name: "Синхронизировать сейчас", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "Подтверждение" })
      .getByRole("button", { name: "Подтверждение", exact: true })
      .click();
    await expect.poll(() => fs.readFileSync(output, "utf8")).toContain("Чай");
    const info = await page.evaluate(() =>
      window.storeflow.call("connectionList", {}),
    );
    expect(JSON.stringify(info)).not.toContain("private-ui-token");
  } finally {
    await app.close();
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    fs.rmSync(root, { recursive: true, force: true });
  }
});
