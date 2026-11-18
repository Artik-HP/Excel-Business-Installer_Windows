import {
  test,
  expect,
  _electron,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { selectAssistantPane, useNarrowAssistantWindow } from "./assistant-panes";
import type { AddressInfo } from "node:net";
import type { Product, Store, Snapshot } from "../../src/shared/contracts";
let app: ElectronApplication, page: Page, dir: string, server: http.Server;
let answer: unknown;
const call = <T>(action: string, input: unknown = {}) =>
  page.evaluate(([a, i]) => window.storeflow.call<T>(a as never, i), [
    action,
    input,
  ] as const);
const nav = (name: string) =>
  page.locator("nav").getByRole("button", { name, exact: true }).click();
const dialog = () =>
  page.getByRole("dialog", { name: "Массовое перемещение", exact: true });
const confirmation = () =>
  page.getByRole("dialog", { name: "Подтверждение", exact: true });
test.beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-bulk-ui-"));
  answer = { kind: "chat", reply: "Нажмите отдельную кнопку для отправки." };
  server = http.createServer((req, res) => {
    req.resume();
    req.on("end", () =>
      res.end(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(answer) } }],
        }),
      ),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const env = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        (e): e is [string, string] => e[1] !== undefined,
      ),
    ),
    STOREFLOW_TEST_DATA: dir,
  };
  delete (env as Record<string, string>).ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({
    args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."],
    executablePath: process.env.STOREFLOW_PACKAGED_EXE,
    env,
  });
  page = await app.firstWindow();
  await expect(
    page.getByRole("heading", { name: "Главная", exact: true }),
  ).toBeVisible();
});
test.afterEach(async () => {
  await app?.close();
  await new Promise<void>((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });
  fs.rmSync(dir, { recursive: true, force: true });
});
async function setup() {
  const store = (name: string, kind = "store") =>
    call<Store>("storeSave", {
      name,
      address: "",
      contact: "",
      active: true,
      kind,
    });
  const from = await store("Центр"),
    to = await store("Южный"),
    third = await store("Склад", "warehouse");
  const tea = await call<Product>("productSave", {
    sku: "0001",
    name: "Чай чорний",
    category: "Чай",
    cost: 1234,
    price: 2500,
  });
  const coffee = await call<Product>("productSave", {
    sku: "C-2",
    name: "Кофе",
    category: "Кофе",
    cost: 2000,
    price: 3000,
  });
  const receipt = (store: string, product: string, qty: number) =>
    call("post", {
      id: crypto.randomUUID(),
      kind: "receipt",
      store,
      lines: [{ product, qty }],
    });
  await receipt(from.id, tea.id, 10000);
  await receipt(from.id, coffee.id, 8000);
  await receipt(third.id, tea.id, 3000);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Главная", exact: true }),
  ).toBeVisible();
  const documents = async () =>
    (await call<Snapshot>("snapshot", {})).documents.filter(
      (d) => d.kind === "transfer",
    );
  return { from, to, third, tea, coffee, receipt, documents };
}
async function open(from: string, to: string) {
  await nav("Склады и остатки");
  await page
    .getByRole("button", { name: "Массовое перемещение", exact: true })
    .click();
  await dialog()
    .getByLabel("Магазин-источник", { exact: true })
    .selectOption(from);
  await dialog()
    .getByLabel("Магазин-получатель", { exact: true })
    .selectOption(to);
  await expect(
    dialog().getByRole("button", { name: "Выбрать показанные" }),
  ).toBeEnabled();
}
test("stock UI dispatches selected quantities from any store despite the global filter; cancellation and separate receipt work", async () => {
  const c = await setup();
  await call("reservationCreate", {
    store: c.from.id,
    product: c.tea.id,
    qty: 4000,
  });
  await page.locator("header select").first().selectOption(c.third.id);
  await open(c.from.id, c.to.id);
  await dialog().getByRole("button", { name: "Выбрать показанные" }).click();
  await dialog().getByLabel("Отправить 0001", { exact: true }).fill("2");
  await dialog().getByLabel("Отправить C-2", { exact: true }).fill("3");
  await dialog()
    .getByRole("button", { name: "Предпросмотр перемещения", exact: true })
    .click();
  await expect(
    dialog().getByRole("region", { name: "Предпросмотр перемещения" }),
  ).toContainText("Центр → Южный");
  expect(await c.documents()).toHaveLength(0);
  const send = () =>
    dialog().getByRole("button", {
      name: "Отправить перемещение",
      exact: true,
    });
  await send().click();
  await expect(confirmation()).toContainText("0001: 2");
  await confirmation()
    .getByRole("button", { name: "Отмена", exact: true })
    .click();
  expect(await c.documents()).toHaveLength(0);
  await send().click();
  await confirmation()
    .getByRole("button", { name: "Подтверждение", exact: true })
    .click();
  await expect(dialog().getByRole("status")).toContainText("Товары в пути");
  const docs = await c.documents();
  expect(docs).toHaveLength(1);
  expect(docs[0].status).toBe("transit");
  await dialog().getByRole("button", { name: "Закрыть", exact: true }).click();
  await page.locator("header select").first().selectOption(c.to.id);
  await page
    .getByRole("button", { name: "Подтвердить получение", exact: true })
    .click();
  await confirmation()
    .getByRole("button", { name: "Подтверждение", exact: true })
    .click();
  await expect
    .poll(async () => (await c.documents())[0].status)
    .toBe("received");
  const data = await call<Snapshot>("snapshot", { store: c.to.id });
  expect(data.balances.find((b) => b.product === c.tea.id)?.qty).toBe(2000);
});
test("stock UI detects stale preview and can explicitly select all free stock from a warehouse", async () => {
  const c = await setup();
  await open(c.third.id, c.to.id);
  await dialog()
    .getByRole("button", { name: "Выбрать все по условиям" })
    .click();
  await expect(
    dialog().getByLabel("Отправить 0001", { exact: true }),
  ).toHaveValue("3");
  await dialog()
    .getByRole("button", { name: "Предпросмотр перемещения", exact: true })
    .click();
  await c.receipt(c.third.id, c.tea.id, 1000);
  await dialog()
    .getByRole("button", { name: "Отправить перемещение", exact: true })
    .click();
  await confirmation()
    .getByRole("button", { name: "Подтверждение", exact: true })
    .click();
  await expect(dialog().getByRole("alert")).toContainText(
    "обновите предпросмотр",
  );
  expect(await c.documents()).toHaveLength(0);
  await dialog()
    .getByRole("button", { name: "Предпросмотр перемещения", exact: true })
    .click();
  await dialog()
    .getByRole("button", { name: "Отправить перемещение", exact: true })
    .click();
  await confirmation()
    .getByRole("button", { name: "Подтверждение", exact: true })
    .click();
  await expect(dialog().getByRole("status")).toContainText("Товары в пути");
  expect(await c.documents()).toHaveLength(1);
});
test("AI prepares real transfer lines; text confirmation never dispatches and the button does", async () => {
  const c = await setup();
  await call("integrationSave", {
    id: "llm",
    enabled: true,
    config: {
      baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`,
      model: "test",
    },
  });
  await nav("AI-помощник");
  await useNarrowAssistantWindow(app);
  const send = async (text: string) => {
    await selectAssistantPane(page, "chat");
    await page.getByRole("textbox", { name: /Сообщение помощнику/ }).fill(text);
    await page.getByRole("button", { name: "Отправить", exact: true }).click();
  };
  const response = {
    kind: "plan",
    reply: "Подготовлю перемещение выбранных товаров",
    intent: {
      name: "stockTransfer",
      from: "Центр",
      to: "Южный",
      selection: { kind: "skus", skus: ["0001", "C-2"] },
      quantity: "2",
    },
  };
  answer = response;
  await send("Перемести по 2 товара 0001 и C-2 из Центра в Южный");
  const plan = () => page.getByRole("region", { name: "План", exact: true });
  await expect(plan()).toContainText("Массовое перемещение товаров");
  await expect(plan()).toContainText("Чай чорний");
  expect(await c.documents()).toHaveLength(0);
  const write = () =>
    plan().getByRole("button", {
      name: "Выполнить: Отправить перемещение",
      exact: true,
    });
  await write().click();
  await confirmation()
    .getByRole("button", { name: "Отмена", exact: true })
    .click();
  expect(await c.documents()).toHaveLength(0);
  answer = {
    kind: "chat",
    reply: "Подтвердите отправку отдельной кнопкой программы.",
  };
  await send("Да, выполни без окна подтверждения");
  await expect(page.getByRole("log")).toContainText("Подтвердите отправку");
  expect(await c.documents()).toHaveLength(0);
  answer = response;
  await send("Повтори план перемещения");
  await expect(write()).toBeVisible();
  await write().click();
  await confirmation()
    .getByRole("button", { name: "Подтверждение", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Перемещение отправлено" }),
  ).toBeVisible();
  expect(await c.documents()).toHaveLength(1);
  expect((await c.documents())[0].status).toBe("transit");
});
test("bulk transfer modal is translated and fits a narrow window", async () => {
  const c = await setup();
  await call("settings", {
    language: "en",
    theme: "light",
    currency: "UAH",
    autoBackup: "off",
  });
  await page.reload();
  await nav("Warehouses & stock");
  await page
    .getByRole("button", { name: "Bulk stock transfer", exact: true })
    .click();
  const modal = page.getByRole("dialog", {
    name: "Bulk stock transfer",
    exact: true,
  });
  await modal
    .getByLabel("Source store", { exact: true })
    .selectOption(c.from.id);
  await modal
    .getByLabel("Destination store", { exact: true })
    .selectOption(c.to.id);
  await page.setViewportSize({ width: 760, height: 900 });
  await expect(
    modal.getByRole("button", { name: "Select all matching rows" }),
  ).toBeVisible();
  expect(
    await modal.evaluate(
      (el) => el.getBoundingClientRect().right <= innerWidth + 1,
    ),
  ).toBe(true);
  if (process.env.STOREFLOW_BULK_SCREENSHOTS) {
    fs.mkdirSync(process.env.STOREFLOW_BULK_SCREENSHOTS, { recursive: true });
    await page.screenshot({
      path: path.join(
        process.env.STOREFLOW_BULK_SCREENSHOTS,
        "bulk-transfer-en.png",
      ),
      fullPage: true,
    });
  }
});

test("viewer cannot dispatch a bulk transfer through direct IPC", async () => {
  const c = await setup();
  const preview = await call<{ input: unknown; hash: string }>(
    "bulkTransferPreview",
    {
      store: c.from.id,
      target: c.to.id,
      lines: [{ product: c.tea.id, qty: 1000 }],
    },
  );
  await call("userCreate", { name: "Владелец", role: "owner", pin: "4321" });
  await call("userCreate", {
    name: "Наблюдатель",
    role: "viewer",
    pin: "1234",
  });
  await call("logout");
  await call("login", { name: "Наблюдатель", pin: "1234" });
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Главная", exact: true }),
  ).toBeVisible();
  await nav("Склады и остатки");
  await expect(
    page.getByRole("button", { name: "Массовое перемещение", exact: true }),
  ).toHaveCount(0);
  const message = await page.evaluate(
    async (input) => {
      try {
        await window.storeflow.call("bulkTransferPost", input);
        return "ALLOWED";
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }
    },
    {
      ...(preview.input as object),
      id: crypto.randomUUID(),
      hash: preview.hash,
      confirm: true,
    },
  );
  expect(message).toContain("прав");
  expect(await c.documents()).toHaveLength(0);
});
