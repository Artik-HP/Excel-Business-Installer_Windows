const { app, BrowserWindow, ipcMain, safeStorage, clipboard, dialog, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { randomUUID } = require("node:crypto");
app.setName("Excel Business License Manager");
const metadata = require(path.join(app.getAppPath(), "package.json"));
const qa = !app.isPackaged || metadata.managerVerification === true;
const profile = qa && process.env.STOREFLOW_MANAGER_TEST_DATA ? path.resolve(process.env.STOREFLOW_MANAGER_TEST_DATA) : path.join(process.env.LOCALAPPDATA || app.getPath("appData"), "ExcelBusinessLicenseManager");
app.setPath("userData", profile);
if (!app.requestSingleInstanceLock()) app.quit();
else {
  let win, desk, guideWindow, working = false;
  const write = (file, data) => {
    const temp = file + "." + randomUUID() + ".tmp";
    try { const fd = fs.openSync(temp, "wx", 0o600); try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); } fs.renameSync(temp, file); }
    finally { fs.rmSync(temp, { force: true }); }
  };
  const confirm = async (message, detail) => (await dialog.showMessageBox(win, { type: "warning", message, detail, buttons: ["Отмена", "Подтвердить"], defaultId: 0, cancelId: 0, noLink: true })).response === 1;
  const state = () => {
    const result = desk.state();
    const file = path.join(__dirname, "client-public.json");
    if (fs.existsSync(file)) { const expected = JSON.parse(fs.readFileSync(file, "utf8")).publicKey; result.matchesClientBuild = !expected || !result.publicKey || expected === result.publicKey; }
    return result;
  };
  app.whenReady().then(async () => {
    const { LicenseDesk } = await import(pathToFileURL(path.join(__dirname, "store.mjs")).href);
    desk = new LicenseDesk(profile, { available: () => safeStorage.isEncryptionAvailable(), encrypt: value => safeStorage.encryptString(value), decrypt: value => safeStorage.decryptString(value) });
    if (process.argv.includes("--provision-owner")) {
      if (!desk.state().initialized) desk.initialize();
      const publicFile = process.argv[process.argv.indexOf("--public-output") + 1];
      if (!process.argv.includes("--public-output") || !path.isAbsolute(publicFile)) throw Error("Укажите абсолютный путь --public-output для открытого ключа");
      write(publicFile, JSON.stringify({ publicKey: desk.publicKey() }, null, 2) + "\n");
      let keyFile;
      if (process.argv.includes("--first-license")) {
        keyFile = path.join(profile, "owner-license.txt");
        if (!fs.existsSync(keyFile)) { const issued = desk.issue({ owner: "Владелец StoreFlow", plan: "lifetime", seats: 1, comment: "Первая лицензия владельца" })[0]; write(keyFile, issued.code + "\n"); }
      }
      console.log(JSON.stringify({ initialized: true, profile, publicFile, fingerprint: state().fingerprint, keyFile, privateKeyPrinted: false })); app.quit(); return;
    }
    win = new BrowserWindow({ width: 1240, height: 850, minWidth: 850, minHeight: 650, title: "Excel Business License Manager", backgroundColor: "#0b1220", webPreferences: { preload: path.join(__dirname, "preload.cjs"), nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true } });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", event => event.preventDefault());
    const page = pathToFileURL(path.join(__dirname, "ui/index.html")).href;
    ipcMain.handle("license-manager:request", async (event, action, input = {}) => {
      if (event.sender.id !== win.webContents.id || event.senderFrame?.url !== page) throw Error("Источник запроса не разрешён");
      if (!input || typeof input !== "object" || Array.isArray(input) || JSON.stringify(input).length > 20000) throw Error("Некорректный запрос");
      if (working) throw Error("Дождитесь завершения текущей операции");
      working = true;
      try {
        if (action === "state") return state();
        if (action === "initialize") { if (!await confirm("Создать новый центр выпуска?", "Будет создан новый закрытый ключ, зашифрованный Windows. Для восстановления прежних лицензий используйте резервную копию прежнего центра.")) return { cancelled: true }; desk.initialize(); return state(); }
        if (action === "unlock") { desk.unlock(input.password); return state(); }
        if (action === "lock") return desk.lock();
        if (action === "issue") return desk.issue(input);
        if (action === "list") { const rows = desk.list(input); const offset = Number.isSafeInteger(input.offset) && input.offset >= 0 ? input.offset : 0; return { items: rows.slice(offset, offset + 100), total: rows.length }; }
        if (action === "clients") { const values = new Map(); for (const row of desk.list()) { const client = values.get(row.owner) || { name: row.owner, issued: 0, active: 0 }; client.issued++; if (row.status === "active") client.active++; values.set(row.owner, client); } return [...values.values()].slice(0, 1000); }
        if (action === "history") return desk.history();
        if (action === "copy") { const row = desk.get(input.id); clipboard.writeText(row.code); desk.event("license.copy", row.id); return { ok: true }; }
        if (action === "edit" || action === "replace") {
          desk.require();
          if (!await confirm(action === "replace" ? "Выпустить замену лицензии?" : "Изменить лицензию?", "Продлённый или заменённый код нужно передать клиенту заново. Офлайн-программа не получает удалённый отзыв; старый подписанный код может действовать до своего срока.")) return { cancelled: true };
          return action === "replace" ? desk.replace(input.id) : desk.edit(input.id, input);
        }
        if (action === "password") { desk.password(input.password); return state(); }
        if (action === "publicExport" || action === "csvExport" || action === "backup") {
          desk.require();
          const defaults = { publicExport: "storeflow-public-key.json", csvExport: "licenses.csv", backup: "licenses.sflmbackup" };
          const selected = await dialog.showSaveDialog(win, { title: "Сохранить файл", defaultPath: path.join(app.getPath("documents"), defaults[action]) });
          if (selected.canceled || !selected.filePath) return { cancelled: true };
          const extension = path.extname(defaults[action]);
          if (!path.extname(selected.filePath)) selected.filePath += extension;
          if (path.extname(selected.filePath).toLowerCase() !== extension) throw Error("Сохраните файл с расширением " + extension);
          const data = action === "publicExport" ? JSON.stringify({ publicKey: desk.publicKey() }, null, 2) : action === "csvExport" ? desk.exportCsv(input) : desk.backup(input.password);
          write(selected.filePath, data); desk.event(action === "backup" ? "backup.saved" : "file.export"); return { file: selected.filePath };
        }
        if (action === "restore") {
          if (desk.state().initialized) desk.require();
          const selected = await dialog.showOpenDialog(win, { title: "Восстановить защищённую копию", properties: ["openFile"], filters: [{ name: "Копия License Manager", extensions: ["sflmbackup"] }] });
          if (selected.canceled || !selected.filePaths[0]) return { cancelled: true };
          const file = selected.filePaths[0], stat = fs.lstatSync(file);
          if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 64 * 1024 * 1024) throw Error("Выберите обычный файл копии до 64 МиБ");
          const bytes = fs.readFileSync(file), checked = desk.decodeBackup(bytes, input.password);
          if (!await confirm("Восстановить центр выпуска из копии?", "Издатель: " + checked.fingerprint + ". База будет заменена атомарно. Для действующего центра сначала сохраняется защищённая точка возврата с введённым паролем.")) return { cancelled: true };
          if (desk.state().initialized) { const directory = path.join(profile, "backups"); fs.mkdirSync(directory, { recursive: true }); write(path.join(directory, "before-restore-" + randomUUID() + ".sflmbackup"), desk.backup(input.password)); }
          desk.restore(bytes, input.password); return state();
        }
        if (action === "openDirectory") { desk.require(); await shell.openPath(profile); return { ok: true }; }
        if (action === "guide") {
          if (guideWindow && !guideWindow.isDestroyed()) { guideWindow.focus(); return { ok: true }; }
          const docs = !app.isPackaged ? path.resolve(__dirname, "../docs") : path.join(app.getAppPath(), "docs");
          const content = fs.readFileSync(path.join(docs, "LICENSE_MANAGER_GUIDE.md"), "utf8").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
          guideWindow = new BrowserWindow({ width: 960, height: 800, title: "Инструкция License Manager", webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true } });
          guideWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" })); guideWindow.webContents.on("will-navigate", e => e.preventDefault());
          guideWindow.on("closed", () => { guideWindow = null; });
          await guideWindow.loadURL("data:text/html;charset=utf-8," + encodeURIComponent('<!doctype html><html lang="ru"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; style-src &#39;unsafe-inline&#39;; base-uri &#39;none&#39;"><title>Инструкция License Manager</title><style>body{margin:35px;color:#172337;background:#fff;font:16px/1.65 Segoe UI,sans-serif}pre{white-space:pre-wrap;font:inherit;max-width:1000px}</style><main><pre>' + content + '</pre></main></html>'));
          return { ok: true };
        }
        throw Error("Операция не разрешена");
      } finally { working = false; }
    });
    win.on("closed", () => { guideWindow?.close(); });
    await win.loadURL(page);
  }).catch(error => { dialog.showErrorBox("License Manager не запущен", error instanceof Error ? error.message : "Ошибка запуска"); app.quit(); });
  app.on("second-instance", () => { win?.show(); win?.focus(); });
  app.on("window-all-closed", () => app.quit());
  app.on("will-quit", () => { desk?.close(); });
}
