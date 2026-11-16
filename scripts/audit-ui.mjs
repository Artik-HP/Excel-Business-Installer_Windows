import { _electron, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
const executable = process.argv[2];
const output = path.resolve(
  process.argv[3] || "audit-evidence/20261015-technical/ui-map",
);
fs.mkdirSync(output, { recursive: true });
const data = fs.mkdtempSync(path.join(os.tmpdir(), "sf-audit-ui-"));
const env = { ...process.env, STOREFLOW_TEST_DATA: data };
delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({
  executablePath: executable,
  args: ["--verify"],
  env,
});
const errors = [],
  pages = [];
try {
  const page = await app.firstWindow();
  page.on("pageerror", (e) => errors.push(e.message));
  await expect(
    page.getByRole("heading", { name: "Главная", exact: true }),
  ).toBeVisible();
  await page.evaluate(() => window.storeflow.call("demo", { enabled: true }));
  // UI's normal snapshot refresh is triggered by navigation; the demo is synthetic and isolated.
  const labels = (
    await page.locator("nav").getByRole("button").allTextContents()
  ).map((s) => s.trim());
  for (let i = 0; i < labels.length; i++) {
    await page.locator("nav").getByRole("button").nth(i).click();
    await expect(page.locator(".busy")).not.toBeVisible();
    const controls = await page
      .locator("main")
      .evaluate((root) =>
        Array.from(
          root.querySelectorAll("button,input,select,textarea,a,summary"),
        ).map((el) => ({
          tag: el.tagName.toLowerCase(),
          text: el.textContent?.trim().slice(0, 180),
          label: el.getAttribute("aria-label"),
          type: el.getAttribute("type"),
          disabled: el.hasAttribute("disabled"),
          options:
            el.tagName === "SELECT"
              ? Array.from(el.children).map((o) => o.textContent)
              : undefined,
        })),
      );
    const headings = await page
      .locator("main h1,main h2")
      .allTextContents();
    pages.push({ section: labels[i], headings, controls });
    await page.screenshot({ path: path.join(output, `section-${i + 1}.png`) });
  }
  expect(errors).toEqual([]);
  expect(pages.every((p) => p.controls.length > 0)).toBe(true);
  const result = {
    ok: true,
    sections: pages.length,
    controlsObserved: pages.reduce((n, p) => n + p.controls.length, 0),
    pageErrors: errors,
    pages,
    boundary:
      "Read-only navigation/control inventory on synthetic demo; this is not a claim every control/state was clicked",
  };
  fs.writeFileSync(
    path.join(output, "runtime-ui.json"),
    JSON.stringify(result, null, 2),
  );
  console.log(
    JSON.stringify({
      ok: result.ok,
      sections: result.sections,
      controlsObserved: result.controlsObserved,
      pageErrors: errors,
    }),
  );
} finally {
  await app.close();
  fs.rmSync(data, { recursive: true, force: true });
}
