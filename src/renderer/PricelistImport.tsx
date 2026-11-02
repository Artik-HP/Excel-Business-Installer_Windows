import { HelpButton } from "./HoverHelp";
import { GuidedInput } from "./guidance";
import { useEffect, useState, type ReactNode } from "react";
import type { Preview, Product } from "../shared/contracts";
import {
  pricelistTabs,
  priceCurrencies,
  type PricelistMapping,
  type PricelistPage,
  type PricelistProfile,
  type PricelistRow,
  type PricelistRun,
  type PricelistSummary,
  type PricelistTab,
} from "../shared/pricelist";
import { scaled } from "../core/numbers";
import { autoMapping } from "../core/table/aliases";
import type { Key } from "./i18n";
import { Field, Modal, Table, useUI, errorText, localizedMessage } from "./ui";

// Импорт прайс-листа: файл → сопоставление столбцов → анализ → проверка → применение.
const swallow = () => {};
const emptyMapping: PricelistMapping = {
  code: "",
  barcode: "",
  name: "",
  price: "",
  currency: "",
  moq: "",
  pack: "",
};
export const fmtRate = (rate: number) =>
  (rate / 1_000_000).toLocaleString(
    document.documentElement.lang || undefined,
    {
      maximumFractionDigits: 6,
    },
  );

const mappingFields: [keyof PricelistMapping, Key][] = [
  ["code", "plColCode"],
  ["barcode", "plColBarcode"],
  ["name", "plColName"],
  ["price", "plColPrice"],
  ["currency", "plColCurrency"],
  ["moq", "plColMoq"],
  ["pack", "plColPack"],
];

export function ImportTab({
  onApplied,
}: {
  onApplied: (run: PricelistRun) => void;
}) {
  const { t, act, busy, confirm, data, money, quantity } = useUI();
  const suppliers = data.suppliers.filter((s) => s.active);
  const [supplier, setSupplier] = useState(suppliers[0]?.id ?? "");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [sheet, setSheet] = useState("");
  const [map, setMap] = useState<PricelistMapping>(emptyMapping);
  const [profileUsed, setProfileUsed] = useState(false);
  const [currency, setCurrency] = useState("");
  const [rateDate, setRateDate] = useState("");
  const [rate, setRate] = useState("");
  const [suspicious, setSuspicious] = useState("30");
  const [costMode, setCostMode] = useState("primary");
  const [recalc, setRecalc] = useState(false);
  const [createNew, setCreateNew] = useState(false);
  const [newCategory, setNewCategory] = useState("");
  const [summary, setSummary] = useState<PricelistSummary | null>(null);
  const [tab, setTab] = useState<PricelistTab>("changes");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(100);
  const [page, setPage] = useState<PricelistPage | null>(null);
  const [picking, setPicking] = useState<number | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!supplier && suppliers[0]) setSupplier(suppliers[0].id);
  }, [suppliers.length]);
  const fail = (e: unknown) =>
    setError(errorText(e));
  const headers = preview?.sheets.find((s) => s.name === sheet)?.headers ?? [];

  /** Сопоставление: сохранённое у поставщика (если столбцы на месте), иначе по заголовкам. */
  async function guess(sheetHeaders: string[], forSupplier = supplier) {
    const profile = await act<PricelistProfile>("pricelistProfile", {
      supplier: forSupplier,
    }).catch(() => null);
    const fits =
      profile &&
      (Object.values(profile.mapping) as string[]).every(
        (h) => !h || sheetHeaders.includes(h),
      );
    if (profile && fits) {
      setMap(profile.mapping);
      setCurrency(profile.options.currency);
      setSuspicious(String(profile.options.suspiciousPercent));
      setCostMode(profile.options.costMode);
      setRecalc(profile.options.recalcRetail);
      setCreateNew(profile.options.createNew);
      setNewCategory(profile.options.newCategory);
      setProfileUsed(true);
      return;
    }
    const auto = autoMapping(sheetHeaders);
    setMap({
      ...emptyMapping,
      code: auto.sku,
      barcode: auto.barcode,
      name: auto.name,
      price: auto.price || auto.cost,
    });
    setProfileUsed(false);
  }
  async function chooseFile() {
    setError("");
    const p = await act<Preview | null>("excelOpen", {});
    if (!p) return;
    setPreview(p);
    setSheet(p.sheets[0].name);
    setSummary(null);
    setPage(null);
    await guess(p.sheets[0].headers);
  }
  async function analyze() {
    if (!preview) return;
    setError("");
    if (summary) void act("pricelistClose", { id: summary.id }).catch(swallow);
    const result = await act<PricelistPage>("pricelistAnalyze", {
      supplier,
      token: preview.token,
      sheet,
      mapping: map,
      options: {
        currency,
        rateDate: rateDate || undefined,
        rate: rate.trim() ? scaled(rate, 6) : undefined,
        suspiciousPercent: Number(suspicious || 30),
        costMode,
        recalcRetail: recalc,
        createNew,
        newCategory,
      },
    });
    setSummary(result.summary);
    setTab("changes");
    setLimit(100);
    setPage(result);
  }
  const reload = (id = summary?.id) => {
    if (!id) return;
    void act<PricelistPage>("pricelistRows", { id, tab, search, limit })
      .then((p) => {
        setPage(p);
        setSummary(p.summary);
      })
      .catch(fail);
  };
  useEffect(() => reload(), [summary?.id, tab, search, limit]);
  const decide = (
    rows: { row: number; decision?: string; product?: string | null }[],
  ) =>
    void act("pricelistDecide", { id: summary!.id, rows })
      .then(() => reload())
      .catch(fail);
  async function apply() {
    if (!summary || !(await confirm(t("plApplyConfirm")))) return;
    const run = await act<PricelistRun>("pricelistApply", {
      id: summary.id,
      confirm: true,
      saveProfile: true,
    });
    setSummary(null);
    setPage(null);
    onApplied(run);
  }
  const productCell = (r: PricelistRow) =>
    r.product ? `${r.product.sku} · ${r.product.name}` : "—";
  const priceCell = (r: PricelistRow) =>
    r.price === null ? r.rawPrice || "—" : money(r.price);
  const changeCell = (r: PricelistRow) => (
    <span key="c" className="badges">
      {r.changePercent !== null && (
        <span
          className={"badge " + (r.flags.includes("suspicious") ? "amber" : "")}
        >
          {r.changePercent > 0 ? "+" : ""}
          {quantity(Math.round(r.changePercent * 1000))}%
        </span>
      )}
      {r.flags
        .filter((f) => f === "suspicious" || f === "first" || f === "archived")
        .map((f) => (
          <span key={f} className="badge amber">
            {t(`plFlag_${f}` as Key)}
          </span>
        ))}
    </span>
  );
  const candidates = (r: PricelistRow) => (
    <span key="p" className="pick">
      <select data-help-id="PricelistImport.001"
        aria-label={`${t("plPick")} ${r.row}`}
        value={r.product?.id ?? ""}
        onChange={(e) =>
          decide([{ row: r.row, product: e.target.value || null }])
        }
      >
        <option value="">—</option>
        {r.product && !r.candidates.some((c) => c.id === r.product!.id) && (
          <option value={r.product.id}>{productCell(r)}</option>
        )}
        {r.candidates.map((c) => (
          <option key={c.id} value={c.id}>
            {c.sku} · {c.name} ({Math.round(c.score * 100)}%)
          </option>
        ))}
      </select>
      <button data-help-id="PricelistImport.002" type="button" onClick={() => setPicking(r.row)}>
        {t("plPickFind")}
      </button>
    </span>
  );
  const tick = (r: PricelistRow, on: "apply" | "create", enabled: boolean) => (
    <GuidedInput data-help-disabled-reason={(!enabled) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="PricelistImport.003"
      key="t"
      type="checkbox"
      aria-label={`${t(on === "apply" ? "plApplyRow" : "plCreateRow")} ${r.row}`}
      disabled={!enabled}
      checked={r.decision === on}
      onChange={(e) =>
        decide([{ row: r.row, decision: e.target.checked ? on : "skip" }])
      }
    />
  );
  const status = (r: PricelistRow) => (
    <span
      key="s"
      data-help-status={r.status} data-help-status-topic="pricelist" tabIndex={0} className={"badge " + (r.status === "exact" ? "green" : "amber")}
    >
      {t(`plStatus_${r.status}` as Key)}
    </span>
  );
  const view: Record<
    PricelistTab,
    { head: string[]; row: (r: PricelistRow) => ReactNode[] }
  > = {
    changes: {
      head: [
        "",
        t("plRow"),
        t("plCode"),
        t("plName"),
        t("plProduct"),
        t("plOld"),
        t("plNew"),
        t("plChange"),
        t("plRetail"),
        t("plNote"),
      ],
      row: (r) => [
        tick(r, "apply", !!r.product && !r.flags.includes("archived")),
        r.row,
        <code key="k">{r.code}</code>,
        r.name,
        productCell(r),
        r.oldPrice === null ? "—" : money(r.oldPrice),
        priceCell(r),
        changeCell(r),
        r.retail ? `${money(r.retail.old)} → ${money(r.retail.next)}` : "—",
        r.message,
      ],
    },
    review: {
      head: [
        "",
        t("plRow"),
        t("plCode"),
        t("plName"),
        t("plNew"),
        t("plProduct"),
        t("plNote"),
      ],
      row: (r) => [
        tick(r, "apply", !!r.product),
        r.row,
        <code key="k">{r.code}</code>,
        r.name,
        priceCell(r),
        candidates(r),
        <span key="n">
          {status(r)} {r.message && localizedMessage(r.message)}
        </span>,
      ],
    },
    new: {
      head: [
        "",
        t("plRow"),
        t("plCode"),
        t("plName"),
        t("plNew"),
        t("plProduct"),
        t("plNote"),
      ],
      row: (r) => [
        tick(
          r,
          "create",
          !!summary?.options.createNew && !!r.name && !!(r.code || r.barcode),
        ),
        r.row,
        <code key="k">{r.code}</code>,
        r.name,
        priceCell(r),
        candidates(r),
        r.message,
      ],
    },
    unchanged: {
      head: [t("plRow"), t("plCode"), t("plName"), t("plProduct"), t("plNew")],
      row: (r) => [
        r.row,
        <code key="k">{r.code}</code>,
        r.name,
        productCell(r),
        priceCell(r),
      ],
    },
    errors: {
      head: [
        t("plRow"),
        t("plCode"),
        t("plName"),
        t("plRawPrice"),
        t("plProduct"),
        t("plNote"),
      ],
      row: (r) => [
        r.row,
        <code key="k">{r.code}</code>,
        r.name,
        r.rawPrice || "—",
        status(r),
        r.message,
      ],
    },
    missing: {
      head: [t("plCode"), t("plProduct"), t("plOld")],
      row: (r) => [
        <code key="k">{r.code}</code>,
        productCell(r),
        r.oldPrice === null ? "—" : money(r.oldPrice),
      ],
    },
  };
  const totals = summary?.totals;
  const chips: [Key, number][] = totals
    ? [
        ["plTotChanged", totals.changed],
        ["plTotUnchanged", totals.unchanged],
        ["plTotReview", totals.review],
        ["plTotNew", totals.new],
        ["plTotErrors", totals.errors],
        ["plTotMissing", totals.missing],
        ["plTotSuspicious", totals.suspicious],
        ["plTotSelected", totals.selected],
      ]
    : [];
  const tabCount = (k: PricelistTab) =>
    !totals
      ? 0
      : k === "changes"
        ? totals.changed
        : k === "unchanged"
          ? totals.unchanged
          : k === "review"
            ? totals.review
            : k === "errors"
              ? totals.errors
              : k === "missing"
                ? totals.missing
                : totals.new;
  return (
    <>
      <section className="panel">
        <p className="footnote">{t("plHint")}</p>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <div className="toolbar">
          <Field label={t("supplier")}>
            <select data-help-id="PricelistImport.004"
              value={supplier}
              onChange={(e) => {
                setSupplier(e.target.value);
                setSummary(null);
                setPage(null);
                if (preview) void guess(headers, e.target.value);
              }}
            >
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!supplier) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="PricelistImport.005"
            className="primary"
            disabled={busy || !supplier}
            onClick={() => void chooseFile().catch(fail)}
          >
            {t("plChooseFile")}
          </HelpButton>
          {preview && <span>{preview.fileName}</span>}
        </div>
        {preview && (
          <>
            {profileUsed && <p className="notice">{t("plProfileLoaded")}</p>}
            <div className="form-grid">
              {preview.sheets.length > 1 && (
                <Field label={t("tfSheet")}>
                  <select data-help-id="PricelistImport.006"
                    value={sheet}
                    onChange={(e) => {
                      setSheet(e.target.value);
                      void guess(
                        preview.sheets.find((s) => s.name === e.target.value)
                          ?.headers ?? [],
                      );
                    }}
                  >
                    {preview.sheets.map((s) => (
                      <option key={s.name}>{s.name}</option>
                    ))}
                  </select>
                </Field>
              )}
              {mappingFields.map(([key, label]) => (
                <Field key={key} label={t(label)}>
                  <select data-help-key={label} data-help-id="PricelistImport.007"
                    value={map[key]}
                    onChange={(e) =>
                      setMap((m) => ({ ...m, [key]: e.target.value }))
                    }
                  >
                    <option value="">—</option>
                    {headers.map((h) => (
                      <option key={h}>{h}</option>
                    ))}
                  </select>
                </Field>
              ))}
              <Field label={t("plCurrency")}>
                <select data-help-id="PricelistImport.008"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                >
                  <option value="">{t("plCurrencyAuto")}</option>
                  {priceCurrencies.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
              <Field label={t("plRateDate")}>
                <GuidedInput data-help-id="PricelistImport.009"
                  type="date"
                  value={rateDate}
                  onChange={(e) => setRateDate(e.target.value)}
                />
              </Field>
              <Field label={t("plRateManual")}>
                <GuidedInput data-help-id="PricelistImport.010"
                  inputMode="decimal"
                  value={rate}
                  onChange={(e) => setRate(e.target.value)}
                />
              </Field>
              <Field label={t("plSuspicious")}>
                <GuidedInput data-help-id="PricelistImport.011"
                  type="number"
                  min={1}
                  max={1000}
                  value={suspicious}
                  onChange={(e) => setSuspicious(e.target.value)}
                />
              </Field>
              <Field label={t("plCostMode")}>
                <select data-help-id="PricelistImport.012"
                  value={costMode}
                  onChange={(e) => setCostMode(e.target.value)}
                >
                  <option value="none">{t("plCostNone")}</option>
                  <option value="primary">{t("plCostPrimary")}</option>
                  <option value="all">{t("plCostAll")}</option>
                </select>
              </Field>
              {createNew && (
                <Field label={t("plNewCategory")}>
                  <GuidedInput data-help-id="PricelistImport.013"
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value)}
                  />
                </Field>
              )}
            </div>
            <div className="toolbar">
              <label className="inline-check">
                <GuidedInput data-help-id="PricelistImport.014"
                  type="checkbox"
                  checked={recalc}
                  onChange={(e) => setRecalc(e.target.checked)}
                />
                {t("plRecalc")}
              </label>
              <label className="inline-check">
                <GuidedInput data-help-id="PricelistImport.015"
                  type="checkbox"
                  checked={createNew}
                  onChange={(e) => setCreateNew(e.target.checked)}
                />
                {t("plCreateNew")}
              </label>
              <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!map.price) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="PricelistImport.016"
                className="primary"
                disabled={busy || !map.price}
                onClick={() => void analyze().catch(fail)}
              >
                {t("plAnalyze")}
              </HelpButton>
            </div>
          </>
        )}
      </section>
      {summary && totals && (
        <section className="panel" aria-label={t("plSummary")}>
          <div className="panel-heading">
            <h3>{t("plSummary")}</h3>
            <span>
              {summary.supplierName} · {summary.file} · {t("plRate")}{" "}
              {summary.currency}: {fmtRate(summary.rate)} (
              {t(`plRateSource_${summary.rateSource}` as Key)})
            </span>
          </div>
          <div className="chips" role="group" aria-label={t("plSummary")}>
            {chips.map(([k, n]) => (
              <div className="chip" key={k}>
                <b>{n}</b>
                <span>{t(k)}</span>
              </div>
            ))}
          </div>
          <div className="tabs" role="tablist">
            {pricelistTabs.map((k) => (
              <button data-help-id="PricelistImport.017"
                key={k}
                role="tab"
                aria-selected={tab === k}
                className={tab === k ? "active" : ""}
                onClick={() => {
                  setTab(k);
                  setLimit(100);
                }}
              >
                {t(`plTab_${k}` as Key)} ({tabCount(k)})
              </button>
            ))}
          </div>
          <div className="toolbar">
            <GuidedInput data-help-id="PricelistImport.018"
              aria-label={t("search")}
              placeholder={t("search")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="PricelistImport.019"
              disabled={busy}
              onClick={() =>
                void act("pricelistExport", { id: summary.id, tab }).catch(fail)
              }
            >
              {t("plExport")}
            </HelpButton>
          </div>
          {!page?.rows.length ? (
            <p>{t("plNoRows")}</p>
          ) : (
            <Table
              headers={view[tab].head}
              rows={page.rows.map(view[tab].row)}
            />
          )}
          {page && page.total > page.rows.length && (
            <div className="pagination">
              <span>
                {t("plShowing")
                  .replace("{a}", String(page.rows.length))
                  .replace("{b}", String(page.total))}
              </span>
              <button data-help-id="PricelistImport.020" onClick={() => setLimit((n) => Math.min(n + 100, 500))}>
                {t("stMore")}
              </button>
            </div>
          )}
          <div className="modal-actions">
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!totals.selected) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="PricelistImport.021"
              className="primary"
              disabled={busy || !totals.selected}
              onClick={() => void apply().catch(fail)}
            >
              {t("plApply")} ({totals.selected})
            </HelpButton>
          </div>
        </section>
      )}
      {picking !== null && (
        <PickProduct
          close={() => setPicking(null)}
          onPick={(id) => {
            decide([{ row: picking, product: id }]);
            setPicking(null);
          }}
        />
      )}
    </>
  );
}

function PickProduct({
  onPick,
  close,
}: {
  onPick: (id: string) => void;
  close: () => void;
}) {
  const { t, act } = useUI();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Product[]>([]);
  const [choice, setChoice] = useState("");
  useEffect(() => {
    if (!query.trim()) {
      setFound([]);
      return;
    }
    const timer = setTimeout(() => {
      void act<Product[]>("productSearch", { search: query })
        .then(setFound)
        .catch(swallow);
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);
  return (
    <Modal title={t("plPickTitle")} close={close}>
      <Field label={t("stFindProduct")}>
        <GuidedInput data-help-id="PricelistImport.022"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoFocus
        />
      </Field>
      <Field label={t("products")}>
        <select data-help-id="PricelistImport.023" value={choice} onChange={(e) => setChoice(e.target.value)}>
          <option value="">—</option>
          {found.map((p) => (
            <option key={p.id} value={p.id}>
              {p.sku} · {p.name}
            </option>
          ))}
        </select>
      </Field>
      <div className="modal-actions">
        <button data-help-id="PricelistImport.024" onClick={close}>{t("cancel")}</button>
        <HelpButton data-help-disabled-reason={(!choice) ? "Сначала получите актуальный предпросмотр без ошибок и выберите результат." : ""} data-help-id="PricelistImport.025"
          className="primary"
          disabled={!choice}
          onClick={() => onPick(choice)}
        >
          {t("plPick")}
        </HelpButton>
      </div>
    </Modal>
  );
}
