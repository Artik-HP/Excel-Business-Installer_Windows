import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import {
  maxLogoBytes,
  postedKinds,
  type CompanyFields,
  type CompanyProfile,
  type DocBuild,
  type DocLang,
  type DocModel,
  type DocSource,
  type DocSourceRow,
  type JournalRow,
  type NumberedKind,
} from "../../shared/documents.js";
import type { Analysis } from "../analysis.js";
import type { Analytics } from "../analytics.js";
import type { Database } from "../database.js";
import type { Ledger } from "../ledger.js";
import type { Purchasing } from "../purchasing.js";
import type { ReportBuilder } from "../reportbuilder.js";
import { foldQuery, likePattern } from "../search-fold.js";
import {
  builderReport,
  fileName,
  manual,
  management,
  posted,
  priceList,
  priceTags,
  purchaseOrder,
  reportTable,
  type Ctx,
} from "./builders.js";
import { makeFmt } from "./format.js";
import { renderParts } from "./render.js";
import { label } from "./strings.js";

/** Префиксы номеров: латиница, чтобы номера одинаково сортировались и годились для имён файлов. */
const PREFIX: Record<NumberedKind, string> = {
  receipt: "RC",
  sale: "SL",
  return: "RR",
  writeoff: "WO",
  supplierReturn: "SR",
  adjustment: "IN",
  transfer: "TR",
  offer: "OF",
  invoice: "IV",
};
const COMPANY_COLUMNS =
  "name,legalName,taxId,address,phone,email,site,bank,account,footer,logo,updated";
/** В превью показываются первые строки: остальные есть в PDF и XLSX. */
const PREVIEW_ROWS = 200;
const PREVIEW_TAGS = 48;

/** Тип картинки по первым байтам файла; SVG не допускается (в нём могут быть скрипты). */
export function imageType(bytes: Uint8Array): string | null {
  const b = Buffer.from(bytes.subarray(0, 12));
  if (
    b
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  const head = b.subarray(0, 6).toString("latin1");
  if (head === "GIF87a" || head === "GIF89a") return "image/gif";
  if (
    b.subarray(0, 4).toString("latin1") === "RIFF" &&
    b.subarray(8, 12).toString("latin1") === "WEBP"
  )
    return "image/webp";
  return null;
}

export class Documents {
  constructor(
    private ledger: Ledger,
    private purchasing: Purchasing,
    private analytics: Analytics,
    private analysis: Analysis,
    private reports: ReportBuilder,
  ) {}
  private get db(): Database {
    return this.ledger.db;
  }

  // ---------- профиль компании ----------
  company(): CompanyProfile {
    return this.db.one<CompanyProfile>(
      `SELECT ${COMPANY_COLUMNS} FROM company_profile WHERE id=1`,
    )!;
  }
  saveCompany(input: CompanyFields): CompanyProfile {
    this.db.run(
      "UPDATE company_profile SET name=?,legalName=?,taxId=?,address=?,phone=?,email=?,site=?,bank=?,account=?,footer=?,updated=? WHERE id=1",
      input.name,
      input.legalName,
      input.taxId,
      input.address,
      input.phone,
      input.email,
      input.site,
      input.bank,
      input.account,
      input.footer,
      new Date().toISOString(),
    );
    this.ledger.audit("company.save", "company", { name: input.name });
    return this.company();
  }
  /** Логотип из выбранного пользователем файла: PNG, JPEG, GIF или WebP до 512 КБ. */
  async setLogo(file: string): Promise<CompanyProfile> {
    const stat = await fs.stat(file);
    if (!stat.isFile()) throw new Error("Выберите файл с картинкой");
    if (stat.size > maxLogoBytes)
      throw new Error("Логотип больше 512 КБ: уменьшите картинку");
    const bytes = await fs.readFile(file);
    const type = imageType(bytes);
    if (!type)
      throw new Error("Логотип должен быть картинкой PNG, JPEG, GIF или WebP");
    this.db.run(
      "UPDATE company_profile SET logo=?,updated=? WHERE id=1",
      `data:${type};base64,${bytes.toString("base64")}`,
      new Date().toISOString(),
    );
    this.ledger.audit("company.logo", "company", { type, size: stat.size });
    return this.company();
  }
  clearLogo(): CompanyProfile {
    this.db.run(
      "UPDATE company_profile SET logo='',updated=? WHERE id=1",
      new Date().toISOString(),
    );
    return this.company();
  }

  // ---------- построение ----------
  private context(lang: DocLang): Ctx {
    const currency =
      this.db.one<{ value: string }>(
        "SELECT value FROM settings WHERE key='currency'",
      )?.value ?? "UAH";
    return {
      db: this.db,
      ledger: this.ledger,
      purchasing: this.purchasing,
      analytics: this.analytics,
      analysis: this.analysis,
      reports: this.reports,
      lang,
      company: this.company(),
      fmt: makeFmt(lang, currency),
      now: new Date(),
    };
  }
  private row(id: string) {
    const row = this.db.one<JournalRow & { model: string }>(
      "SELECT id,kind,number,source,title,created,lang,status,model FROM doc_journal WHERE id=?",
      id,
    );
    if (!row) throw new Error("Документ не найден в журнале");
    return row;
  }
  private bySource(source: string) {
    return this.db.one<{ id: string }>(
      "SELECT id FROM doc_journal WHERE source=?",
      source,
    );
  }
  /** Модель из снимка журнала; у отменённого документа в сведениях стоит отметка. */
  private snapshot(id: string): { model: DocModel; ctx: Ctx } {
    const row = this.row(id);
    const model = JSON.parse(row.model) as DocModel;
    const ctx = this.context(row.lang);
    if (row.status === "cancelled")
      model.meta = [
        ...model.meta,
        {
          label: label(row.lang, "status"),
          value: label(row.lang, "po_cancelled"),
        },
      ];
    return { model, ctx };
  }

  /** Превью: длинные таблицы и ценники сокращаются, итоги остаются полными. */
  private cut(model: DocModel): DocModel {
    const note: string[] = [];
    const blocks = model.blocks.flatMap((b) => {
      if (b.type === "table" && b.table.rows.length > PREVIEW_ROWS) {
        note.push(`${PREVIEW_ROWS}|${b.table.rows.length}`);
        return [
          {
            ...b,
            table: { ...b.table, rows: b.table.rows.slice(0, PREVIEW_ROWS) },
          },
        ];
      }
      if (b.type === "tags" && b.tags.length > PREVIEW_TAGS) {
        note.push(`${PREVIEW_TAGS}|${b.tags.length}`);
        return [{ ...b, tags: b.tags.slice(0, PREVIEW_TAGS) }];
      }
      return [b];
    });
    if (!note.length) return model;
    const [n, total] = note[0].split("|");
    const text = label(model.lang, "previewCut")
      .replace("{n}", n)
      .replace("{total}", total);
    return { ...model, blocks: [...blocks, { type: "text", text }] };
  }

  private pack(model: DocModel, journalId: string | null, ctx: Ctx): DocBuild {
    const parts = renderParts(model, { logo: ctx.company.logo });
    return {
      model,
      body: parts.body,
      css: parts.css,
      pageCss: parts.pageCss,
      title: parts.title,
      name: fileName(model, ctx.now),
      journalId,
    };
  }

  /**
   * Документ для экрана или файла. Нумерованные виды до формирования строятся как черновик
   * (водяной знак, без номера); для печати в файл (final) их сначала нужно сформировать.
   */
  build(
    source: DocSource,
    lang: DocLang,
    options: { preview?: boolean; final?: boolean } = {},
  ): DocBuild {
    const needIssue = () => {
      if (options.final)
        throw new Error("Сначала сформируйте документ: нужен номер");
    };
    if (source.kind === "journal") {
      const { model, ctx } = this.snapshot(source.id);
      return this.pack(
        options.preview ? this.cut(model) : model,
        source.id,
        ctx,
      );
    }
    if (source.kind === "posted") {
      const existing = this.bySource(source.id);
      if (existing)
        return this.build({ kind: "journal", id: existing.id }, lang, options);
    }
    const ctx = this.context(lang);
    let model: DocModel;
    switch (source.kind) {
      case "posted":
        needIssue();
        model = { ...posted(ctx, source.id).model, draft: true };
        break;
      case "offer":
      case "invoice":
        needIssue();
        model = manual(ctx, source.kind, source.data);
        break;
      case "purchaseOrder":
        model = purchaseOrder(ctx, source.id);
        break;
      case "priceList":
        model = priceList(ctx, source);
        break;
      case "priceTags":
        model = priceTags(ctx, source);
        break;
      case "report":
        model = reportTable(ctx, source);
        break;
      case "builder":
        model = builderReport(ctx, source);
        break;
      case "management":
        model = management(ctx, source);
        break;
    }
    return this.pack(options.preview ? this.cut(model) : model, null, ctx);
  }

  // ---------- журнал ----------
  /** Присваивает номер и сохраняет снимок. Складской документ получает один номер навсегда. */
  create(source: DocSource, lang: DocLang): DocBuild {
    if (
      source.kind !== "posted" &&
      source.kind !== "offer" &&
      source.kind !== "invoice"
    )
      throw new Error("Этот вид документа не получает номера");
    return this.db.transaction(() => {
      if (source.kind === "posted") {
        const existing = this.bySource(source.id);
        if (existing)
          return this.build({ kind: "journal", id: existing.id }, lang);
      }
      const ctx = this.context(lang);
      const built =
        source.kind === "posted"
          ? posted(ctx, source.id)
          : {
              model: manual(ctx, source.kind, source.data),
              kind: source.kind as NumberedKind,
            };
      const number = this.ledger.nextNumber(
        `doc-${built.kind}`,
        PREFIX[built.kind],
        ctx.now,
      );
      const model: DocModel = { ...built.model, number, draft: false };
      const id = randomUUID();
      this.db.run(
        "INSERT INTO doc_journal(id,kind,number,source,title,created,lang,status,model) VALUES(?,?,?,?,?,?,?,'issued',?)",
        id,
        built.kind,
        number,
        source.kind === "posted" ? source.id : null,
        model.title,
        ctx.now.toISOString(),
        lang,
        JSON.stringify(model),
      );
      this.ledger.audit("document.issue", id, {
        kind: built.kind,
        number,
        source: source.kind === "posted" ? source.id : null,
      });
      return this.build({ kind: "journal", id }, lang);
    });
  }
  journal(filter: { kind?: NumberedKind; status?: JournalRow["status"]; search?: string; limit: number }): JournalRow[] {
    const search = foldQuery(filter.search ?? "");
    const pattern = likePattern(search);
    return this.db.all<JournalRow>(
      `SELECT id,kind,number,title,created,status,lang,source FROM doc_journal
       WHERE (? IS NULL OR kind=?) AND (? IS NULL OR status=?)
         AND (? = '' OR storeflow_fold(number) LIKE ? ESCAPE '\\' OR storeflow_fold(title) LIKE ? ESCAPE '\\')
       ORDER BY created DESC,number DESC LIMIT ?`,
      filter.kind ?? null,
      filter.kind ?? null,
      filter.status ?? null,
      filter.status ?? null,
      search,
      pattern,
      pattern,
      filter.limit,
    );
  }
  /** Складские документы с отметкой, сформирована ли по ним накладная или акт. */
  sources(filter: {
    kind?: DocSourceRow["kind"];
    limit: number;
  }): DocSourceRow[] {
    return this.db.all<DocSourceRow>(
      `SELECT d.id,d.kind,d.created,d.store,s.name storeName,t.name targetName,d.total,d.cost,j.number number FROM documents d JOIN stores s ON s.id=d.store LEFT JOIN stores t ON t.id=d.target LEFT JOIN doc_journal j ON j.source=d.id WHERE d.kind IN (${postedKinds.map(() => "?").join(",")}) AND (? IS NULL OR d.kind=?) ORDER BY d.created DESC,d.id LIMIT ?`,
      ...postedKinds,
      filter.kind ?? null,
      filter.kind ?? null,
      filter.limit,
    );
  }
  cancel(id: string): JournalRow[] {
    const row = this.row(id);
    if (row.status === "cancelled") throw new Error("Документ уже отменён");
    this.db.run("UPDATE doc_journal SET status='cancelled' WHERE id=?", id);
    this.ledger.audit("document.cancel", id, { number: row.number });
    return this.journal({ limit: 200 });
  }
}
