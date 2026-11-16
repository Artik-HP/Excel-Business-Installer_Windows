import { test, expect, _electron } from "@playwright/test";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { decodeCsv, hasUtf8Bom, parseCsv, teaBytes, type CsvEncoding } from "../helpers/csv-oracle";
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
    // Wait for the complete UI operation, including transfer history and reload, before reading its output.
    await expect(panel.getByRole("button", { name: "Синхронизировать сейчас", exact: true })).toBeEnabled();
    await expect(panel.getByRole("alert")).toHaveCount(0);
    expect(fs.readFileSync(output, "utf8")).toContain("Чай");
    const info = await page.evaluate(() =>
      window.storeflow.call("connectionList", {}),
    );
    expect(JSON.stringify(info)).not.toContain("private-ui-token");
  } catch (error) {
    // Preserve the actual UI/transfer state before the synthetic data directory is removed.
    try {
      const page = await app.firstWindow();
      const profiles = path.join(data, "sync-profiles.json");
      fs.writeFileSync(test.info().outputPath("connection-failure.json"), JSON.stringify({
        alerts: await page.getByRole("alert").allTextContents(),
        status: await page.getByRole("status").allTextContents(),
        profiles: fs.existsSync(profiles) ? JSON.parse(fs.readFileSync(profiles, "utf8")) : null,
        requests: received.map((r) => ({ authenticated: Boolean(r.authorization), body: r.body })),
      }, null, 2));
    } catch { /* Diagnostics must not replace the original assertion. */ }
    throw error;
  } finally {
    await app.close();
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// D-9 (проход 2, 19.10.2026): загрузка из облака в .csv/.tsv — разовая и по профилю синхронизации — пишется по
// настройкам программы (разделитель, кодировка, BOM) через всю настоящую цепочку: окно → IPC → main → рабочий поток
// (служебное действие textWriteOptions) → писатель файла. Служебное действие окну недоступно.
test("connections: CSV download and saved sync follow the CSV settings of the program; the window cannot call the internal settings action", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sf-connections-csv-ui-"));
  const data = path.join(root, "data");
  fs.mkdirSync(data);
  const server = http.createServer((_req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify([{ SKU: "007", Name: "Чай", Note: 'a;b|c,d "q"\nline 2' }]));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/`;
  const env: Record<string, string> = { ...Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined)), STOREFLOW_TEST_DATA: data };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({
    executablePath: process.env.STOREFLOW_PACKAGED_EXE,
    args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."],
    env,
  });
  const expectedRows = [["SKU", "Name", "Note"], ["007", "Чай", 'a;b|c,d "q"\nline 2']];
  const check = (file: string, delimiter: string, encoding: CsvEncoding) => {
    const bytes = fs.readFileSync(file);
    expect(hasUtf8Bom(bytes), `BOM у ${path.basename(file)}`).toBe(encoding === "utf-8-bom");
    expect(bytes.includes(teaBytes(encoding)), `кириллица в кодировке ${encoding}`).toBe(true);
    expect(parseCsv(decodeCsv(bytes, encoding), delimiter)).toEqual(expectedRows);
  };
  try {
    const page = await app.firstWindow();
    await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
    // служебное действие недоступно окну (защита выключена: проверка не зависит от ролей)
    const denied = await page.evaluate(async () => {
      try {
        await window.storeflow.call("textWriteOptions", { extension: ".csv" });
        return "allowed";
      } catch (e) {
        return (e as Error).message;
      }
    });
    expect(denied).toContain("Недопустимая операция");
    const saved = (await page.evaluate(
      (url) => window.storeflow.call("connectionSave", { name: "Local REST", provider: "rest", clientId: "", tenant: "common", baseUrl: url }),
      base,
    )) as { id: string };
    const configure = (delimiter: string, encoding: string) =>
      page.evaluate(
        ([d, e]) => window.storeflow.call("settings", { language: "ru", theme: "light", currency: "UAH", autoBackup: "off", csvDelimiter: d, csvEncoding: e }),
        [delimiter, encoding],
      );
    const pick = (file: string) =>
      app.evaluate(({ dialog }, f) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: f });
      }, file);
    const download = (id: string) => page.evaluate((i) => window.storeflow.call("connectionDownload", { id: i, resource: "data", range: "" }), id);

    // 1. «|» и windows-1251: разовая загрузка в .csv и в .tsv
    await configure("|", "windows-1251");
    const once = path.join(root, "once.csv");
    await pick(once);
    await download(saved.id);
    check(once, "|", "windows-1251");
    const tsv = path.join(root, "once.tsv");
    await pick(tsv);
    await download(saved.id);
    check(tsv, "\t", "windows-1251");

    // 2. профиль синхронизации: файл выбирается в диалоге при сохранении профиля, запуск — с подтверждением
    const synced = path.join(root, "synced.csv");
    await pick(synced);
    await page.evaluate((id) => window.storeflow.call("connectionSyncSave", { id, resource: "data", range: "", direction: "download", confirm: true }), saved.id);
    const profiles = (await page.evaluate(() => window.storeflow.call("connectionSyncList", {}))) as { id: string }[];
    expect(profiles).toHaveLength(1);
    await page.evaluate((profile) => window.storeflow.call("connectionSyncRun", { profile, confirm: true }), profiles[0].id);
    check(synced, "|", "windows-1251");

    // 3. настройки изменены: следующая загрузка и следующий запуск профиля пишут по новым
    await configure(",", "utf-8");
    await pick(once);
    await download(saved.id);
    check(once, ",", "utf-8");
    await page.evaluate((profile) => window.storeflow.call("connectionSyncRun", { profile, confirm: true }), profiles[0].id);
    check(synced, ",", "utf-8");
    // прежние версии сохранены копиями перед заменой
    expect(fs.readdirSync(root).filter((f) => f.includes("before-sync")).length).toBeGreaterThanOrEqual(2);
  } finally {
    await app.close();
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    fs.rmSync(root, { recursive: true, force: true });
  }
});
