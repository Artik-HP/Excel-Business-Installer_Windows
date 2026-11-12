import { GuidedInput } from "./guidance";
import { useEffect, useState } from "react";
import type {
  AbcXyzResult,
  DeadStockResult,
  FinancialResult,
  HeatmapResult,
  LowMarginRow,
  TurnoverResult,
} from "../shared/analysis";
import { BarChart, Heatmap, ParetoChart, PieChart, type Point } from "./Charts";
import { Dashboard } from "./Dashboard";
import { ReportBuilderPage } from "./ReportBuilderUI";
import type { Key } from "./i18n";
import { Field, MoreRows, Table, useUI } from "./ui";
import { useQueryState } from "./useQuery";
import { QueryStatus } from "./QueryStatus";

const ANALYSIS_PAGE = 100;
const ANALYSIS_MAX = 5000;

// Раздел «Аналитика»: обзор, ABC/XYZ, склад и оборачиваемость, финансы, конструктор отчётов.
type Tab = "overview" | "abc" | "stock" | "finance" | "builder";
const tabs: [Tab, Key][] = [
  ["overview", "anTabOverview"],
  ["abc", "anTabAbc"],
  ["stock", "anTabStock"],
  ["finance", "anTabFinance"],
  ["builder", "anTabBuilder"],
];

export function AnalyticsPage() {
  const { t } = useUI();
  const [tab, setTab] = useState<Tab>("overview");
  return (
    <div className="analytics-page">
      <div className="tabs" role="tablist">
        {tabs.map(([k, label]) => (
          <button data-help-key={label} data-help-id="Analytics.001"
            key={k}
            role="tab"
            aria-selected={tab === k}
            className={tab === k ? "active" : ""}
            onClick={() => setTab(k)}
          >
            {t(label)}
          </button>
        ))}
      </div>
      {tab === "overview" && (
        <>
          <Dashboard extended />
          <HeatmapPanel />
        </>
      )}
      {tab === "abc" && <AbcTab />}
      {tab === "stock" && <StockTab />}
      {tab === "finance" && <FinanceTab />}
      {tab === "builder" && <ReportBuilderPage />}
    </div>
  );
}

function HeatmapPanel() {
  const { t } = useUI();
  const query = useQueryState<HeatmapResult>("heatmap", {});
  const r = query.data;
  if (!r) return <QueryStatus query={query} />;
  if (!r.max) return null;
  // Неделя начинается с понедельника.
  const order = [1, 2, 3, 4, 5, 6, 0];
  return (
    <section className="panel" aria-label={t("anHeatmap")}>
      <div className="panel-heading">
        <h2>{t("anHeatmap")}</h2>
        <span>{t("anHeatmapHint")}</span>
      </div>
      <Heatmap
        matrix={order.map((d) => r.counts[d])}
        rows={order.map((d) => t(`anWd${d}` as Key))}
        max={r.max}
        label={t("anHeatmap")}
        format={(v) => String(v)}
      />
    </section>
  );
}

const share = (bp: number) =>
  `${(bp / 100).toLocaleString(document.documentElement.lang || undefined, { maximumFractionDigits: 1 })}%`;

function AbcTab() {
  const { t, money, quantity, period } = useUI();
  const [metric, setMetric] = useState<"revenue" | "profit" | "qty">("revenue");
  const [aShare, setA] = useState("80");
  const [bShare, setB] = useState("95");
  const [bucket, setBucket] = useState<"month" | "week">("month");
  const [xCv, setX] = useState("10");
  const [yCv, setY] = useState("25");
  const [limit, setLimit] = useState(300);
  const a = Number(aShare), b = Number(bShare), x = Number(xCv), y = Number(yCv);
  const valid = [a, b, x, y].every(Number.isInteger) && a >= 1 && a <= 99 && b > a && b <= 100 && x >= 1 && x <= 500 && y >= x && y <= 1000;
  useEffect(() => setLimit(300), [metric, a, b, bucket, x, y, period.store, period.from, period.to]);
  const query = useQueryState<AbcXyzResult>(
    "abcXyz",
    {
      metric,
      aShare: a,
      bShare: b,
      bucket,
      xCv: x,
      yCv: y,
      limit,
    },
    [], valid,
  );
  const r = query.data;
  const fmt = (v: number) => (metric === "qty" ? quantity(v) : money(v));
  return (
    <>
      <section className="panel">
        <p className="footnote">{t("anAbcHint")}</p>
        <div className="form-grid">
          <Field label={t("anMetric")} help="abc">
            <select data-help-id="Analytics.002"
              value={metric}
              onChange={(e) => setMetric(e.target.value as typeof metric)}
            >
              {(["revenue", "profit", "qty"] as const).map((m) => (
                <option key={m} value={m}>
                  {t(`anMetric_${m}` as Key)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("anBucket")}>
            <select data-help-id="Analytics.003"
              value={bucket}
              onChange={(e) => setBucket(e.target.value as typeof bucket)}
            >
              <option value="month">{t("anBucket_month")}</option>
              <option value="week">{t("anBucket_week")}</option>
            </select>
          </Field>
          <Field label={t("anAShare")}>
            <GuidedInput data-help-id="Analytics.004"
              type="number"
              min={1}
              max={99}
              value={aShare}
              onChange={(e) => setA(e.target.value)}
            />
          </Field>
          <Field label={t("anBShare")}>
            <GuidedInput data-help-id="Analytics.005"
              type="number"
              min={2}
              max={100}
              value={bShare}
              onChange={(e) => setB(e.target.value)}
            />
          </Field>
          <Field label={t("anXCv")}>
            <GuidedInput data-help-id="Analytics.006"
              type="number"
              min={1}
              max={500}
              value={xCv}
              onChange={(e) => setX(e.target.value)}
            />
          </Field>
          <Field label={t("anYCv")}>
            <GuidedInput data-help-id="Analytics.007"
              type="number"
              min={1}
              max={1000}
              value={yCv}
              onChange={(e) => setY(e.target.value)}
            />
          </Field>
        </div>
      </section>
      {!valid && <p role="alert" className="error-text">{t("anInvalidAbc")}</p>}
      <QueryStatus query={query} />
      {r && !r.rows.length && <p>{t("anNoRows")}</p>}
      {r && !!r.rows.length && (
        <>
          <div className="dashboard-grid equal">
            <section className="panel" aria-label={t("anPareto")}>
              <h2>{t("anPareto")}</h2>
              <ParetoChart
                label={t("anPareto")}
                aShare={a}
                bShare={b}
                items={r.rows.map((x) => ({
                  label: `${x.sku} · ${x.name}`,
                  value: Math.max(x.value, 0),
                  cumulativeBp: x.cumulativeBp,
                }))}
              />
            </section>
            <section className="panel" aria-label={t("anMatrix")}>
              <h2>{t("anMatrix")}</h2>
              <Table
                headers={["", "X", "Y", "Z", "—"]}
                rows={(["A", "B", "C"] as const).map((c) => [
                  <strong key={c}>{c}</strong>,
                  r.matrix[c].X,
                  r.matrix[c].Y,
                  r.matrix[c].Z,
                  r.matrix[c]["-"],
                ])}
              />
              {r.buckets < 3 && <p className="footnote">{t("anXyzNone")}</p>}
            </section>
          </div>
          <section className="panel no-padding">
            <Table
              headers={[
                t("anClass"),
                t("sku"),
                t("name"),
                t("category"),
                t(`anMetric_${metric}` as Key),
                t("anShare"),
                t("anCumulative"),
                t("anCv"),
              ]}
              rows={r.rows.map((x) => [
                <span
                  key="c"
                  className={
                    "badge " +
                    (x.abc === "A" ? "green" : x.abc === "B" ? "" : "amber")
                  }
                >
                  {x.abc}
                  {x.xyz ?? ""}
                </span>,
                <code key="s">{x.sku}</code>,
                x.name,
                x.category || "—",
                fmt(x.value),
                share(x.shareBp),
                share(x.cumulativeBp),
                x.cvBp === null ? "—" : share(x.cvBp),
              ])}
            />
            <MoreRows shown={r.rows.length} limit={limit} max={ANALYSIS_MAX} onMore={() => setLimit(value => Math.min(value + 300, ANALYSIS_MAX))} />
          </section>
        </>
      )}
    </>
  );
}

function StockTab() {
  const { t, money, quantity, period } = useUI();
  const [days, setDays] = useState("90");
  const [threshold, setThreshold] = useState("15");
  const [basis, setBasis] = useState<"sales" | "catalog">("sales");
  const [turnLimit, setTurnLimit] = useState(ANALYSIS_PAGE);
  const [deadLimit, setDeadLimit] = useState(ANALYSIS_PAGE);
  const [lowLimit, setLowLimit] = useState(ANALYSIS_PAGE);
  useEffect(() => { setTurnLimit(ANALYSIS_PAGE); setDeadLimit(ANALYSIS_PAGE); setLowLimit(ANALYSIS_PAGE); }, [period.store, period.from, period.to]);
  const daysValue = Number(days), thresholdValue = Number(threshold);
  const validDays = Number.isInteger(daysValue) && daysValue >= 1 && daysValue <= 3650;
  const validThreshold = threshold.trim() !== "" && Number.isFinite(thresholdValue) && thresholdValue >= 0 && thresholdValue <= 100;
  const turnQuery = useQueryState<TurnoverResult>("turnover", { limit: turnLimit });
  const deadQuery = useQueryState<DeadStockResult>(
    "deadStock",
    { days: daysValue, limit: deadLimit }, [], validDays,
  );
  const lowQuery = useQueryState<LowMarginRow[]>(
    "lowMargin",
    {
      thresholdBp: Math.round(thresholdValue * 100),
      basis,
      limit: lowLimit,
    },
    [], validThreshold,
  );
  const turnover = turnQuery.data, dead = deadQuery.data, low = lowQuery.data;
  const turns = (v: number | null) =>
    v === null ? "—" : quantity(Math.round(v * 1000));
  const buckets = (["30", "60", "90", "180", "more", "never"] as const).filter(
    (b) => dead?.byBucket[b].count,
  );
  return (
    <>
      <section className="panel">
        <div className="panel-heading">
          <h2>{t("anTurnover")}</h2>
          {turnover && (
            <span>
              {t("anTurns")}: <b>{turns(turnover.totals.turns)}</b> ·{" "}
              {t("anDaysStock")}: <b>{turns(turnover.totals.daysOfStock)}</b>
            </span>
          )}
        </div>
        <p className="footnote">{t("anTurnoverHint")}</p>
        <QueryStatus query={turnQuery} />
        {turnover && !turnover.rows.length && <p>{t("anNoRows")}</p>}
        {turnover && !!turnover.rows.length && (
          <Table
            headers={[
              t("sku"),
              t("name"),
              t("anOpening"),
              t("anClosing"),
              t("anAverage"),
              t("anCogs"),
              t("anTurns"),
              t("anDaysStock"),
            ]}
            rows={turnover.rows.map((x) => [
                <code key="s">{x.sku}</code>,
                x.name,
                money(x.openingValue),
                money(x.closingValue),
                money(x.averageValue),
                money(x.cogs),
                turns(x.turns),
                turns(x.daysOfStock),
              ])}
          />
        )}
        {turnover && <MoreRows shown={turnover.rows.length} limit={turnLimit} max={ANALYSIS_MAX} onMore={() => setTurnLimit(value => Math.min(value + ANALYSIS_PAGE, ANALYSIS_MAX))} />}
      </section>
      <section className="panel">
        <div className="panel-heading">
          <h2>{t("anDeadStock")}</h2>
          {dead && (
            <span>
              {t("anFrozen")}: <b>{money(dead.totalValue)}</b>
            </span>
          )}
        </div>
        <div className="toolbar">
          <Field label={t("anDeadDays")}>
            <GuidedInput data-help-id="Analytics.008"
              type="number"
              min={1}
              max={3650}
              value={days}
              onChange={(e) => { setDays(e.target.value); setDeadLimit(ANALYSIS_PAGE); }}
            />
          </Field>
        </div>
        {dead && !!buckets.length && (
          <BarChart
            horizontal
            label={t("anDeadStock")}
            format={money}
            items={buckets.map((b): Point => ({
              label: t(`anAge_${b}` as Key),
              value: dead.byBucket[b].value,
            }))}
          />
        )}
        {!validDays && <p role="alert" className="error-text">{t("anInvalidParameters")}</p>}
        <QueryStatus query={deadQuery} />
        {dead && !dead.rows.length && <p>{t("anNoRows")}</p>}
        {dead && !!dead.rows.length && (
          <Table
            headers={[
              t("sku"),
              t("name"),
              t("category"),
              t("quantity"),
              t("value"),
              t("anLastSale"),
              t("anDeadDays"),
            ]}
            rows={dead.rows.map((x) => [
                <code key="s">{x.sku}</code>,
                x.name,
                x.category || "—",
                quantity(x.qty),
                money(x.value),
                x.lastSale
                  ? new Date(x.lastSale).toLocaleDateString()
                  : t("anNever"),
                x.daysSinceSale ?? "—",
              ])}
          />
        )}
        {dead && <MoreRows shown={dead.rows.length} limit={deadLimit} max={ANALYSIS_MAX} onMore={() => setDeadLimit(value => Math.min(value + ANALYSIS_PAGE, ANALYSIS_MAX))} />}
      </section>
      <section className="panel">
        <h2>{t("anLowMargin")}</h2>
        <div className="toolbar">
          <Field label={t("anThreshold")}>
            <GuidedInput data-help-id="Analytics.009"
              type="number"
              min={0}
              max={100}
              value={threshold}
              onChange={(e) => { setThreshold(e.target.value); setLowLimit(ANALYSIS_PAGE); }}
            />
          </Field>
          <Field label={t("anBasis")}>
            <select data-help-id="Analytics.010"
              value={basis}
              onChange={(e) => { setBasis(e.target.value as typeof basis); setLowLimit(ANALYSIS_PAGE); }}
            >
              <option value="sales">{t("anBasis_sales")}</option>
              <option value="catalog">{t("anBasis_catalog")}</option>
            </select>
          </Field>
        </div>
        {!validThreshold && <p role="alert" className="error-text">{t("anInvalidParameters")}</p>}
        <QueryStatus query={lowQuery} />
        {low && !low.length && <p>{t("anNoRows")}</p>}
        {low && !!low.length && (
          <Table
            headers={[
              t("sku"),
              t("name"),
              t("category"),
              t("price"),
              t("cost"),
              t("anMargin"),
            ]}
            rows={low.map((x) => [
              <code key="s">{x.sku}</code>,
              x.name,
              x.category || "—",
              money(basis === "catalog" ? x.price : x.revenue),
              money(basis === "catalog" ? x.catalogCost : x.cost),
              <span key="m" className="badge amber">
                {x.marginBp === null ? "—" : share(x.marginBp)}
              </span>,
            ])}
          />
        )}
        {low && <MoreRows shown={low.length} limit={lowLimit} max={ANALYSIS_MAX} onMore={() => setLowLimit(value => Math.min(value + ANALYSIS_PAGE, ANALYSIS_MAX))} />}
      </section>
    </>
  );
}

function FinanceTab() {
  const { t, money, quantity } = useUI();
  const query = useQueryState<FinancialResult>("financial", {});
  const f = query.data;
  if (!f) return <QueryStatus query={query} />;
  return (
    <>
      <div className="dashboard-grid equal">
        <section className="panel" aria-label={t("anStockByCategory")}>
          <h2>{t("anStockByCategory")}</h2>
          {f.stockByCategory.length ? (
            <PieChart
              label={t("anStockByCategory")}
              other={t("anOther")}
              format={money}
              items={f.stockByCategory.map((x) => ({
                label: x.name,
                value: x.value,
              }))}
            />
          ) : (
            <p>{t("anNoRows")}</p>
          )}
        </section>
        <section className="panel" aria-label={t("anStockByStore")}>
          <h2>{t("anStockByStore")}</h2>
          {f.stockByStore.length ? (
            <BarChart
              horizontal
              label={t("anStockByStore")}
              format={money}
              items={f.stockByStore.map((x) => ({
                label: x.name,
                value: x.value,
              }))}
            />
          ) : (
            <p>{t("anNoRows")}</p>
          )}
        </section>
      </div>
      <section className="panel no-padding">
        <h2 className="pad">{t("anProfitByCategory")}</h2>
        {f.profitByCategory.length ? (
          <Table
            headers={[
              t("category"),
              t("revenue"),
              t("costOfSales"),
              t("grossProfit"),
              t("anMargin"),
            ]}
            rows={f.profitByCategory.map((x) => [
              x.name,
              money(x.revenue),
              money(x.cost),
              money(x.profit),
              x.marginBp === null ? "—" : share(x.marginBp),
            ])}
          />
        ) : (
          <p className="pad">{t("anNoRows")}</p>
        )}
      </section>
      <section className="panel no-padding">
        <h2 className="pad">{t("anPriceMoves")}</h2>
        {f.priceMoves.length ? (
          <Table
            headers={[
              t("sku"),
              t("name"),
              t("anWhat"),
              t("anFrom"),
              t("anTo"),
              t("anChanges"),
            ]}
            rows={f.priceMoves.map((x) => [
              <code key="s">{x.sku}</code>,
              x.name,
              t(x.kind === "price" ? "price" : "cost"),
              money(x.from),
              `${money(x.to)}${x.percent === null ? "" : ` (${x.percent > 0 ? "+" : ""}${quantity(Math.round(x.percent * 1000))}%)`}`,
              x.changes,
            ])}
          />
        ) : (
          <p className="pad">{t("anNoRows")}</p>
        )}
      </section>
      <section className="panel no-padding">
        <h2 className="pad">{t("anPurchasesPlan")}</h2>
        {f.purchases.length ? (
          <Table
            headers={[
              t("anMonth"),
              t("supplier"),
              t("rbM_orders"),
              t("anOrdered"),
              t("anReceivedAmount"),
            ]}
            rows={f.purchases.map((x) => [
              x.month,
              x.supplier,
              x.orders,
              money(x.ordered),
              money(x.received),
            ])}
          />
        ) : (
          <p className="pad">{t("anNoRows")}</p>
        )}
      </section>
    </>
  );
}
