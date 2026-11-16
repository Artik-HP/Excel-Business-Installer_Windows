import { it, expect, afterEach, describe } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Service } from "../src/core/service";
import { autoMapping } from "../src/core/excel";
import { encodeText } from "../src/core/table/encoding";

const dirs: string[] = [];
const services: Service[] = [];
afterEach(() => {
  for (const s of services.splice(0)) s.db.close();
  for (const d of dirs.splice(0))
    fs.rmSync(d, { recursive: true, force: true });
});
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-eng-"));
  dirs.push(dir);
  const svc = new Service(dir);
  services.push(svc);
  return { svc, dir };
}
async function plan(
  svc: Service,
  file: string,
  mode: "catalog" | "stock" | "sales" = "catalog",
  store?: string,
) {
  const preview = await svc.excel.open(file);
  const input = {
    token: preview.token,
    sheet: preview.sheets[0].name,
    mapping: autoMapping(preview.sheets[0].headers),
    mode,
    policy: "create" as const,
    store,
  };
  return { preview, input, result: svc.excel.plan(input) };
}

describe("Existing import pipeline fed by every format", () => {
  it("imports a catalogue from windows-1251 CSV: leading zeros, decimal commas, Cyrillic", async () => {
    const { svc, dir } = setup();
    const file = path.join(dir, "прайс.csv");
    fs.writeFileSync(
      file,
      encodeText(
        "Артикул;Название;Цена;Закупочная цена\n007;Чай «Зелёный»;10,50;7,25\n008;Кофе;1 234,56;900\n",
        "windows-1251",
        false,
      ),
    );
    const { preview, input, result } = await plan(svc, file);
    expect(preview.format).toBe("csv");
    expect(preview.encoding).toBe("windows-1251");
    expect(preview.delimiter).toBe(";");
    expect(result.validation).toMatchObject({ creates: 2, errors: [] });
    svc.excel.commit({ ...input, id: randomUUID() });
    const row = svc.db.one<{ name: string; price: number; cost: number }>(
      "SELECT name,price,cost FROM products WHERE sku='007'",
    )!;
    expect(row).toEqual({ name: "Чай «Зелёный»", price: 1050, cost: 725 });
    expect(
      svc.db.one<{ price: number }>(
        "SELECT price FROM products WHERE sku='008'",
      )!.price,
    ).toBe(123456);
  });

  it("imports catalogue rows from JSON and XML with the same pipeline and identity checks", async () => {
    const { svc, dir } = setup();
    const json = path.join(dir, "p.json");
    fs.writeFileSync(
      json,
      JSON.stringify([
        { Артикул: "A-1", Название: "Сок", Цена: 20.5 },
        { Артикул: "A-2", Название: "Вода", Цена: "7,5" },
      ]),
    );
    const first = await plan(svc, json);
    expect(first.result.validation).toMatchObject({ creates: 2, errors: [] });
    svc.excel.commit({ ...first.input, id: randomUUID() });
    // the same file imported again is recognised as a duplicate
    const again = await plan(svc, json);
    expect(again.result.validation.duplicate).toBe(true);
    const xml = path.join(dir, "p.xml");
    fs.writeFileSync(
      xml,
      `<?xml version="1.0"?><items><item><Артикул>B-1</Артикул><Название>Хлеб</Название><Цена>31.00</Цена></item><item><Артикул>B-2</Артикул><Название>Молоко</Название><Цена>42.10</Цена></item></items>`,
    );
    const x = await plan(svc, xml);
    expect(x.result.validation).toMatchObject({ creates: 2, errors: [] });
    svc.excel.commit({ ...x.input, id: randomUUID() });
    expect(svc.snapshot({}).productCount).toBe(4);
  });

  it("imports stock counts and sales from CSV into a store and keeps ledger consistent", async () => {
    const { svc, dir } = setup();
    const store = svc.ledger.saveStore({
      name: "Точка",
      address: "",
      contact: "",
      active: true,
    });
    const catalog = path.join(dir, "cat.csv");
    fs.writeFileSync(
      catalog,
      "Артикул;Название;Цена;Закупочная цена\nX1;Чай;20;10\nX2;Кофе;50;30\n",
    );
    const c = await plan(svc, catalog);
    svc.excel.commit({ ...c.input, id: randomUUID() });
    const stock = path.join(dir, "stock.csv");
    fs.writeFileSync(stock, "Артикул;Количество\nX1;10\nX2;4\n");
    const s = await plan(svc, stock, "stock", store.id);
    expect(s.result.validation.errors).toEqual([]);
    svc.excel.commit({ ...s.input, id: randomUUID() });
    expect(
      svc.ledger.balance(
        store.id,
        svc.db.one<{ id: string }>("SELECT id FROM products WHERE sku='X1'")!
          .id,
      ).qty,
    ).toBe(10000);
    const sales = path.join(dir, "sales.csv");
    fs.writeFileSync(sales, "Артикул;Количество;Цена\nX1;3;20\n");
    const sa = await plan(svc, sales, "sales", store.id);
    expect(sa.result.validation.errors).toEqual([]);
    svc.excel.commit({ ...sa.input, id: randomUUID() });
    expect(svc.analytics.metrics({ store: store.id }).revenue).toBe(6000);
  });

  it("explains legacy formats instead of crashing", async () => {
    const { svc, dir } = setup();
    const file = path.join(dir, "old.xls");
    fs.writeFileSync(file, "binary");
    await expect(svc.excel.open(file)).rejects.toThrow(
      "Повреждённая книга XLS/XLSB",
    );
  });

  it("reports renamed duplicate headers as a preview warning instead of failing", async () => {
    const { svc, dir } = setup();
    const file = path.join(dir, "dup.csv");
    fs.writeFileSync(file, "Артикул;Название;Цена;Цена\nA;Чай;1;2\n");
    const preview = await svc.excel.open(file);
    expect(preview.sheets[0].headers).toEqual([
      "Артикул",
      "Название",
      "Цена",
      "Цена (2)",
    ]);
    expect(preview.warnings?.join(" ")).toContain("Цена (2)");
  });
});

describe("Exports in other formats", () => {
  it.each(["csv", "tsv", "json", "xml", "html", "sql", "txt"])(
    "exports the catalogue report to .%s",
    async (ext) => {
      const { svc, dir } = setup();
      svc.ledger.saveProduct({
        sku: "007",
        name: "=Чай",
        price: 1050,
        cost: 725,
      });
      const file = path.join(dir, "catalog." + ext);
      expect(await svc.execute("export", { report: "catalog" }, file)).toBe(
        file,
      );
      const text = fs.readFileSync(file, "utf8");
      expect(text).toContain("007");
      if (ext === "csv") {
        expect(text.charCodeAt(0)).toBe(0xfeff); // BOM for Excel
        expect(text).toContain("'=Чай"); // formula injection neutralised
      }
    },
  );
  it("does not overwrite an opened source in any format", async () => {
    const { svc, dir } = setup();
    const file = path.join(dir, "src.csv");
    fs.writeFileSync(file, "Артикул;Название\nA;x\n");
    await svc.excel.open(file);
    await expect(svc.excel.write(file, ["a"], [["1"]])).rejects.toThrow(
      "перезаписать",
    );
    expect(fs.readFileSync(file, "utf8")).toContain("A;x");
  });
});

describe("CSV export settings", () => {
  const base = {
    language: "ru",
    theme: "light",
    currency: "UAH",
    autoBackup: "off",
  } as const;
  it("applies the chosen encoding and delimiter to CSV but keeps the tab for TSV", async () => {
    const { svc, dir } = setup();
    svc.ledger.saveProduct({
      sku: "007",
      name: "Чай, зелёный",
      price: 1050,
      cost: 725,
    });
    await svc.execute("settings", {
      ...base,
      csvDelimiter: ",",
      csvEncoding: "windows-1251",
    });
    const csv = path.join(dir, "c.csv");
    await svc.execute("export", { report: "catalog" }, csv);
    const raw = fs.readFileSync(csv);
    expect(raw[0]).not.toBe(0xef); // no BOM
    const text = new TextDecoder("windows-1251").decode(raw);
    // Первые девять столбцов остались прежними (совместимость со старыми файлами и макросами);
    // поля расширенной карточки добавлены только в конец.
    expect(
      text
        .split("\r\n")[0]
        .startsWith(
          "SKU,Название,Штрихкод,Категория,Единица,Закупочная цена,Розничная цена,Минимум,Активен,",
        ),
    ).toBe(true);
    expect(text).toContain('"Чай, зелёный"');
    const tsv = path.join(dir, "c.tsv");
    await svc.execute("export", { report: "catalog" }, tsv);
    expect(
      new TextDecoder("windows-1251")
        .decode(fs.readFileSync(tsv))
        .split("\r\n")[0],
    ).toContain("\t");
    // defaults survive a restart (stored in the database)
    expect(
      svc.db.one<{ value: string }>(
        "SELECT value FROM settings WHERE key='csvEncoding'",
      )!.value,
    ).toBe("windows-1251");
  });
  it("rejects values outside the allowed list", async () => {
    const { svc } = setup();
    await expect(
      svc.execute("settings", { ...base, csvDelimiter: "x" }),
    ).rejects.toThrow();
  });
});

describe("Optional settings", () => {
  it("ignores optional keys passed as undefined (as the renderer sends them) and keeps stored values", async () => {
    const { svc } = setup();
    const base = {
      language: "uk",
      theme: "dark",
      currency: "UAH",
      autoBackup: "off",
    } as const;
    await svc.execute("settings", {
      ...base,
      csvDelimiter: ",",
      csvEncoding: "utf-8",
    });
    await svc.execute("settings", {
      ...base,
      csvDelimiter: undefined,
      csvEncoding: undefined,
    });
    const get = (key: string) =>
      svc.db.one<{ value: string }>(
        "SELECT value FROM settings WHERE key=?",
        key,
      )?.value;
    expect(get("csvDelimiter")).toBe(",");
    expect(get("csvEncoding")).toBe("utf-8");
    expect(get("language")).toBe("uk");
  });
});
