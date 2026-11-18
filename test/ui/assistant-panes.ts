import { expect, type ElectronApplication, type Page } from "@playwright/test";

export async function selectAssistantPane(page: Page, pane: "chat" | "result") {
  const choice = page.locator(".as-view-switch").getByRole("button", { name: pane === "chat" ? /^Диалог$/ : /^Результат/ });
  if (await choice.isVisible() && await choice.getAttribute("aria-pressed") !== "true") await choice.click();
}

export async function useNarrowAssistantWindow(app: ElectronApplication) {
  if (process.env.STOREFLOW_NARROW_ASSISTANT === "1") {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1000, 700));
    const page = await app.firstWindow();
    await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThanOrEqual(1100);
  }
}
