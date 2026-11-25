import { HelpButton } from "./HoverHelp";
import { GuidedInput, GuidedTextarea } from "./guidance";
import { useState } from "react";
import { Workbook } from "./Workbook";
import { TradeWorkspace } from "./TradeWorkspace";
import { FormulaWorkspace } from "./FormulaWorkspace";
import { DataTools } from "./DataTools";
import type { Preview, Validation, Mapping } from "../shared/contracts";
import {
  countedStockHeaders, stocktakeStoreHeader, STOCK_IMPORT_REVIEW_PAGE,
  type StockImportReview, type StockImportReviewRow,
} from "../shared/stock";
import type { Key } from "./i18n";
import { useUI, Table, Field, Modal, localizedMessage } from "./ui";
// Same dictionary as the engine; these are suggestions, never implicit writes.
import { normalizeHeader } from "../core/numbers";
const labels: Record<string, string[]> = {
  sku: ["sku", "артикул", "код"],
  name: ["название", "наименование", "назва", "найменування"],
  price: ["цена", "ціна", "розничная цена"],
  cost: ["закупочная цена", "закупівельна ціна"],
  quantity: ["количество", "кількість", "остаток", "залишок", "quantity"],
  barcode: ["штрихкод"],
  category: ["категория", "категорія"],
  unit: ["единица", "одиниця"],
  supplier: ["поставщик", "постачальник"],
  date: ["дата", "date"],
};
const quantityHeader = (headers: string[], mode: string) =>
  (mode === "stock" ? headers.find(h => countedStockHeaders.includes(normalizeHeader(h))) : undefined) ??
  headers.find(h => labels.quantity.includes(normalizeHeader(h))) ?? "";

function StockImportReviewTable({ review }: { review: StockImportReview }) {
  const { t, act, busy, quantity, money } = useUI();
  const [page, setPage] = useState({ offset: 0, rows: review.rows });
  async function load(offset: number) {
    const rows = offset === 0 ? review.rows : await act<StockImportReviewRow[]>("excelStockReviewRows", { hash: review.hash, offset });
    setPage({ offset, rows });
  }
  return <div>
    <h3>{t("stImportReview")} · {review.storeName}</h3>
    <p role="status">{t(review.differences ? "stImportReviewInstruction" : "stCountMatches")}</p>
    <p>{t("stImportDifferences")}: {review.differences} / {review.total} · {t("stImportReserveShortages")}: {review.reserveShortages}</p>
    {review.rows.length > 0 && <Table
      headers={["#", t("products"), t("stCountOnHand"), t("stCounted"), t("stCountDifference"), t("stCountValueChange"), t("stReserved")]}
      rows={page.rows.map(row => {
        const withUnit = (value: number) => quantity(value) + " " + t(row.unit);
        return [row.sourceRow, `${row.sku} · ${row.name}`, withUnit(row.onHand), withUnit(row.counted),
          (row.difference > 0 ? "+" : "") + withUnit(row.difference),
          (row.valueChange > 0 ? "+" : "") + money(row.valueChange),
          <span>{withUnit(row.reserved)}{row.reserved > row.counted && <span className="error-text"> · {t("stCountReserveShortage")}</span>}</span>,
        ];
      })}
    />}
    {review.total > STOCK_IMPORT_REVIEW_PAGE && <div className="toolbar">
      <button data-help-id="Excel.024" type="button" disabled={busy || page.offset === 0}
        onClick={() => void load(page.offset - STOCK_IMPORT_REVIEW_PAGE).catch(() => {})}>{t("btPrevious")}</button>
      <span role="status">{t("stCountShown")}: {page.offset + 1}–{page.offset + page.rows.length} / {review.total}</span>
      <button data-help-id="Excel.025" type="button" disabled={busy || page.offset + page.rows.length >= review.total}
        onClick={() => void load(page.offset + STOCK_IMPORT_REVIEW_PAGE).catch(() => {})}>{t("btNext")}</button>
    </div>}
  </div>;
}

export function ExcelPage({ store }: { store: string }) {
  const [trading, setTrading] = useState(false);
  const [formulas, setFormulas] = useState(false);
  const { t, act, data, busy, confirm } = useUI();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [sheetName, setSheet] = useState("");
  const [mapping, setMapping] = useState<Mapping>({});
  const [checked, setChecked] = useState<{ signature: string; validation: Validation } | null>(null);
  const [mode, setMode] = useState("catalog");
  const [policy, setPolicy] = useState("create");
  const [message, setMessage] = useState("");
  const [template, setTemplate] = useState("");
  const [scratch, setScratch] = useState(false);
  const [headers, setHeaders] = useState("SKU\tНазвание\tЦена");
  const [rows, setRows] = useState("");
  const [editor, setEditor] = useState(false);
  const [tools, setTools] = useState(false);
  const [encoding, setEncoding] = useState("auto");
  const [delimiter, setDelimiter] = useState("auto");
  const sheet = preview?.sheets.find((s) => s.name === sheetName);
  const missingHeaders = [...new Set(Object.values(mapping).filter((label) => label && !sheet?.headers.includes(label)))];
  const textual = ["csv", "tsv", "txt", "json", "xml", "html", "sql"].includes(
    preview?.format ?? "",
  );
  function show(p: Preview) {
    setPreview(p);
    chooseSheet(p, p.sheets[0].name);
    setMessage("");
  }
  function chooseSheet(p: Preview, name: string) {
    setSheet(name);
    const s = p.sheets.find((s) => s.name === name)!;
    const nextMode = s.headers.includes(stocktakeStoreHeader) ? "stock" : mode;
    if (mode !== nextMode) setMode(nextMode);
    setMapping(
      Object.fromEntries(
        Object.entries(labels).map(([k, names]) => [
          k,
          k === "quantity" ? quantityHeader(s.headers, nextMode) : s.headers.find((h) => names.includes(normalizeHeader(h))) ?? "",
        ]),
      ),
    );
    setChecked(null);
  }
  async function open() {
    const p = await act<Preview | null>("excelOpen");
    if (p) {
      show(p);
      setEncoding("auto");
      setDelimiter("auto");
    }
  }
  async function reread() {
    if (!preview) return;
    show(
      await act<Preview>("excelReopen", {
        token: preview.token,
        encoding,
        delimiter,
      }),
    );
  }
  // Перетащенный файл: путь выдаёт браузерный слой Electron, проверяет main.
  async function openDropped(file: File) {
    const p = await act<Preview | null>("excelOpenPath", {
      path: window.storeflow.pathForFile(file),
    });
    if (p) {
      show(p);
      setEncoding("auto");
      setDelimiter("auto");
    }
  }
  const input = {
    token: preview?.token,
    sheet: sheetName,
    mapping,
    mode,
    policy,
    store: store || undefined,
  };
  const signature = JSON.stringify(input);
  const validation = checked?.signature === signature ? checked.validation : null;
  const review = validation?.stockReview;
  const stockMode = mode === "stock";
  const importDisabled = !!validation?.errors.length || !!validation?.duplicate || (stockMode && !review?.differences);

  async function validateImport() {
    setChecked(null);
    const result = await act<Validation>("excelValidate", input);
    setChecked({ signature, validation: result });
  }
  async function commitImport() {
    if (importDisabled || !validation) return;
    const confirmation = review ? t("stImportConfirm").replace("{count}", String(review.differences))
      .replace("{store}", () => review.storeName) : t("commit");
    if (!(await confirm(confirmation))) return;
    try {
      const result = await act<string>("excelCommit", { ...input, id: crypto.randomUUID(), stockReviewHash: review?.hash });
      setMessage(result);
      setChecked(null);
    } catch (error) {
      if (stockMode) setChecked(null);
      throw error;
    }
  }
  return (
    <div
      className="drop-area"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const file = e.dataTransfer.files[0];
        if (file && !busy) void openDropped(file).catch(() => {});
      }}
    >
      <div className="toolbar">
        <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Excel.001"
          className="primary"
          onClick={() => {
            void open().catch(() => {});
          }}
          disabled={busy}
        >
          {t("openExcel")}
        </HelpButton>
        <button data-help-id="Excel.002" onClick={() => setScratch(true)}>{t("newWorkbook")}</button>
        <button data-help-id="Excel.003" onClick={() => setTrading(true)}>{t("tradeTitle")}</button>
        <button data-help-id="Excel.004" onClick={() => setFormulas(true)}>{t("fxTitle")}</button>
      </div>
      <div className="steps">
        {(
          ["preview", "mapping", "validation", "confirm", "result"] as const
        ).map((k, i) => (
          <span
            key={k}
            className={
              (i === 0 && preview) ||
              (i === 1 && preview) ||
              (i === 2 && validation) ||
              (i === 4 && message)
                ? "done"
                : ""
            }
          >
            {i + 1}. {t(k)}
          </span>
        ))}
      </div>
      {preview && sheet ? (
        <>
          <section className="panel">
            <div className="toolbar">
              <button data-help-id="Excel.005" onClick={() => setEditor(true)}>
                {t("editWorkbook")}
              </button>
              <button data-help-id="Excel.006" onClick={() => setTools(true)}>{t("dataTools")}</button>
            </div>
            <div className="panel-heading">
              <h2>{preview.fileName}</h2>
              <span>
                {sheet.count} {t("rows")}
              </span>
            </div>
            {preview.format && (
              <p className="footnote" data-testid="file-info">
                {t("fileFormat")}: {preview.format.toUpperCase()}
                {preview.encoding &&
                  ` · ${t("fileEncoding")}: ${preview.encoding}`}
                {preview.delimiter &&
                  ` · ${t("fileDelimiter")}: ${preview.delimiter === "\t" ? t("tabChar") : preview.delimiter}`}
              </p>
            )}
            {!!preview.warnings?.length && (
              <details className="notice">
                <summary data-help-id="Excel.007">
                  {t("previewWarnings")} ({preview.warnings.length})
                </summary>
                <ul>
                  {preview.warnings.slice(0, 20).map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </details>
            )}
            {textual && (
              <div className="toolbar">
                <Field label={t("fileEncoding")}>
                  <select data-help-id="Excel.008"
                    value={encoding}
                    onChange={(e) => setEncoding(e.target.value)}
                  >
                    <option value="auto">{t("autoDetect")}</option>
                    {[
                      "utf-8",
                      "windows-1251",
                      "utf-16le",
                      "utf-16be",
                      "ibm866",
                      "koi8-u",
                    ].map((e) => (
                      <option key={e} value={e}>
                        {e}
                      </option>
                    ))}
                  </select>
                </Field>
                {["csv", "tsv", "txt"].includes(preview.format ?? "") && (
                  <Field label={t("fileDelimiter")}>
                    <select data-help-id="Excel.009"
                      value={delimiter}
                      onChange={(e) => setDelimiter(e.target.value)}
                    >
                      <option value="auto">{t("autoDetect")}</option>
                      <option value=";">{t("semicolon")}</option>
                      <option value=",">{t("comma")}</option>
                      <option value={"\t"}>{t("tabChar")}</option>
                      <option value="|">{t("pipe")}</option>
                    </select>
                  </Field>
                )}
                <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Excel.010"
                  disabled={busy}
                  onClick={() => {
                    void reread().catch(() => {});
                  }}
                >
                  {t("reread")}
                </HelpButton>
              </div>
            )}
            <div className="form-grid">
              <Field label={t("sheet")}>
                <select data-help-id="Excel.011"
                  value={sheetName}
                  onChange={(e) => chooseSheet(preview, e.target.value)}
                >
                  {preview.sheets.map((s) => (
                    <option key={s.name}>{s.name}</option>
                  ))}
                </select>
              </Field>
              <Field label={t("operation")}>
                <select data-help-id="Excel.012"
                  value={mode}
                  onChange={(e) => {
                    setMode(e.target.value);
                    if (e.target.value === "stock") {
                      const counted = sheet.headers.find(h => countedStockHeaders.includes(normalizeHeader(h)));
                      if (counted) setMapping(current => ({ ...current, quantity: counted }));
                    } else if (countedStockHeaders.includes(normalizeHeader(mapping.quantity ?? ""))) {
                      setMapping(current => ({ ...current, quantity: quantityHeader(sheet.headers, e.target.value) }));
                    }
                    setChecked(null);
                  }}
                >
                  <option value="catalog">{t("catalog")}</option>
                  <option value="stock">{t("stockImport")}</option>
                  <option value="sales">{t("salesImport")}</option>
                </select>
              </Field>
              <Field label={t("status")}>
                <select data-help-id="Excel.013"
                  value={policy}
                  onChange={(e) => {
                    setPolicy(e.target.value);
                    setChecked(null);
                  }}
                >
                  <option value="create">{t("createOnly")}</option>
                  <option value="update">{t("updateConfirmed")}</option>
                </select>
              </Field>
              <Field label={t("template")}>
                <select data-help-id="Excel.014"
                  defaultValue=""
                  onChange={(e) => {
                    const temp = data.templates.find(
                      (s) => s.name === e.target.value,
                    );
                    if (temp) {
                      setMapping(JSON.parse(temp.mapping));
                      setChecked(null);
                    }
                  }}
                >
                  <option value="">—</option>
                  {data.templates.map((s) => (
                    <option key={s.name}>{s.name}</option>
                  ))}
                </select>
              </Field>
            </div>
            <Table headers={sheet.headers} rows={sheet.rows} />
          </section>
          <section className="panel">
            <h2>{t("mapping")}</h2>
            {missingHeaders.length > 0 && <p role="alert" className="error-text">
              {t("tfMappingMissingHeaders").replace("{names}", missingHeaders.join(", "))}
            </p>}
            <div className="mapping-grid">
              {Object.keys(labels).map((k) => (
                <Field key={k} label={t(k as Key)}>
                  <select data-help-id="Excel.015"
                    value={mapping[k] ?? ""}
                    onChange={(e) => {
                      setMapping({ ...mapping, [k]: e.target.value });
                      setChecked(null);
                    }}
                  >
                    <option value="">—</option>
                    {missingHeaders.includes(mapping[k]) && <option value={mapping[k]} disabled>{mapping[k]}</option>}
                    {sheet.headers.map((h) => (
                      <option key={h}>{h}</option>
                    ))}
                  </select>
                </Field>
              ))}
            </div>
            <div className="toolbar">
              <GuidedInput data-help-id="Excel.016"
                aria-label={t("template")}
                placeholder={t("template")}
                value={template}
                onChange={(e) => setTemplate(e.target.value)}
              />
              <HelpButton data-help-disabled-reason={(!template) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : (busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Excel.017"
                disabled={!template || busy || missingHeaders.length > 0}
                onClick={() => {
                  void act("templateSave", { name: template, mapping }).catch(
                    () => {},
                  );
                }}
              >
                {t("saveTemplate")}
              </HelpButton>
              <HelpButton data-help-disabled-reason={(busy) ? t("loading") : ""} data-help-id="Excel.018"
                data-help-key={stockMode ? "stImportReview" : "validate"}
                className="primary"
                disabled={busy || missingHeaders.length > 0}
                onClick={() => void validateImport().catch(() => {})}
              >
                {t("validate")}
              </HelpButton>
            </div>
            {stockMode && <p className="footnote">{t("stImportReviewInstruction")}</p>}
          </section>
          {validation && (
            <section className="panel">
              <h2>{t("validation")}</h2>
              <p>
                {t("creates")}: {validation.creates} · {t("updates")}:{" "}
                {validation.updates} · {t("errors")}: {validation.errors.length}
              </p>
              {validation.duplicate && (
                <p className="error-text">{t("duplicate")}</p>
              )}
              {validation.errors.length ? (
                <Table
                  headers={["#", t("errors")]}
                  rows={validation.errors
                    .slice(0, 100)
                    .map((r) => [r.row, localizedMessage(r.message)])}
                />
              ) : (
                <p>{t("noErrors")}</p>
              )}
              {review && <StockImportReviewTable key={review.hash} review={review} />}
              <div className="toolbar">
                {!!validation.errors.length && (
                  <button data-help-id="Excel.019"
                    onClick={() => {
                      void act("excelSave", {
                        headers: ["#", t("errors")],
                        rows: validation.errors.map((r) => [
                          String(r.row),
                          r.message,
                        ]),
                      }).catch(() => {});
                    }}
                  >
                    {t("export")}
                  </button>
                )}
                <HelpButton data-help-disabled-reason={busy ? t("loading") : review && !review.differences ? t("stCountMatches") : importDisabled ? t("validate") : ""} data-help-id="Excel.020"
                  data-help-key={stockMode ? "stImportApply" : "commit"}
                  className="primary"
                  disabled={busy || importDisabled}
                  onClick={() => void commitImport().catch(() => {})}
                >
                  {t(stockMode ? "stImportApply" : "commit")}
                </HelpButton>
              </div>
            </section>
          )}
        </>
      ) : (
        <div className="empty">
          <div className="empty-icon">▤</div>
          <h2>{t("openExcel")}</h2>
          <p>{t("openLimits")}</p>
          <p>{t("dropHint")}</p>
        </div>
      )}
      {message && <div className="notice">{message}</div>}
      <section className="panel">
        <h2>{t("history")}</h2>
        <Table
          headers={[t("date"), t("operation"), t("quantity")]}
          rows={data.imports.map((i) => [
            new Date(i.created).toLocaleString(),
            i.id.slice(0, 8),
            i.count,
          ])}
        />
      </section>
      {tools && preview && (
        <DataTools
          preview={preview}
          sheet={sheetName}
          change={(p) => {
            setPreview(p);
            setChecked(null);
          }}
          close={() => setTools(false)}
        />
      )}
      {editor && preview && (
        <Workbook
          preview={preview}
          sheet={sheetName}
          change={(p, nextSheet) => {
            setPreview(p);
            if (nextSheet) chooseSheet(p, nextSheet);
            setChecked(null);
          }}
          close={() => setEditor(false)}
        />
      )}{" "}
      {trading && <TradeWorkspace close={() => setTrading(false)} />}
      {formulas && <FormulaWorkspace preview={preview} sheet={sheetName} close={() => setFormulas(false)} />}
      {scratch && (
        <Modal title={t("newWorkbook")} close={() => setScratch(false)}>
          <Field label={t("headers")}>
            <GuidedTextarea data-help-id="Excel.021"
              value={headers}
              onChange={(e) => setHeaders(e.target.value)}
            />
          </Field>
          <Field label={t("dataRows")}>
            <GuidedTextarea data-help-id="Excel.022"
              rows={10}
              value={rows}
              onChange={(e) => setRows(e.target.value)}
            />
          </Field>
          <div className="modal-actions">
            <button data-help-id="Excel.023"
              className="primary"
              onClick={() => {
                void act("excelSave", {
                  headers: headers.split("\t"),
                  rows: rows
                    .split("\n")
                    .filter(Boolean)
                    .map((r) => r.split("\t")),
                })
                  .then(() => setScratch(false))
                  .catch(() => {});
              }}
            >
              {t("save")}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
