import {
  test,
  expect,
  _electron,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import ExcelJS from "exceljs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Product, Store, Supplier } from "../../src/shared/contracts";
import type { PurchaseDetail } from "../../src/shared/purchasing";
import { mm, readPdf } from "./pdf";

// Печатные документы в реальном окне: PDF через Chromium (текст, страницы, колонтитулы),
// превью, формирование с номером, профиль компании, XLSX и ценники.
let app: ElectronApplication;
let page: Page;
let dir: string;
test.beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-doc-"));
  const env: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        (entry): entry is [string, string] => entry[1] !== undefined,
      ),
    ),
    STOREFLOW_TEST_DATA: dir,
  };
  delete env.ELECTRON_RUN_AS_NODE;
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
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

const nav = (name: string) =>
  page.locator("nav").getByRole("button", { name, exact: true }).click();
const confirmDialog = () =>
  page
    .getByRole("dialog", { name: "Подтверждение" })
    .getByRole("button", { name: "Подтверждение" })
    .click();
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==",
  "base64",
);
const call = <T>(action: string, input: unknown) =>
  page.evaluate(([a, i]) => window.storeflow.call<T>(a as never, i), [
    action,
    input,
  ] as const);
async function mockDialogs(save?: string, open?: string) {
  await app.evaluate(
    ({ dialog }, { save, open }) => {
      dialog.showSaveDialog = async () =>
        save
          ? { canceled: false, filePath: save }
          : { canceled: true, filePath: "" };
      dialog.showOpenDialog = async () =>
        open
          ? { canceled: false, filePaths: [open] }
          : { canceled: true, filePaths: [] };
      dialog.showMessageBox = async () => ({
        response: 1,
        checkboxChecked: false,
      });
    },
    { save, open },
  );
}
async function shop() {
  const store = await call<Store>("storeSave", {
    name: "Центр",
    address: "Киев, Крещатик 1",
    contact: "",
    active: true,
  });
  const alpha = await call<Supplier>("supplierSave", {
    name: "Альфа",
    contact: "Ольга",
  });
  const tea = await call<Product>("productSave", {
    sku: "T-1",
    name: "Чай чёрный крупнолистовой",
    barcode: "4006381333931",
    category: "Чай",
    cost: 1000,
    price: 2000,
    supplier: alpha.id,
  });
  const coffee = await call<Product>("productSave", {
    sku: "C-1",
    name: "Кофе зерновой",
    category: "Кофе",
    cost: 5000,
    price: 8000,
    supplier: alpha.id,
  });
  await call("companySave", {
    name: "ТОВ «Ромашка»",
    legalName: "",
    taxId: "12345678",
    address: "Київ, вул. Тестова 1",
    phone: "+380 44 111 22 33",
    email: "",
    site: "",
    bank: "",
    account: "",
    footer: "Дякуємо за співпрацю",
  });
  return { store, alpha, tea, coffee };
}
async function order(c: Awaited<ReturnType<typeof shop>>) {
  return call<PurchaseDetail>("purchaseSave", {
    supplier: c.alpha.id,
    store: c.store.id,
    note: "Привезти до обіду",
    lines: [
      { product: c.tea.id, qty: 20000 },
      { product: c.coffee.id, qty: 5000 },
    ],
  });
}

test("PDF: a purchase order is printed offline with text, footer and a draft mark", async () => {
  const c = await shop();
  const po = await order(c);
  const out = path.join(dir, "заказ.pdf");
  await mockDialogs(out);
  expect(
    await call("docPdf", {
      source: { kind: "purchaseOrder", id: po.order.id },
      lang: "ru",
    }),
  ).toBe(out);
  expect(fs.readFileSync(out).subarray(0, 5).toString()).toBe("%PDF-");
  const pdf = await readPdf(out);
  expect(pdf.pages).toHaveLength(1);
  // лист A4
  expect(pdf.sizes[0].width).toBeCloseTo(mm(210), 0);
  expect(pdf.sizes[0].height).toBeCloseTo(mm(297), 0);
  const text = pdf.pages[0];
  for (const part of [
    "Заказ поставщику",
    po.order.number,
    "ТОВ «Ромашка»",
    "Київ, вул. Тестова 1",
    "Поставщик",
    "Альфа",
    "Чай чёрный крупнолистовой",
    "Кофе зерновой",
    "Итого",
    "Привезти до обіду",
    "Дякуємо за співпрацю",
    "ЧЕРНОВИК",
    "Документ сформирован в программе StoreFlow",
  ])
    expect(text).toContain(part);
  // колонтитул: номер документа слева, «Стр. 1 / 1» справа
  expect(text).toContain("Стр. 1 / 1");
  // сумма: 20 × 10,00 + 5 × 50,00 = 450,00 (цены берутся из карточек товаров)
  expect(text).toMatch(/450,00/);
});

test("PDF: a long list continues on the next pages with a repeated header", async () => {
  const c = await shop();
  for (let i = 0; i < 90; i++)
    await call("productSave", {
      sku: `P-${String(i).padStart(3, "0")}`,
      name: `Товар для длинного прайс-листа ${i}`,
      category: "Прочее",
      cost: 100,
      price: 200 + i,
    });
  const out = path.join(dir, "прайс.pdf");
  await mockDialogs(out);
  await call("docPdf", {
    source: {
      kind: "priceList",
      priceKind: "retail",
      inStockOnly: false,
      barcode: false,
    },
    lang: "ru",
  });
  const pdf = await readPdf(out);
  expect(pdf.pages.length).toBeGreaterThanOrEqual(3);
  pdf.pages.forEach((text, i) => {
    expect(text).toContain("Артикул");
    expect(text).toContain(`Стр. ${i + 1} / ${pdf.pages.length}`);
  });
  expect(pdf.pages.join(" ")).toContain("Товар для длинного прайс-листа 89");
  // отмена диалога — файл не создаётся, ошибки нет
  await mockDialogs(undefined);
  fs.rmSync(out);
  expect(
    await call("docPdf", {
      source: {
        kind: "priceList",
        priceKind: "retail",
        inStockOnly: false,
        barcode: false,
      },
      lang: "ru",
    }),
  ).toBeNull();
  expect(fs.existsSync(out)).toBe(false);
  expect(c.store.name).toBe("Центр");
});

test("PDF: price tags fill sheets and roll labels match their size", async () => {
  const c = await shop();
  const items = [
    { product: c.tea.id, copies: 20 },
    { product: c.coffee.id, copies: 10 },
  ];
  const sheet = path.join(dir, "ценники.pdf");
  await mockDialogs(sheet);
  await call("docPdf", {
    source: {
      kind: "priceTags",
      items,
      layout: "a4-3x8",
      code: "auto",
      showSku: true,
    },
    lang: "ru",
  });
  const a4 = await readPdf(sheet);
  // 30 ценников по 24 на листе → 2 листа, без пустой третьей страницы
  expect(a4.pages).toHaveLength(2);
  expect(a4.sizes[0].width).toBeCloseTo(mm(210), 0);
  expect(a4.pages[0]).toContain("Чай чёрный крупнолистовой");
  expect(a4.pages[0]).toContain("20,00");
  expect(a4.pages[0]).toContain("4006381333931");
  // у ценников нет шапки и оговорки
  expect(a4.pages[0]).not.toContain("Документ сформирован");
  const roll = path.join(dir, "этикетка.pdf");
  await mockDialogs(roll);
  await call("docPdf", {
    source: {
      kind: "priceTags",
      items: [{ product: c.tea.id, copies: 3 }],
      layout: "roll-58x40",
      code: "qr",
      showSku: true,
    },
    lang: "ru",
  });
  const labels = await readPdf(roll);
  expect(labels.pages).toHaveLength(3);
  expect(labels.sizes[0].width).toBeCloseTo(mm(58), 0);
  expect(labels.sizes[0].height).toBeCloseTo(mm(40), 0);
});

test("PDF: a draft cannot be printed until the document is issued", async () => {
  const c = await shop();
  await call("post", {
    id: crypto.randomUUID(),
    kind: "receipt",
    store: c.store.id,
    lines: [{ product: c.tea.id, qty: 5000 }],
  });
  const snapshot = await call<{ documents: { id: string }[] }>("snapshot", {});
  const id = snapshot.documents[0].id;
  await mockDialogs(path.join(dir, "x.pdf"));
  await expect(
    call("docPdf", { source: { kind: "posted", id }, lang: "ru" }),
  ).rejects.toThrow(/Сначала сформируйте/);
  expect(fs.existsSync(path.join(dir, "x.pdf"))).toBe(false);
  const issued = await call<{ model: { number: string }; journalId: string }>(
    "docCreate",
    { source: { kind: "posted", id }, lang: "uk" },
  );
  await call("docPdf", {
    source: { kind: "journal", id: issued.journalId },
    lang: "uk",
  });
  const text = (await readPdf(path.join(dir, "x.pdf"))).pages[0];
  expect(text).toContain("Прибуткова накладна");
  expect(text).toContain(issued.model.number);
  expect(text).toContain("Стор. 1 / 1");
  expect(text).not.toContain("ЧЕРНЕТКА");
});

test("documents: preview a receipt, issue it with a number, save PDF and XLSX", async () => {
  const c = await shop();
  await call("post", {
    id: crypto.randomUUID(),
    kind: "receipt",
    store: c.store.id,
    lines: [{ product: c.tea.id, qty: 5000 }],
  });
  await nav("Документы");
  const preview = page.getByRole("region", { name: "Предпросмотр" });
  await expect(preview).toContainText("Заполните поля слева");
  await page.getByRole("radio", { name: /Поступление/ }).check();
  await expect(preview).toContainText("Приходная накладная");
  await expect(preview).toContainText("ЧЕРНОВИК");
  await expect(
    page.getByRole("button", { name: "Сохранить PDF" }),
  ).toBeDisabled();
  await expect(
    page.getByText("Черновик: номер будет присвоен при формировании"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Сформировать документ" }).click();
  await expect(preview).toContainText(/RC-\d{4}-0001/);
  await expect(preview).not.toContainText("ЧЕРНОВИК");
  // в списке документ отмечен номером, повторно формировать его нельзя
  await expect(page.locator(".pick-list")).toContainText("RC-");
  await expect(
    page.getByRole("button", { name: "Сформировать документ" }),
  ).toBeDisabled();
  const pdf = path.join(dir, "накладная.pdf");
  await mockDialogs(pdf);
  await page.getByRole("button", { name: "Сохранить PDF" }).click();
  await expect.poll(() => fs.existsSync(pdf)).toBe(true);
  const text = (await readPdf(pdf)).pages[0];
  expect(text).toContain("Приходная накладная");
  expect(text).toMatch(/RC-\d{4}-0001/);
  expect(text).toContain("Чай чёрный крупнолистовой");
  const xlsx = path.join(dir, "накладная.xlsx");
  await mockDialogs(xlsx);
  await page.getByRole("button", { name: "Сохранить XLSX" }).click();
  await expect.poll(() => fs.existsSync(xlsx)).toBe(true);
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(xlsx);
  const values: unknown[] = [];
  book.worksheets[0].eachRow((r) => values.push(...(r.values as unknown[])));
  expect(values).toContain("T-1");
  expect(values).toContain(50);
});

test("documents: changing the source immediately invalidates an issued preview and export target", async () => {
  const c = await shop();
  await call("post", { id: crypto.randomUUID(), kind: "receipt", store: c.store.id,
    lines: [{ product: c.tea.id, qty: 5000 }] });
  await call("post", { id: crypto.randomUUID(), kind: "receipt", store: c.store.id,
    lines: [{ product: c.coffee.id, qty: 1000 }] });
  await nav("Документы");
  const receipts = page.getByRole("radio", { name: /Поступление/ });
  await receipts.nth(0).check();
  const preview = page.getByRole("region", { name: "Предпросмотр" });
  await expect(preview).toContainText("ЧЕРНОВИК");
  await page.getByRole("button", { name: "Сформировать документ" }).click();
  const save = page.getByRole("button", { name: "Сохранить PDF" });
  await expect(save).toBeEnabled();
  const now = Date.now();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 60_000);
  await receipts.nth(1).check();
  await expect(save).toBeDisabled();
  await expect(preview).toContainText("Заполните поля слева");
  await page.clock.runFor(400);
  await expect(preview).toContainText("ЧЕРНОВИК");
  // The changed document is a fresh draft and must be issued before export.
  await expect(save).toBeDisabled();
  await expect(page.getByRole("button", { name: "Сформировать документ" })).toBeEnabled();
});

test("documents: a commercial offer is built with the product search, numbered and kept in the journal", async () => {
  await shop();
  await nav("Документы");
  await page.getByLabel("Вид документа", { exact: true }).selectOption("offer");
  const preview = page.getByRole("region", { name: "Предпросмотр" });
  await page.getByLabel("Покупатель", { exact: true }).fill("ТОВ «Клієнт»");
  await page
    .getByLabel("Реквизиты покупателя (по одной строке)")
    .fill("Одеса\nЄДРПОУ 1");
  // без позиций документа ещё нет
  await expect(preview).toContainText("Заполните поля слева");
  await page
    .getByLabel("Добавить товар: название, артикул или штрихкод")
    .fill("T-1");
  await page.getByRole("button", { name: /T-1.*Чай/ }).click();
  await page.getByLabel("Кол-во: T-1").fill("2,5");
  // 2,5 × 20,00 = 50,00
  await expect(preview).toContainText("ТОВ «Клієнт»");
  await expect(preview).toContainText("50,00");
  await page.getByRole("button", { name: "Сформировать документ" }).click();
  await expect(preview).toContainText(/OF-\d{4}-0001/);
  await page.getByRole("tab", { name: "Журнал", exact: true }).click();
  const row = page.getByRole("row", { name: /OF-\d{4}-0001/ });
  await expect(row).toContainText("Коммерческое предложение");
  await expect(row).toContainText("выдан");
  await row.getByRole("button", { name: "Открыть" }).click();
  const dialog = page.getByRole("dialog", { name: "Коммерческое предложение" });
  await expect(dialog).toContainText("ТОВ «Клієнт»");
  await dialog.getByRole("button", { name: "×" }).click();
  await row.getByRole("button", { name: /^Отменить/ }).click();
  await confirmDialog();
  const cancelled = page.getByRole("row", { name: /OF-\d{4}-0001/ });
  await expect(cancelled).toContainText("отменён");
  await expect(
    cancelled.getByRole("button", { name: /^Отменить/ }),
  ).toHaveCount(0);
});

test("documents: the company profile and logo reach the preview and the PDF", async () => {
  await shop();
  await call("companySave", {
    name: "",
    legalName: "",
    taxId: "",
    address: "",
    phone: "",
    email: "",
    site: "",
    bank: "",
    account: "",
    footer: "",
  });
  await nav("Документы");
  await page
    .getByRole("tab", { name: "Профиль компании", exact: true })
    .click();
  await page.getByLabel("Название", { exact: true }).fill("Тест-Фирма");
  await page.getByLabel("Адрес", { exact: true }).fill("Львов, пл. Рынок 1");
  const logo = path.join(dir, "logo.png");
  fs.writeFileSync(logo, PNG);
  await mockDialogs(undefined, logo);
  await page.getByRole("button", { name: "Выбрать логотип" }).click();
  await expect(page.locator("img.logo-preview")).toBeVisible();
  await page.getByRole("button", { name: "Сохранить профиль" }).click();
  await page.getByRole("tab", { name: "Сформировать", exact: true }).click();
  await page
    .getByLabel("Вид документа", { exact: true })
    .selectOption("priceList");
  const preview = page.getByRole("region", { name: "Предпросмотр" });
  await expect(preview).toContainText("Тест-Фирма");
  await expect(preview).toContainText("Львов, пл. Рынок 1");
  await expect(preview.locator("img.sfd-logo")).toBeVisible();
  const pdf = path.join(dir, "прайс.pdf");
  await mockDialogs(pdf);
  await page.getByRole("button", { name: "Сохранить PDF" }).click();
  await expect.poll(() => fs.existsSync(pdf)).toBe(true);
  const text = (await readPdf(pdf)).pages[0];
  expect(text).toContain("Тест-Фирма");
  expect(text).toContain("Прайс-лист");
  expect(text).toContain("Чай чёрный крупнолистовой");
  // убрать логотип
  await page
    .getByRole("tab", { name: "Профиль компании", exact: true })
    .click();
  await page.getByRole("button", { name: "Убрать логотип" }).click();
  await expect(page.locator("img.logo-preview")).toHaveCount(0);
});

test("documents: price list filters and price tags with a product search", async () => {
  await shop();
  await nav("Документы");
  await page
    .getByLabel("Вид документа", { exact: true })
    .selectOption("priceList");
  const preview = page.getByRole("region", { name: "Предпросмотр" });
  await expect(preview.getByRole("row", { name: /T-1/ })).toBeVisible();
  await expect(preview.getByRole("row", { name: /C-1/ })).toBeVisible();
  await page.getByLabel("Категория", { exact: true }).selectOption("Чай");
  await expect(preview.getByRole("row", { name: /C-1/ })).toHaveCount(0);
  await expect(preview.getByRole("row", { name: /T-1/ })).toContainText(
    "4006381333931",
  );
  await page
    .getByLabel("Вид документа", { exact: true })
    .selectOption("priceTags");
  await expect(preview).toContainText("Заполните поля слева");
  await page
    .getByLabel("Добавить товар: название, артикул или штрихкод")
    .fill("Кофе");
  await page.getByRole("button", { name: /C-1.*Кофе/ }).click();
  await page.getByLabel("Копий: C-1").fill("30");
  await expect(preview.locator(".sfd-tag")).toHaveCount(30);
  // у кофе нет штрихкода: код строится по артикулу
  await expect(preview.locator(".sfd-tag").first()).toContainText("C-1");
  await expect(preview.locator(".sfd-tag svg").first()).toBeVisible();
  await page.getByLabel("Размер ценников").selectOption("roll-58x40");
  await page.getByLabel("Копий: C-1").fill("3");
  await expect(preview.locator(".sfd-sheet")).toHaveCount(3);
  const pdf = path.join(dir, "этикетки.pdf");
  await mockDialogs(pdf);
  await page.getByRole("button", { name: "Сохранить PDF" }).click();
  await expect.poll(() => fs.existsSync(pdf)).toBe(true);
  const labels = await readPdf(pdf);
  expect(labels.pages).toHaveLength(3);
  expect(labels.sizes[0].width).toBeCloseTo(mm(58), 0);
});

test("documents: PDF from the purchase order dialog, the reports page and the report builder", async () => {
  const c = await shop();
  const po = await order(c);
  await nav("Закупки");
  await page.getByRole("tab", { name: "Заказы поставщикам" }).click();
  await page
    .getByRole("row", { name: new RegExp(po.order.number) })
    .getByRole("button", { name: "Открыть" })
    .click();
  const dialog = page.getByRole("dialog", { name: /Заказ поставщику PO-/ });
  const orderPdf = path.join(dir, "заказ.pdf");
  await mockDialogs(orderPdf);
  await dialog.getByRole("button", { name: "Сохранить PDF" }).click();
  await expect.poll(() => fs.existsSync(orderPdf)).toBe(true);
  expect((await readPdf(orderPdf)).pages[0]).toContain(po.order.number);
  await dialog.getByRole("button", { name: "×" }).click();
  await nav("Отчёты");
  const reportPdf = path.join(dir, "продажи.pdf");
  await mockDialogs(reportPdf);
  await page
    .getByRole("button", { name: "Сохранить PDF: Продажи", exact: true })
    .click();
  await expect.poll(() => fs.existsSync(reportPdf)).toBe(true);
  expect((await readPdf(reportPdf)).pages[0]).toContain("Продажи");
  await nav("Аналитика");
  await page
    .getByRole("tab", { name: "Конструктор отчётов", exact: true })
    .click();
  const builderPdf = path.join(dir, "конструктор.pdf");
  await mockDialogs(builderPdf);
  await page.getByRole("button", { name: "Сохранить PDF" }).click();
  await expect.poll(() => fs.existsSync(builderPdf)).toBe(true);
  const text = (await readPdf(builderPdf)).pages[0];
  expect(text).toContain("Отчёт");
  expect(text).toContain("Месяц");
  expect(text).toContain("Выручка");
});

test("documents speak English", async () => {
  const c = await shop();
  const po = await order(c);
  await call("settings", {
    language: "en",
    theme: "light",
    currency: "UAH",
    autoBackup: "off",
  });
  await page.reload();
  await nav("Documents");
  await expect(
    page.getByRole("tab", { name: "Create", exact: true }),
  ).toBeVisible();
  await page
    .getByLabel("Document type", { exact: true })
    .selectOption("purchaseOrder");
  await page
    .getByLabel("Purchase order", { exact: true })
    .selectOption(po.order.id);
  const preview = page.getByRole("region", { name: "Preview" });
  await expect(preview).toContainText("Purchase order");
  await expect(preview).toContainText("DRAFT");
  await expect(page.getByRole("button", { name: "Save PDF" })).toBeEnabled();
  const pdf = path.join(dir, "po-en.pdf");
  await mockDialogs(pdf);
  await page.getByRole("button", { name: "Save PDF" }).click();
  await expect.poll(() => fs.existsSync(pdf)).toBe(true);
  const text = (await readPdf(pdf)).pages[0];
  expect(text).toContain("Purchase order");
  expect(text).toContain("Page 1 / 1");
  await page.getByRole("tab", { name: "Company profile", exact: true }).click();
  await expect(page.getByLabel("Legal name", { exact: true })).toBeVisible();
});
