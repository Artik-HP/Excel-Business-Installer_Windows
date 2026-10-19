// Хук для проверки: подключается через NODE_OPTIONS=--require только в рабочих процессах Playwright.
// После каждого _electron.launch оборачивает IPC-канал приложения и дописывает каждое действие и его исход в файл.
if (!process.versions.electron && process.env.SF_E2E_TRACE) {
  const core = require("playwright-core");
  const electron = core._electron;
  const original = electron.launch;
  electron.launch = async function (...args) {
    const app = await original.apply(this, args);
    try {
      const page = await app.firstWindow();
      await page.waitForFunction(() => Boolean(window.storeflow), null, { timeout: 20000 });
      await app.evaluate(({ ipcMain }, file) => {
        const fs = process.getBuiltinModule("node:fs");
        const handler = ipcMain._invokeHandlers && ipcMain._invokeHandlers.get("storeflow:call");
        if (!handler) return;
        ipcMain.removeHandler("storeflow:call");
        ipcMain.handle("storeflow:call", async (event, action, input) => {
          try {
            const result = await handler(event, action, input);
            fs.appendFileSync(file, JSON.stringify({ a: action, ok: 1 }) + "\n");
            return result;
          } catch (error) {
            fs.appendFileSync(file, JSON.stringify({ a: action, ok: 0, e: String((error && error.message) || error).slice(0, 120) }) + "\n");
            throw error;
          }
        });
      }, process.env.SF_E2E_TRACE);
    } catch (error) {
      require("node:fs").appendFileSync(process.env.SF_E2E_TRACE + ".hookerr", String(error).slice(0, 200) + "\n");
    }
    return app;
  };
}
