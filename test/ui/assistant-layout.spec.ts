import { test as base, expect } from "@playwright/test";
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import type {
  ChatAttachment,
  EditPreview,
  FileEditProposal,
} from "../../src/shared/assistant-chat";

// Isolated renderer contract tests: bundle the actual component in memory, never rebuild
// dist or launch Electron against a profile while another agent is building the application.
const test = base.extend({
  browser: [
    async ({ playwright }, use) => {
      const bundled = playwright.chromium.executablePath();
      const executablePath = [
        bundled,
        process.env.PROGRAMFILES &&
          path.join(
            process.env.PROGRAMFILES,
            "Google/Chrome/Application/chrome.exe",
          ),
        process.env["PROGRAMFILES(X86)"] &&
          path.join(
            process.env["PROGRAMFILES(X86)"],
            "Microsoft/Edge/Application/msedge.exe",
          ),
      ].find((candidate) => candidate && fs.existsSync(candidate));
      const browser = await playwright.chromium.launch({ executablePath });
      await use(browser);
      await browser.close();
    },
    { scope: "worker" },
  ],
});

let script: string;
test.beforeAll(async () => {
  const result = await build({
    // Match Vite's ?raw document imports reached through the actual guidance component.
    loader: { ".md": "text" },
    stdin: {
      resolveDir: process.cwd(),
      loader: "tsx",
      contents: `
        import React, { useState } from "react";
        import { createRoot } from "react-dom/client";
        import { AssistantPage } from "./src/renderer/Assistant";
        import { Context } from "./src/renderer/ui";
        import { assistant } from "./src/renderer/locales/assistant";
        window.storeflow = { call: (action, input) => window.rendererCall(action, input) };
        function Harness() {
          const [pending, setPending] = useState(0);
          const act = async (action, input) => {
            setPending(n => n + 1);
            try { return await window.storeflow.call(action, input); }
            finally { setPending(n => n - 1); }
          };
          return <Context.Provider value={{
            data: { demo: false }, session: { user: { id: "layout-test" } },
            t: key => assistant.ru[key] ?? key, busy: pending > 0, act,
            money: String, quantity: String, confirm: async () => true, navigate: () => {}
          }}><AssistantPage /></Context.Provider>;
        }
        createRoot(document.getElementById("root")).render(<Harness />);
      `,
    },
    write: false,
    bundle: true,
    format: "iife",
    platform: "browser",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
  });
  script = result.outputFiles[0].text;
});

const originalId = "11111111-1111-4111-8111-111111111111";
const revisionId = "22222222-2222-4222-8222-222222222222";
const preview = (preservation: "preserve" | "values"): EditPreview => ({
  kind: "table",
  headers: ["Товар", "Цена"],
  rows: [["Чай", "125"]],
  before: 1,
  after: 1,
  steps: [],
  preservation,
  warnings:
    preservation === "preserve" ? ["Проверьте формулы после изменения."] : [],
});
const proposal = (): FileEditProposal => ({
  id: originalId,
  name: "prices.xlsx",
  edit: { file: "prices.xlsx", append: "next" },
  preview: preview("preserve"),
});

type RecordedCall = { action: string; input: Record<string, unknown> };
let calls: RecordedCall[];
let proposed: FileEditProposal;
let rejectReview: boolean;
let wrongMode: boolean;
let releaseReview: (() => void) | undefined;
let delayReview: boolean;
let rejectContinue: boolean;

test.beforeEach(async ({ page }) => {
  calls = [];
  proposed = proposal();
  rejectReview = false;
  wrongMode = false;
  delayReview = false;
  releaseReview = undefined;
  rejectContinue = false;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.exposeFunction(
    "rendererCall",
    async (action: string, input: Record<string, unknown>) => {
      calls.push({ action, input });
      switch (action) {
        case "assistantStatus":
          return { ready: true, model: "fixture" };
        case "assistantHistory":
          return {
            language: "ru",
            messages: Array.from({ length: 40 }, (_, i) => ({
              role: i % 2 ? "assistant" : "user",
              content:
                `Сообщение ${i}\n` + "Длинная история диалога.\n".repeat(25),
            })),
          };
        case "assistantChat":
          return {
            language: "ru",
            messages: [{ role: "assistant", content: "Результат готов" }],
            plan: null,
            edit: proposed,
          };
        case "assistantEditReview": {
          if (delayReview)
            await new Promise<void>((resolve) => {
              releaseReview = resolve;
            });
          if (rejectReview)
            throw new Error("Этот режим не поддерживает выбранную операцию");
          const edit = input.edit as { workbookMode: "preserve" | "values" };
          return preview(wrongMode ? "preserve" : edit.workbookMode);
        }
        case "assistantEditContinue": {
          if (rejectContinue) throw new Error("Не удалось создать версию");
          const result: ChatAttachment = {
            id: revisionId,
            name: "prices.xlsx",
            kind: "table",
            text: "Товар;Цена\nЧай;125",
            truncated: false,
            revision: 1,
            preservation: "values",
          };
          return result;
        }
        case "assistantEditSave":
          return null;
        default:
          throw new Error(`Unexpected renderer action: ${action}`);
      }
    },
  );
  await page.setContent(
    '<header>StoreFlow</header><main><div class="page-heading"><h1>AI-помощник</h1></div><div id="root" style="display:contents"></div></main>',
  );
  await page.addStyleTag({
    content: fs.readFileSync("src/renderer/styles.css", "utf8"),
  });
  await page.addScriptTag({ content: script });
  await expect(page.getByLabel("Режим помощника", { exact: true })).toHaveValue(
    "auto",
  );
});
test.afterEach(() => releaseReview?.());

const openPreview = async (page: import("@playwright/test").Page) => {
  await page
    .getByRole("textbox", { name: "Сообщение помощнику" })
    .fill("Измени цены");
  await page.getByRole("button", { name: "Отправить", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Изменение файла: prices.xlsx" }),
  ).toBeVisible();
};

test("long history scrolls inside the chat; desktop preview stays beside the reachable composer", async ({
  page,
}) => {
  const log = page.getByRole("log");
  await expect(log.locator("article")).toHaveCount(40);
  const input = page.getByRole("textbox", { name: "Сообщение помощнику" });
  const box = await input.boundingBox();
  expect(box!.y + box!.height).toBeLessThan(900);
  expect(await log.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(
    true,
  );
  await log.evaluate((el) => {
    el.scrollTop = 0;
  });
  await input.fill("Черновик не уходит за историю");
  await expect(input).toBeInViewport();
  await openPreview(page);
  const chat = await page.locator(".as-chat-panel").boundingBox();
  const result = await page.locator(".as-results").boundingBox();
  expect(result!.x).toBeGreaterThanOrEqual(chat!.x + chat!.width);
  await expect(input).toBeInViewport();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: test.info().outputPath("desktop-workspace.png"),
  });
});

test("narrow view switching, assistant modes and XLSX re-review retain the draft", async ({
  page,
}) => {
  await openPreview(page);
  const input = page.getByRole("textbox", { name: "Сообщение помощнику" });
  await input.fill("Следующее изменение — мой черновик");
  await page.setViewportSize({ width: 760, height: 900 });
  await expect(input).toBeHidden();
  await page.getByRole("button", { name: "Диалог", exact: true }).click();
  await expect(input).toHaveValue("Следующее изменение — мой черновик");
  await page.getByRole("button", { name: "Результат", exact: false }).click();
  await page
    .getByLabel("Режим экспорта XLSX", { exact: true })
    .selectOption("values");
  await expect(
    page.getByRole("button", { name: "Сохранить изменённый файл…" }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Диалог", exact: true }).click();
  await expect(input).toHaveValue("Следующее изменение — мой черновик");
  await page
    .getByLabel("Режим помощника", { exact: true })
    .selectOption("chat");
  await expect(input).toHaveValue("Следующее изменение — мой черновик");
  await page.setViewportSize({ width: 390, height: 900 });
  await expect(input).toBeInViewport();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: test.info().outputPath("narrow-workspace.png"),
  });
});

test("failed initial preserve preview can recover through values; pending and failed reviews block stale saves and asks", async ({
  page,
}) => {
  proposed = {
    ...proposal(),
    preview: null,
    error: "Операция недоступна в preserve",
  };
  await openPreview(page);
  const selector = page.getByLabel("Режим экспорта XLSX", { exact: true });
  await expect(selector).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Продолжить с этим результатом" }),
  ).toHaveCount(0);
  await selector.selectOption("values");
  const save = page.getByRole("button", { name: "Сохранить изменённый файл…" });
  const next = page.getByRole("button", {
    name: "Продолжить с этим результатом",
  });
  await expect(save).toBeEnabled();
  delayReview = true;
  rejectReview = true;
  await selector.selectOption("preserve");
  await expect(save).toBeDisabled();
  await expect(next).toBeDisabled();
  await expect(
    page.getByRole("textbox", { name: "Сообщение помощнику" }),
  ).toBeDisabled();
  await expect.poll(() => !!releaseReview).toBe(true);
  releaseReview!();
  await expect(page.getByRole("alert")).toContainText("не подтверждён");
  await expect(save).toBeDisabled();
  await expect(next).toBeDisabled();
  await expect(selector).toBeEnabled();
  delayReview = false;
  rejectReview = false;
  await selector.selectOption("values");
  await expect(save).toBeEnabled();
  wrongMode = true;
  await selector.selectOption("preserve");
  // Backend confirmation must match the requested mode before using the new preview.
  await expect(save).toBeEnabled();
  await selector.selectOption("values");
  await expect(page.getByRole("alert")).toContainText("не подтверждён");
  await expect(save).toBeDisabled();
  wrongMode = false;
  await page.getByRole("button", { name: "Повторить предпросмотр" }).click();
  await expect(save).toBeEnabled();
  expect(calls.filter((c) => c.action === "assistantEditSave")).toHaveLength(0);
});

test("continue sends the reviewed edit, reports errors, and attaches the new immutable revision for the next ask", async ({
  page,
}) => {
  await openPreview(page);
  await page
    .getByLabel("Режим экспорта XLSX", { exact: true })
    .selectOption("values");
  const next = page.getByRole("button", {
    name: "Продолжить с этим результатом",
  });
  await expect(next).toBeEnabled();
  rejectContinue = true;
  await next.click();
  await expect(page.getByRole("alert")).toContainText(
    "Не удалось создать версию",
  );
  await expect(next).toBeEnabled();
  rejectContinue = false;
  await page.setViewportSize({ width: 760, height: 900 });
  await next.click();
  const input = page.getByRole("textbox", { name: "Сообщение помощнику" });
  await expect(input).toBeVisible();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("");
  await expect(page.locator(".as-composer .as-attachment")).toContainText(
    "prices.xlsx",
  );
  await expect(page.locator(".as-composer .as-attachment")).toContainText(
    "Версия: 1",
  );
  expect(
    calls.filter((c) => c.action === "assistantEditContinue").at(-1)?.input,
  ).toEqual({
    id: originalId,
    edit: { ...proposal().edit, workbookMode: "values" },
  });
  await input.fill("Ещё одно изменение");
  await page.getByRole("button", { name: "Отправить", exact: true }).click();
  await expect
    .poll(() => calls.filter((c) => c.action === "assistantChat").length)
    .toBe(2);
  expect(
    calls.filter((c) => c.action === "assistantChat").at(-1)?.input.attachments,
  ).toMatchObject([{ id: revisionId, name: "prices.xlsx", revision: 1 }]);
});
