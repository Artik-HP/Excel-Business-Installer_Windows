import ExcelJS from "exceljs";
import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import type { z } from "zod";
import { z as schema } from "zod";
import {
  actions,
  type ExcelSheet,
  type Preview,
  type Validation,
  type ProductInput,
} from "../shared/contracts.js";
import {
  countedStockHeaders, stocktakeProductHeader, stocktakeStoreHeader, stocktakeUnitHeaders, STOCK_IMPORT_REVIEW_PAGE,
  type StockImportReview, type StockImportReviewRow,
} from "../shared/stock.js";
import { normalizeHeader, scaled, mulDiv } from "./numbers.js";
import { Ledger, fingerprint } from "./ledger.js";
import { cellText, dateFormatFor, nativeRows, type NativeCell } from "./table/cell-values.js";
import { parseDecimalSetting, resolveDecimal, type DecimalSetting } from "./table/csv.js";
import { removeStaleSiblingTemps } from "./table/stale-temps.js";
import { compareSheets } from "./table/compare.js";
import {
  readTableFile,
  writeTableFile,
  detectFormat,
  type ReadOptions,
  type WriteOptions,
} from "./table/formats.js";
import { LIMITS } from "./table/sheet.js";
import { replaceFile } from "./atomic-file.js";

// Словарь заголовков вынесен в table/aliases; экспорт сохранён для совместимости.
export { autoMapping } from "./table/aliases.js";

type ImportInput = z.infer<typeof actions.excelValidate>;
type Planned = {
  sourceRow: number;
  product: ProductInput;
  qty: number;
  price: number;
  created?: string;
};
const staleStockReview = "Данные инвентаризации изменились. Сверьте фактическое количество и повторите проверку.";
type OpenFile = {
  hash: string;
  /** Identity of the source bytes; hash changes when the working table is edited. */
  sourceHash: string;
  sourceWorkingHash: string;
  fileName: string;
  source: string;
  sheets: ExcelSheet[];
  format?: string;
  encoding?: string;
  delimiter?: string;
  warnings?: string[];
};
/** SHA-256 содержимого файла потоком (совпадает с прежним хешем XLSX — идентичность импортов сохраняется). */
async function hashFile(file: string, cancelled: () => boolean = () => false): Promise<string> {
  if ((await fs.stat(file)).size > LIMITS.maxTextBytes)
    throw new Error("Файл изменился или превышает безопасный размер 200 МБ. Откройте его повторно.");
  const hash = createHash("sha256");
  let bytes = 0;
  for await (const chunk of createReadStream(file)) {
    if (cancelled()) throw new Error("Операция отменена");
    bytes += (chunk as Buffer).length;
    if (bytes > LIMITS.maxTextBytes) throw new Error("Файл изменился или превышает безопасный размер 200 МБ");
    hash.update(chunk as Buffer);
  }
  return hash.digest("hex");
}
export class ExcelEngine {
  files = new Map<string, OpenFile>();
  private stockReviewCache?: { hash: string; rows: StockImportReviewRow[] };
  cancelled = false;
  progress: (phase: string, completed: number, total: number) => void =
    () => {};
  /** Параметры записи текстовых форматов (кодировка/разделитель CSV из настроек). */
  writeDefaults: WriteOptions = {};
  /** Выбор пользователя; для TSV и других разделителей «авто» пересчитывается при записи. */
  decimalSetting: DecimalSetting = parseDecimalSetting(undefined);
  constructor(public ledger: Ledger) {}
  /** Открывает таблицу любого поддерживаемого формата (XLSX, XLSM, ODS, CSV, TSV, TXT, JSON, XML, HTML, SQL). */
  async open(
    file: string,
    preserveToken?: string,
    options: Omit<ReadOptions, "cancelled"> = {},
  ): Promise<Preview> {
    this.cancelled = false;
    this.progress("read", 0, 1);
    detectFormat(file);
    const source = await fs.realpath(file);
    const before = await fs.stat(source);
    if (!before.isFile()) throw new Error("Выберите обычный файл таблицы");
    if (before.size > LIMITS.maxTextBytes) throw new Error("Максимальный размер файла — 200 МБ");
    const hash = await hashFile(source, () => this.cancelled);
    const result = await readTableFile(file, {
      ...options,
      cancelled: () => this.cancelled,
      progress: this.progress,
    });
    if (this.cancelled) throw new Error("Операция отменена");
    if (!result.sheets.some((s) => s.rows.length))
      throw new Error("В книге нет строк данных");
    const afterHash = await hashFile(source, () => this.cancelled);
    const after = await fs.stat(source);
    if (hash !== afterHash || before.size !== after.size ||
        before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs ||
        source !== await fs.realpath(file))
      throw new Error("Исходный файл изменился во время чтения. Откройте его повторно.");
    if (this.cancelled) throw new Error("Операция отменена");
    const sourceWorkingHash = fingerprint(result.sheets);
    const token = randomUUID();
    // Commit only after every fallible read: a failed open must retain existing work.
    if (this.files.size >= 3)
      this.files.delete(
        [...this.files.keys()].find((key) => key !== preserveToken)!,
      );
    this.files.set(token, {
      hash,
      sourceHash: hash,
      sourceWorkingHash,
      fileName: path.basename(file),
      source,
      sheets: result.sheets,
      format: result.format,
      encoding: result.encoding,
      delimiter: result.delimiter,
      warnings: result.warnings,
    });
    this.progress("read", 1, 1);
    return this.preview(token);
  }
  plan(p: ImportInput): {
    validation: Validation;
    records: Planned[];
    hash: string;
  } {
    const file = this.files.get(p.token);
    if (!file) throw new Error("Выберите файл повторно");
    const sheet = file.sheets.find((s) => s.name === p.sheet);
    if (!sheet) throw new Error("Лист не найден");
    const stocktakeStore = sheet.headers.indexOf(stocktakeStoreHeader);
    const stocktakeProduct = sheet.headers.indexOf(stocktakeProductHeader);
    const countSheet = stocktakeStore >= 0 || stocktakeProduct >= 0;
    const stocktakeUnit = countSheet
      ? sheet.headers.findIndex(header => stocktakeUnitHeaders.includes(normalizeHeader(header)))
      : -1;
    if (countSheet) {
      if (p.mode !== "stock") throw new Error("Для листа подсчёта выберите операцию «Остатки (инвентаризация)».");
      if (stocktakeStore < 0 || stocktakeProduct < 0 || stocktakeUnit < 0)
        throw new Error("Структура листа подсчёта изменена. Сформируйте новый лист.");
      if (!countedStockHeaders.includes(normalizeHeader(p.mapping.quantity || "")))
        throw new Error("Для листа подсчёта сопоставьте столбец фактического количества.");
      if (p.mapping.cost || p.mapping.date)
        throw new Error("Для листа подсчёта уберите сопоставление даты и себестоимости.");
    }
    const identity = {
      file: file.hash,
      sheet: p.sheet,
      mapping: p.mapping,
      mode: p.mode,
      store: p.store,
    };
    const hash = fingerprint({
      ...identity,
      policy: p.mode === "catalog" ? p.policy : undefined,
    });
    // Older versions included an irrelevant catalog policy for stock/sales jobs.
    const previousHashes =
      p.mode === "catalog"
        ? [hash, hash]
        : ["create", "update"].map((policy) =>
            fingerprint({ ...identity, policy }),
          );
    const validation: Validation = {
      creates: 0,
      updates: 0,
      errors: [],
      count: sheet.rows.length,
      duplicate: Boolean(
        this.ledger.db.one(
          "SELECT id FROM imports WHERE fingerprint IN (?,?,?)",
          hash,
          ...previousHashes,
        ),
      ),
    };
    if (p.mode !== "catalog") {
      if (!p.store) throw new Error("Выберите магазин");
      this.ledger.checkStore(p.store);
    }
    const records: Planned[] = [];
    const seen = new Set<string>();
    const barcodes = new Set<string>();
    const sold = new Map<string, number>();
    const required =
      p.mode === "catalog" ? ["sku", "name"] : ["sku", "quantity"];
    for (const field of required)
      if (!p.mapping[field] || !sheet.headers.includes(p.mapping[field]))
        throw new Error("Не сопоставлено обязательное поле: " + field);
    const missing = [...new Set(Object.values(p.mapping).filter((label) => label && !sheet.headers.includes(label)))];
    if (missing.length) throw new Error("В источнике нет столбцов: " + missing.map((label) => `«${label}»`).join(", "));
    for (let i = 0; i < sheet.rows.length; i++) {
      try {
        const row = sheet.rows[i];
        if (countSheet && row[stocktakeStore] !== p.store)
          throw new Error("Лист подсчёта относится к другой точке. Выберите точку, указанную в листе.");
        const read = (field: string) => {
          const col = sheet.headers.indexOf(p.mapping[field]);
          return col >= 0 ? (row[col]?.trim() ?? "") : "";
        };
        const sku = read("sku");
        if (!sku) throw new Error("Пустой SKU");
        if (p.mode !== "sales" && seen.has(sku))
          throw new Error("Повторный SKU");
        seen.add(sku);
        const existing = this.ledger.db.one<{ id: string }>(
          "SELECT id FROM products WHERE sku=?",
          sku,
        );
        const old = existing ? this.ledger.product(existing.id) : undefined;
        if (countSheet && old?.id !== row[stocktakeProduct])
          throw new Error("Товар в листе подсчёта изменён. Сформируйте новый лист.");
        if (countSheet && old?.unit !== row[stocktakeUnit])
          throw new Error("Единица измерения в листе подсчёта изменилась. Сформируйте новый лист.");
        if (p.mode !== "catalog" && !old)
          throw new Error("Товар отсутствует в каталоге");
        if (p.mode !== "catalog" && old && !old.active)
          throw new Error("Товар архивирован: " + old.name);
        if (p.mode === "catalog" && existing && p.policy === "create")
          throw new Error(
            "SKU уже существует; выберите подтверждённое обновление",
          );
        const barcode = read("barcode") || old?.barcode || "";
        if (
          p.mode === "catalog" &&
          barcode &&
          (barcodes.has(barcode) ||
            this.ledger.db.one(
              "SELECT id FROM products WHERE barcode=? AND id<>?",
              barcode,
              old?.id ?? "",
            ))
        )
          throw new Error("Конфликт штрихкода");
        if (barcode) barcodes.add(barcode);
        const unitText = read("unit");
        const units: Record<string, "pcs" | "kg" | "l"> = {
          pcs: "pcs",
          шт: "pcs",
          "шт.": "pcs",
          kg: "kg",
          кг: "kg",
          l: "l",
          л: "l",
        };
        const unit = unitText
          ? units[unitText.toLowerCase()]
          : (old?.unit ?? "pcs");
        if (!unit) throw new Error("Неизвестная единица измерения");
        if (p.mode !== "catalog" && unit !== old?.unit)
          throw new Error("Единица измерения не совпадает с каталогом");
        const product: ProductInput = {
          ...old,
          sku,
          name: read("name") || old?.name || "",
          barcode,
          category: read("category") || old?.category || "",
          unit,
          price: read("price") ? scaled(read("price"), 2) : (old?.price ?? 0),
          cost: read("cost") ? scaled(read("cost"), 2) : (old?.cost ?? 0),
        };
        const supplier = read("supplier");
        if (supplier) {
          const found = this.ledger.db.one<{ id: string }>(
            "SELECT id FROM suppliers WHERE name=?",
            supplier,
          );
          if (!found) throw new Error("Поставщик не найден: " + supplier);
          product.supplier = found.id;
        }
        const checked = actions.productSave.parse(product);
        if (
          old &&
          old.unit !== unit &&
          this.ledger.db.one(
            "SELECT id FROM lines WHERE product=? LIMIT 1",
            old.id,
          )
        )
          throw new Error("Нельзя менять единицу измерения товара с историей");
        if (p.mode !== "catalog" && !read("quantity"))
          throw new Error(
            "Укажите количество; нулевой остаток вводится числом 0",
          );
        const qty = read("quantity") ? scaled(read("quantity"), 3) : 0;
        if (qty > 1_000_000_000) throw new Error("Слишком большое количество");
        if (unit === "pcs" && qty % 1000)
          throw new Error("Штучный товар требует целого количества");
        if (p.mode === "sales" && qty === 0)
          throw new Error("Количество продажи должно быть положительным");
        let created: string | undefined;
        const date = read("date");
        if (date) {
          const match =
            date.match(/^(\d{2})[./](\d{2})[./](\d{4})$/) ||
            date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
          if (match) {
            const year = Number(match[1].length === 4 ? match[1] : match[3]);
            const month = Number(match[2]);
            const day = Number(match[1].length === 4 ? match[3] : match[1]);
            const d = new Date(year, month - 1, day);
            if (
              d.getFullYear() !== year ||
              d.getMonth() !== month - 1 ||
              d.getDate() !== day
            )
              throw new Error("Некорректная дата");
            created = d.toISOString();
          } else {
            if (
              !schema.iso.datetime({ offset: true }).safeParse(date).success ||
              Number.isNaN(Date.parse(date))
            )
              throw new Error(
                "Дата: ДД.ММ.ГГГГ, ГГГГ-ММ-ДД или ISO с часовым поясом",
              );
            created = new Date(date).toISOString();
          }
        }
        if (p.mode === "sales") {
          const cumulative = (sold.get(old!.id) ?? 0) + qty;
          if (cumulative > this.ledger.available(p.store!, old!.id))
            throw new Error("Недостаточно товара: " + old!.name);
          sold.set(old!.id, cumulative);
        }
        records.push({ product: checked, qty, price: checked.price, created,
          sourceRow: sheet.rowNumbers?.[i] ?? i + (sheet.headerRow ?? 1) + 1 });
        if (existing) validation.updates++;
        else validation.creates++;
      } catch (e) {
        validation.errors.push({
          row: sheet.rowNumbers?.[i] ?? i + (sheet.headerRow ?? 1) + 1,
          message: e instanceof Error ? e.message : "Ошибка строки",
        });
      }
    }
    return { validation, records, hash };
  }

  validateImport(p: ImportInput): Validation {
    return this.ledger.db.readSnapshot(() => {
      const plan = this.plan(p);
      if (p.mode === "stock") {
        this.stockReviewCache = undefined;
        if (!plan.validation.errors.length && !plan.validation.duplicate) {
          const { hash, storeName, rows } = this.reviewStock(p.store!, plan);
          this.stockReviewCache = { hash, rows };
          const stockReview: StockImportReview = {
            hash, storeName, total: rows.length,
            differences: rows.filter(row => row.difference !== 0).length,
            reserveShortages: rows.filter(row => row.counted < row.reserved).length,
            rows: rows.slice(0, STOCK_IMPORT_REVIEW_PAGE),
          };
          plan.validation.stockReview = stockReview;
        }
      }
      return plan.validation;
    });
  }

  stockReviewRows(hash: string, offset: number) {
    if (this.stockReviewCache?.hash !== hash) throw new Error(staleStockReview);
    return this.stockReviewCache.rows.slice(offset, offset + STOCK_IMPORT_REVIEW_PAGE);
  }

  private reviewStock(store: string, plan: ReturnType<ExcelEngine["plan"]>) {
    const { storeName, rows, revisions } = this.ledger.previewImportedStock(store, plan.records.map(record => ({
      product: record.product.id!, qty: record.qty, price: record.product.cost, discount: 0,
    })));
    return {
      storeName,
      hash: fingerprint({ file: plan.hash, storeName, rows, revisions }),
      rows: rows.map((row, i) => ({ ...row, sourceRow: plan.records[i].sourceRow })),
    };
  }

  private checkedImport(p: z.infer<typeof actions.excelCommit>) {
    const plan = this.plan(p);
    if (plan.validation.duplicate) throw new Error("Этот импорт уже проведён");
    if (plan.validation.errors.length) throw new Error("Исправьте ошибки перед импортом");
    if (p.mode === "stock" && p.stockReviewHash !== undefined) {
      const review = this.reviewStock(p.store!, plan);
      if (p.stockReviewHash !== review.hash) throw new Error(staleStockReview);
      if (!review.rows.some(row => row.difference)) throw new Error("Расхождений нет. Корректировка не требуется.");
    }
    return plan;
  }

  commit(p: z.infer<typeof actions.excelCommit>): string {
    return this.ledger.db.transaction(() => {
      const plan = this.checkedImport(p);
      for (const record of plan.records) {
        this.applyRecord(record, p);
      }
      this.finishImport(p, plan.hash, plan.records.length);
      return `Импортировано: ${plan.records.length}`;
    });
  }
  async commitAsync(p: z.infer<typeof actions.excelCommit>): Promise<string> {
    this.cancelled = false;
    if (p.mode === "stock" && p.stockReviewHash !== undefined) await this.assertSourceUnchanged(p.token);
    return this.ledger.db.transactionAsync(async () => {
      const plan = this.checkedImport(p);
      for (let i = 0; i < plan.records.length; i++) {
        if (this.cancelled)
          throw new Error("Операция отменена; изменения откачены");
        const record = plan.records[i];
        this.applyRecord(record, p);
        if (i % 250 === 0) {
          this.progress("import", i, plan.records.length);
          await setImmediate();
        }
      }
      if (this.cancelled)
        throw new Error("Операция отменена; изменения откачены");
      this.finishImport(p, plan.hash, plan.records.length);
      this.progress("import", plan.records.length, plan.records.length);
      return `Импортировано: ${plan.records.length}`;
    });
  }
  applyRecord(record: Planned, p: z.infer<typeof actions.excelCommit>) {
    const product =
      p.mode === "catalog"
        ? this.ledger.saveProductInside(record.product, "import " + p.id)
        : this.ledger.product(record.product.id!);
    if (p.mode !== "catalog")
      this.ledger.postInside(
        actions.post.parse({
          id: randomUUID(),
          kind: p.mode === "stock" ? "adjustment" : "sale",
          store: p.store,
          created: record.created,
          note: "Импорт " + p.id,
          lines: [
            {
              product: product.id,
              qty: record.qty,
              price: p.mode === "stock" ? record.product.cost : record.price,
            },
          ],
        }),
      );
  }
  finishImport(
    p: z.infer<typeof actions.excelCommit>,
    hash: string,
    count: number,
  ) {
    this.ledger.db.run(
      "INSERT INTO imports VALUES(?,?,?,?)",
      p.id,
      hash,
      new Date().toISOString(),
      count,
    );
    this.ledger.audit("import.commit", p.id, { mode: p.mode, count });
  }
  getSheet(token: string, name: string) {
    const file = this.files.get(token);
    const sheet = file?.sheets.find((s) => s.name === name);
    if (!file || !sheet) throw new Error("Выберите файл и лист повторно");
    return { file, sheet };
  }
  async assertSourceUnchanged(token: string) {
    const file = this.files.get(token);
    if (!file) throw new Error("Выберите файл повторно");
    if (await hashFile(file.source) !== file.sourceHash)
      throw new Error("Исходный файл изменился после открытия. Откройте его повторно или сохраните рабочие данные отдельной копией.");
  }
  updateWorkingIdentity(file: OpenFile) {
    const working = fingerprint(file.sheets);
    // Undo to original values restores import idempotency and styled source export.
    file.hash = working === file.sourceWorkingHash ? file.sourceHash : working;
  }
  preview(token: string): Preview {
    const file = this.files.get(token)!;
    return {
      token,
      fileName: file.fileName,
      format: file.format,
      encoding: file.encoding,
      delimiter: file.delimiter,
      warnings: file.warnings,
      modified: file.hash !== file.sourceHash,
      sheets: file.sheets.map((s) => ({
        ...s,
        count: s.rows.length,
        rows: s.rows.slice(0, 20),
      })),
    };
  }
  edit(p: z.infer<typeof actions.excelEdit>) {
    const { file, sheet } = this.getSheet(p.token, p.sheet);
    if (!sheet.rows[p.row] || p.column >= sheet.headers.length)
      throw new Error("Ячейка вне таблицы");
    sheet.rows[p.row][p.column] = p.value;
    this.updateWorkingIdentity(file);
    return this.preview(p.token);
  }
  append(p: z.infer<typeof actions.excelAppend>) {
    const { file, sheet } = this.getSheet(p.token, p.sheet);
    if (p.kind === "row") {
      if (sheet.rows.length >= 50000) throw new Error("Лимит строк");
      sheet.rows.push(sheet.headers.map(() => ""));
      sheet.rowNumbers?.push(
        (sheet.rowNumbers.at(-1) ?? sheet.headerRow ?? 1) + 1,
      );
    } else {
      if (
        sheet.headers.length >= 100 ||
        !p.name ||
        sheet.headers.includes(p.name)
      )
        throw new Error("Укажите уникальное название столбца");
      sheet.headers.push(p.name);
      sheet.rows.forEach((r) => r.push(""));
    }
    this.updateWorkingIdentity(file);
    return this.preview(p.token);
  }
  transform(p: z.infer<typeof actions.excelExport>) {
    const { sheet } = this.getSheet(p.token, p.sheet);
    // Номер исходной строки остаётся при ней после отбора: по нему пользователь находит ошибку в файле.
    let rows = nativeRows(sheet)
      .map((r, i) => ({
        cells: [...r],
        number: sheet.rowNumbers?.[i] ?? i + (sheet.headerRow ?? 1) + 1,
      }))
      .filter(
        ({ cells }) =>
          !p.filter ||
          cells.some((v) => normalizeHeader(cellText(v)).includes(normalizeHeader(p.filter))),
      );
    if (p.deduplicate) {
      const seen = new Set<string>();
      rows = rows.filter(({ cells }) => {
        const key = JSON.stringify(cells);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }
    if (p.pricePercent) {
      const col = sheet.headers.indexOf(p.priceColumn);
      if (col < 0) throw new Error("Выберите колонку цены");
      for (const { cells, number } of rows) {
        const text = cellText(cells[col]).trim();
        if (!text) continue; // цены нет — менять нечего
        let price: number;
        try {
          price = scaled(text, 2);
        } catch {
          throw new Error(
            `Строка ${number}: цена «${text}» не распознана. Исправьте её или уберите изменение цены`,
          );
        }
        // Число, а не текст: в XLSX по столбцу можно считать, в CSV действует выбранный десятичный знак.
        cells[col] = mulDiv(price, 100 + p.pricePercent, 100) / 100;
      }
    }
    return { headers: sheet.headers, rows: rows.map((r) => r.cells) };
  }
  combine(p: z.infer<typeof actions.excelCombine>, second: ExcelSheet) {
    const { sheet } = this.getSheet(p.token, p.sheet);
    if (p.mode === "compare") return compareSheets(sheet, second, p.keys ?? [p.key], p.preview === true, p.columnMapping);
    if (JSON.stringify(sheet.headers) !== JSON.stringify(second.headers))
      throw new Error(
        "Для объединения заголовки и порядок столбцов должны совпадать",
      );
    if (sheet.rows.length + second.rows.length > 50000) throw new Error("Лимит строк");
    return { headers: sheet.headers, rows: [...nativeRows(sheet), ...nativeRows(second)] };
  }
  /** Файл нельзя записывать поверх открытой исходной книги. */
  async assertWritable(file: string) {
    const resolved = await fs.realpath(file).catch(() => path.resolve(file));
    if (
      [...this.files.values()].some(
        (input) => input.source.toLowerCase() === resolved.toLowerCase(),
      )
    )
      throw new Error(
        "Нельзя перезаписать исходную книгу; сохраните новую копию",
      );
  }
  /**
   * Параметры записи текстовых форматов по настройкам программы: разделитель, кодировка, BOM и десятичный
   * знак. Числа получают десятичный разделитель по настройке; текст, артикулы и идентификаторы не меняются.
   * TSV всегда разделён табуляцией.
   */
  textWriteOptions(file: string) {
    return this.textWriteOptionsFor(path.extname(file));
  }
  /**
   * То же по одному расширению («.csv», «.tsv»): так main просит параметры для файла, который пишет сам
   * (загрузка из облака). Правило для TSV и десятичного знака — одно и то же для всех текстовых выгрузок.
   */
  textWriteOptionsFor(extension: string) {
    const options = { ...this.writeDefaults };
    const tsv = extension.toLowerCase() === ".tsv";
    if (tsv) delete options.delimiter;
    options.decimal = resolveDecimal(
      this.decimalSetting,
      tsv ? "\t" : (options.delimiter ?? ";"),
    );
    return options;
  }
  async write(file: string, headers: string[], rows: NativeCell[][], hiddenColumns: number[] = []) {
    await this.assertWritable(file);
    // CSV/TSV/TXT/JSON/XML/HTML/SQL: общий писатель (атомарная запись, защита от формул).
    if (path.extname(file).toLowerCase() !== ".xlsx") {
      await writeTableFile(file, headers, rows, this.textWriteOptions(file));
      return;
    }
    const book = new ExcelJS.Workbook();
    book.creator = "StoreFlow";
    const sheet = book.addWorksheet("StoreFlow");
    sheet.addRow(headers);
    sheet.addRows(rows);
    // Дата пишется датой в исходном формате ячейки, а не текстом.
    rows.forEach((row, r) =>
      row.forEach((value, c) => {
        if (value instanceof Date)
          sheet.getCell(r + 2, c + 1).numFmt = dateFormatFor(value);
      }),
    );
    sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
    sheet.getRow(1).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF205E58" },
    };
    sheet.views = [{ state: "frozen", ySplit: 1 }];
    sheet.autoFilter = { from: "A1", to: { row: 1, column: headers.length } };
    sheet.columns.forEach((c) => {
      c.width = 24;
    });
    for (const column of hiddenColumns) sheet.getColumn(column).hidden = true;
    // Strings stay strings in XLSX; no untrusted cell is converted to a formula.
    // Старые «…<uuid>.tmp» от прерванной записи этого же файла (src/core/table/stale-temps.ts).
    await removeStaleSiblingTemps(file);
    const temp = file + "." + randomUUID() + ".tmp";
    try {
      await book.xlsx.writeFile(temp);
      await replaceFile(temp, file);
    } finally {
      await fs.rm(temp, { force: true });
    }
  }
}
