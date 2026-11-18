import { HelpButton } from "./HoverHelp";
import { GuidedInput } from "./guidance";
import { useEffect, useRef, useState } from "react";
import {
  reportCharts,
  reportDatasets,
  reportDefinition,
  type ReportCatalog,
  type ReportColumn,
  type ReportDataset,
  type ReportDefinitionInput,
  type ReportResult,
  type ReportView,
} from "../shared/analysis";
import { BarChart, LineChart, PieChart, type Point } from "./Charts";
import type { Key } from "./i18n";
import { Field, Table, useUI, errorText } from "./ui";
import { QueryStatus } from "./QueryStatus";
import { useQueryState } from "./useQuery";

// Конструктор отчётов: данные → группировки → показатели → отбор → таблица или диаграмма.
const swallow = () => {};
const movementKinds = [
  "receipt",
  "sale",
  "writeoff",
  "supplierReturn",
  "adjustment",
  "transfer",
  "return",
];
const purchaseStatuses = [
  "approved",
  "sent",
  "partial",
  "received",
  "closed",
  "cancelled",
];
type Filters = {
  store: string;
  supplier: string;
  category: string;
  from: string;
  to: string;
  search: string;
  kind: string;
};
const noFilters: Filters = {
  store: "",
  supplier: "",
  category: "",
  from: "",
  to: "",
  search: "",
  kind: "",
};

export function ReportBuilderPage() {
  const { t, act, busy, data, money, quantity, confirm } = useUI();
  const owner = data.revision ?? data;
  const [catalog, setCatalog] = useState<ReportCatalog | null>(null);
  const [dataset, setDataset] = useState<ReportDataset>("sales");
  const [groupBy, setGroupBy] = useState<string[]>(["month"]);
  const [measures, setMeasures] = useState<string[]>(["revenue"]);
  const [filters, setFilters] = useState<Filters>(noFilters);
  const [sortBy, setSortBy] = useState("");
  const [dir, setDir] = useState<"desc" | "asc">("desc");
  const [limit, setLimit] = useState("500");
  const [chart, setChart] = useState<(typeof reportCharts)[number]>("table");
  const [preview, setPreview] = useState<{ value: ReportResult; key: string; owner: typeof owner } | null>(null);
  const [running, setRunning] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const request = useRef(0);
  useEffect(() => () => { request.current++; }, []);
  const viewQuery = useQueryState<ReportView[]>("reportViews", {});
  const views = viewQuery.data ?? [];
  const [viewName, setViewName] = useState("");
  const [error, setError] = useState("");
  const fail = (e: unknown) =>
    setError(errorText(e));
  useEffect(() => {
    void act<ReportCatalog>("reportCatalog", {})
      .then(setCatalog)
      .catch(swallow);
  }, []);
  const spec = catalog?.[dataset];
  const toggle = (list: string[], key: string, max: number) =>
    list.includes(key)
      ? list.filter((k) => k !== key)
      : list.length < max
        ? [...list, key]
        : list;
  function chooseDataset(next: ReportDataset) {
    setDataset(next);
    const s = catalog?.[next];
    setGroupBy((g) => g.filter((k) => s?.dimensions.some((d) => d.key === k)));
    setMeasures((m) => {
      const keep = m.filter((k) => s?.measures.some((x) => x.key === k));
      return keep.length ? keep : s ? [s.measures[0].key] : [];
    });
    setSortBy("");
    setFilters((f) => ({ ...f, kind: "" }));
  }
  const definition = (): ReportDefinitionInput => {
    const clean = Object.fromEntries(
      Object.entries(filters).filter(([, v]) => v),
    );
    return {
      dataset,
      groupBy,
      measures,
      filters: clean,
      sort: sortBy && [...groupBy, ...measures].includes(sortBy)
        ? { by: sortBy, dir }
        : chart === "line" && groupBy[0]
          ? { by: groupBy[0], dir: "asc" }
          : undefined,
      limit: Number(limit),
      chart,
    };
  };
  const currentDefinition = definition();
  const validDefinition = reportDefinition.safeParse(currentDefinition).success && (!filters.from || !filters.to || filters.from <= filters.to);
  const key = JSON.stringify(currentDefinition);
  const latest = useRef({ key, owner });
  latest.current = { key, owner };
  const result = preview?.key === key && preview.owner === owner ? preview.value : null;
  const run = () => {
    setError("");
    if (!measures.length) return setError(t("rbPickMeasure"));
    if (!validDefinition) return setError(t("rbInvalidDefinition"));
    const ticket = ++request.current;
    setAttempted(true); setRunning(true); setPreview(null);
    void act<ReportResult>("reportRun", { definition: currentDefinition })
      .then(value => {
        if (request.current === ticket && latest.current.key === key && latest.current.owner === owner) setPreview({ value, key, owner });
      })
      .catch(error => { if (request.current === ticket && latest.current.key === key && latest.current.owner === owner) fail(error); })
      .finally(() => { if (request.current === ticket) setRunning(false); });
  };
  /** Значение ячейки с учётом вида столбца и словаря интерфейса. */
  const cell = (c: ReportColumn, v: string | number | null): string => {
    if (v === null) return "—";
    if (c.kind === "dim") {
      const s = String(v);
      if (c.key === "weekday") return t(`anWd${s}` as Key);
      if (c.key === "hour") return `${s}:00`;
      if (c.key === "kind") return t(s as Key);
      if (c.key === "status") return t(`poStatus_${s}` as Key);
      return s;
    }
    const n = Number(v);
    if (c.kind === "money") return money(n);
    if (c.kind === "qty") return quantity(n);
    if (c.kind === "percent") return `${quantity(n * 10)}%`;
    return String(n);
  };
  const label = (c: ReportColumn) =>
    t((c.kind === "dim" ? `rbDim_${c.key}` : `rbM_${c.key}`) as Key);
  const points = (): Point[] => {
    if (!result || !result.definition.groupBy.length) return [];
    const dims = result.columns.filter((c) => c.kind === "dim").length;
    return result.rows.map((row) => ({
      label: row
        .slice(0, dims)
        .map((v, i) => cell(result.columns[i], v))
        .join(" / "),
      value: Number(row[dims] ?? 0),
    }));
  };
  const firstMeasure = result?.columns.find((c) => c.kind !== "dim");
  const fmtFirst = (v: number) =>
    firstMeasure ? cell(firstMeasure, Math.round(v)) : String(v);
  const kindOptions =
    dataset === "sales"
      ? ["sale", "return"]
      : dataset === "movements"
        ? movementKinds
        : dataset === "purchases"
          ? purchaseStatuses
          : [];
  const kindLabel = (k: string) =>
    t((dataset === "purchases" ? `poStatus_${k}` : k) as Key);
  return (
    <section className="panel">
      <p className="footnote">{t("rbIntro")}</p>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="form-grid">
        <Field label={t("rbDataset")}>
          <select data-help-id="ReportBuilderUI.001"
            value={dataset}
            onChange={(e) => chooseDataset(e.target.value as ReportDataset)}
          >
            {reportDatasets.map((d) => (
              <option key={d} value={d}>
                {t(`rbDataset_${d}` as Key)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("rbChart")}>
          <select data-help-id="ReportBuilderUI.002"
            value={chart}
            onChange={(e) => setChart(e.target.value as typeof chart)}
          >
            {reportCharts.map((c) => (
              <option key={c} value={c}>
                {t(`rbChart_${c}` as Key)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {spec && (
        <div className="form-grid">
          <fieldset className="checks">
            <legend>{t("rbGroupBy")}</legend>
            {spec.dimensions.map((d) => (
              <label key={d.key} className="inline-check">
                <GuidedInput data-help-id="ReportBuilderUI.003"
                  type="checkbox"
                  checked={groupBy.includes(d.key)}
                  onChange={() => setGroupBy((g) => toggle(g, d.key, 3))}
                />
                {t(`rbDim_${d.key}` as Key)}
              </label>
            ))}
          </fieldset>
          <fieldset className="checks">
            <legend>{t("rbMeasures")}</legend>
            {spec.measures.map((m) => (
              <label key={m.key} className="inline-check">
                <GuidedInput data-help-id="ReportBuilderUI.004"
                  type="checkbox"
                  checked={measures.includes(m.key)}
                  onChange={() => setMeasures((x) => toggle(x, m.key, 6))}
                />
                {t(`rbM_${m.key}` as Key)}
              </label>
            ))}
          </fieldset>
        </div>
      )}
      <h2>{t("rbFilters")}</h2>
      <div className="form-grid three">
          <Field label={t("rbFltStore")} help="report">
          <select data-help-id="ReportBuilderUI.005"
            value={filters.store}
            onChange={(e) => setFilters({ ...filters, store: e.target.value })}
          >
            <option value="">{t("rbAll")}</option>
            {data.stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("rbFltSupplier")}>
          <select data-help-id="ReportBuilderUI.006"
            value={filters.supplier}
            onChange={(e) =>
              setFilters({ ...filters, supplier: e.target.value })
            }
          >
            <option value="">{t("rbAll")}</option>
            {data.suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
          <Field label={t("rbFltCategory")} help="report">
          <select data-help-id="ReportBuilderUI.007"
            value={filters.category}
            onChange={(e) =>
              setFilters({ ...filters, category: e.target.value })
            }
          >
            <option value="">{t("rbAll")}</option>
            {data.categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        {!!kindOptions.length && (
          <Field label={t("rbFltKind")}>
            <select data-help-id="ReportBuilderUI.008"
              value={filters.kind}
              onChange={(e) => setFilters({ ...filters, kind: e.target.value })}
            >
              <option value="">{t("rbAll")}</option>
              {kindOptions.map((k) => (
                <option key={k} value={k}>
                  {kindLabel(k)}
                </option>
              ))}
            </select>
          </Field>
        )}
        {dataset !== "stock" && (
          <>
            <Field label={t("rbFltFrom")}>
              <GuidedInput data-help-id="ReportBuilderUI.009"
                type="date"
                value={filters.from}
                onChange={(e) =>
                  setFilters({ ...filters, from: e.target.value })
                }
              />
            </Field>
            <Field label={t("rbFltTo")}>
              <GuidedInput data-help-id="ReportBuilderUI.010"
                type="date"
                value={filters.to}
                onChange={(e) => setFilters({ ...filters, to: e.target.value })}
              />
            </Field>
          </>
        )}
        <Field label={t("rbFltSearch")}>
          <GuidedInput data-help-id="ReportBuilderUI.011"
            value={filters.search}
            onChange={(e) => setFilters({ ...filters, search: e.target.value })}
          />
        </Field>
      </div>
      <div className="form-grid three">
        <Field label={t("rbSort")}>
          <select data-help-id="ReportBuilderUI.012" value={[...groupBy, ...measures].includes(sortBy) ? sortBy : ""} onChange={(e) => setSortBy(e.target.value)}>
            <option value="">—</option>
            {[...groupBy, ...measures].map((k) => (
              <option key={k} value={k}>
                {t((groupBy.includes(k) ? `rbDim_${k}` : `rbM_${k}`) as Key)}
              </option>
            ))}
          </select>
        </Field>
          <Field label={t("rbOrder")} help="report">
          <select data-help-id="ReportBuilderUI.013"
            value={dir}
            onChange={(e) => setDir(e.target.value as typeof dir)}
          >
            <option value="desc">{t("rbDesc")}</option>
            <option value="asc">{t("rbAsc")}</option>
          </select>
        </Field>
        <Field label={t("rbLimit")}>
          <GuidedInput data-help-id="ReportBuilderUI.014"
            type="number"
            min={1}
            max={5000}
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
          />
        </Field>
      </div>
      <div className="toolbar">
        <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="ReportBuilderUI.015" className="primary" disabled={busy} onClick={run}>
          {t("rbRun")}
        </HelpButton>
        <HelpButton data-help-disabled-reason={busy ? "Дождитесь завершения текущей операции." : !validDefinition ? t("rbInvalidDefinition") : ""} data-help-id="ReportBuilderUI.016"
          disabled={busy || !validDefinition}
          onClick={() =>
            void act("reportExport", { definition: definition() }).catch(fail)
          }
        >
          {t("rbExport")}
        </HelpButton>
        <HelpButton data-help-disabled-reason={busy ? "Дождитесь завершения текущей операции." : !validDefinition ? t("rbInvalidDefinition") : ""} data-help-id="ReportBuilderUI.017"
          disabled={busy || !validDefinition}
          onClick={() =>
            void act("docPdf", {
              source: { kind: "builder", definition: definition() },
              lang:
                data.settings.language === "uk" ||
                data.settings.language === "en"
                  ? data.settings.language
                  : "ru",
            }).catch(fail)
          }
        >
          {t("docPdf")}
        </HelpButton>
        <GuidedInput data-help-id="ReportBuilderUI.018"
          className="view-name"
          aria-label={t("rbViewName")}
          placeholder={t("rbViewName")}
          value={viewName}
          maxLength={200}
          onChange={(e) => setViewName(e.target.value)}
        />
        <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!viewName.trim()) ? "Заполните обязательные значения этой формы и проверьте их допустимость." : (!measures.length) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="ReportBuilderUI.019"
          disabled={busy || !viewQuery.data || !viewName.trim() || !validDefinition}
          onClick={() =>
            void (async () => {
              const name = viewName.trim();
              const current = views.find((v) => v.name === name);
              if (current && !(await confirm(t("rbReplaceView").replace("{name}", name)))) return;
              await act("reportViewSave", { id: current?.id, name, definition: definition() });
              viewQuery.retry();
            })().catch(fail)
          }
        >
          {t("rbSaveView")}
        </HelpButton>
      </div>
      <QueryStatus query={viewQuery} />
      {!!views.length && (
        <div className="views" role="group" aria-label={t("rbViews")}>
          <strong>{t("rbViews")}:</strong>{" "}
          {views.map((v) => (
            <span key={v.id} className="row-actions">
              <button data-help-id="ReportBuilderUI.020"
                onClick={() => {
                  const d = v.definition;
                  setDataset(d.dataset);
                  setGroupBy(d.groupBy);
                  setMeasures(d.measures);
                  setFilters({ ...noFilters, ...d.filters } as Filters);
                  setSortBy(d.sort?.by ?? "");
                  setDir(d.sort?.dir ?? "desc");
                  setLimit(String(d.limit));
                  setChart(d.chart);
                  setViewName(v.name);
                  setPreview(null);
                }}
              >
                {t("rbLoad")}: {v.name}
              </button>
              <button data-help-id="ReportBuilderUI.021"
                aria-label={`${t("ruleRemove")}: ${v.name}`}
                onClick={() =>
                  void act<ReportView[]>("reportViewDelete", { id: v.id })
                    .then(viewQuery.retry)
                    .catch(fail)
                }
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      {running && <p role="status">{t("loading")}</p>}
      {attempted && !running && !result && !error && <p role="status" className="notice">{t("rbStale")}</p>}
      {result && (
        <section aria-label={t("anTabBuilder")}>
          <p role="status" className={result.truncated ? "notice" : "footnote"}>
            {t("rbRowsSummary").replace("{shown}", String(result.rows.length)).replace("{total}", String(result.totalRows))}
            {result.truncated && <> {t("rbTotalsHint")}</>}
          </p>
          {result.definition.chart !== "table" &&
            result.definition.groupBy.length > 0 && (
              <>
                {result.definition.chart === "line" && (
                  <LineChart
                    points={points()}
                    format={fmtFirst}
                    label={t("anTabBuilder")}
                  />
                )}
                {result.definition.chart === "bar" && (
                  <BarChart
                    horizontal={result.rows.length > 12}
                    items={points().slice(0, 40)}
                    format={fmtFirst}
                    label={t("anTabBuilder")}
                  />
                )}
                {result.definition.chart === "pie" && (
                  <PieChart
                    items={points()}
                    format={fmtFirst}
                    label={t("anTabBuilder")}
                    other={t("anOther")}
                  />
                )}
              </>
            )}
          <Table
            headers={result.columns.map(label)}
            rows={[
              ...result.rows.map((r) =>
                r.map((v, i) => cell(result.columns[i], v)),
              ),
              ...(result.definition.groupBy.length && result.rows.length
                ? [
                    result.totals.map((v, i) =>
                      i === 0 ? (
                        <strong key="t">{t(result.truncated ? "rbTotalAll" : "rbTotal")}</strong>
                      ) : result.columns[i].kind === "dim" ? (
                        ""
                      ) : (
                        <strong key={i}>{cell(result.columns[i], v)}</strong>
                      ),
                    ),
                  ]
                : []),
            ]}
          />
        </section>
      )}
    </section>
  );
}
