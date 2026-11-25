import type { KpiCompare, KpiDelta } from "../shared/analysis";
import { PieChart } from "./Charts";
import { useUI, Empty, Table } from "./ui";
import type { Key } from "./i18n";
import { useQueryState } from "./useQuery";
import { QueryStatus } from "./QueryStatus";
import { AttentionPanel } from "./Insights";

/** Изменение показателя к предыдущему периоду: стрелка и процент (при нулевой базе — прочерк). */
function Delta({ d }: { d?: KpiDelta }) {
  if (!d) return null;
  if (d.percent === null) return <em className="delta flat">—</em>;
  const dir = d.percent > 0 ? "up" : d.percent < 0 ? "down" : "flat";
  const arrow = dir === "up" ? "▲" : dir === "down" ? "▼" : "●";
  const text = Math.abs(d.percent).toLocaleString(
    document.documentElement.lang || undefined,
    { maximumFractionDigits: 1 },
  );
  return (
    <em className={`delta ${dir}`}>
      {arrow} {dir === "down" ? "−" : dir === "up" ? "+" : ""}
      {text}%
    </em>
  );
}

/** Последние проведённые документы и быстрые переходы: история и умные перемещения. */
function RecentOperations() {
  const { data, t, money, navigate } = useUI();
  const stores = new Map(data.stores.map((s) => [s.id, s.name]));
  const recent = data.documents.slice(0, 6);
  if (!recent.length) return null;
  return (
    <section className="panel" aria-label={t("dbRecent")}>
      <h2>{t("dbRecent")}</h2>
      <Table
        headers={[t("date"), t("operation"), t("store"), t("total")]}
        rows={recent.map((d) => [
          new Date(d.created).toLocaleString(),
          t(d.kind as Key),
          stores.get(d.store) ?? "—",
          money(d.total),
        ])}
      />
      <div className="row-actions">
        <button data-help-id="Dashboard.001" onClick={() => navigate("history")}>{t("history")}</button>
        <button data-help-id="Dashboard.002" onClick={() => navigate("smartmove")}>{t("smartmove")}</button>
      </div>
    </section>
  );
}

export function Dashboard({ extended = false, onLowStock }: { extended?: boolean; onLowStock?: () => void }) {
  const { data, t, money, quantity } = useUI();
  const m = data.metrics;
  const query = useQueryState<KpiCompare>("kpiCompare", {});
  const cmp = query.data;
  const deltas = cmp?.deltas ?? null;
  const cards = [
    {
      label: t("revenue"),
      value: money(m.revenue),
      hint: t("today") + ": " + money(m.today),
      delta: deltas?.revenue,
    },
    {
      label: t("grossProfit"),
      value: money(m.grossProfit),
      hint: t("costOfSales") + ": " + money(m.cost),
      delta: deltas?.profit,
    },
    {
      label: t("salesCount"),
      value: String(m.sales),
      hint: t("average") + ": " + money(m.average),
      delta: deltas?.sales,
    },
    {
      label: t("inventoryValue"),
      value: money(m.inventoryValue),
      hint: t("low") + ": " + m.low,
      delta: undefined,
    },
  ];
  const max = Math.max(1, ...m.daily.map((d) => Math.abs(d.revenue)));
  const path = m.daily
    .map(
      (d, i) =>
        `${i ? "L" : "M"} ${20 + (i * 660) / Math.max(1, m.daily.length - 1)} ${120 - (d.revenue / max) * 85}`,
    )
    .join(" ");
  return (
    <>
      <QueryStatus query={query} />
      {!extended && <AttentionPanel />}
      <div className="kpis">
        {cards.map((c, i) => (
          <article className={"kpi kpi-" + i} key={c.label} tabIndex={0} data-help-metric={["revenue", "profit", "sales", "inventory"][i]}>
            <p>{c.label}</p>
            <strong>{c.value}</strong>
            {i === 3 && onLowStock
              ? <button type="button" className="link-button" data-help-topic="minimum" onClick={onLowStock}>{c.hint}</button>
              : <span>{c.hint}</span>}
            {c.delta && (
              <span className="kpi-delta" title={t("anVsPrev")}>
                <Delta d={c.delta} /> {t("anVsPrev")}
              </span>
            )}
          </article>
        ))}
      </div>
      <div className="dashboard-grid">
        <section className="panel chart-panel">
          <div className="panel-heading">
            <h2>{t("trend")}</h2>
            <span>{t("revenue")}</span>
          </div>
          {m.daily.length ? (
            <>
              <svg viewBox="0 0 700 240" role="img" aria-label={t("trend")}>
                <defs>
                  <linearGradient id="fill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="#268678" stopOpacity=".24" />
                    <stop offset="1" stopColor="#268678" stopOpacity="0" />
                  </linearGradient>
                </defs>
                {[40, 100, 160, 220].map((y) => (
                  <line
                    key={y}
                    x1="20"
                    x2="680"
                    y1={y}
                    y2={y}
                    stroke="currentColor"
                    opacity=".07"
                  />
                ))}
                <path
                  d={path + " L 680 120 L 20 120 Z"}
                  fill={m.daily.length > 1 ? "url(#fill)" : "none"}
                />
                <path d={path} fill="none" stroke="#268678" strokeWidth="3" />
                {m.daily.map((d, i) => (
                  <circle
                    key={d.day}
                    cx={20 + (i * 660) / Math.max(1, m.daily.length - 1)}
                    cy={120 - (d.revenue / max) * 85}
                    r="4"
                    fill="#268678"
                  >
                    <title>
                      {d.day}: {money(d.revenue)}
                    </title>
                  </circle>
                ))}
              </svg>
              <div className="chart-axis">
                <span>{m.daily[0].day}</span>
                <span>{m.daily[m.daily.length - 1].day}</span>
              </div>
            </>
          ) : (
            <Empty />
          )}
        </section>
        <section className="panel">
          <h2>{t("top")}</h2>
          {m.top.length ? (
            <div className="rank-list" tabIndex={0} role="region" aria-label={t("top")}>
              {m.top.map((r, i) => (
                <div className="rank-row" key={r.name}>
                  <span className="rank">{i + 1}</span>
                  <div>
                    <strong>{r.name}</strong>
                    <small>{quantity(r.qty)}</small>
                  </div>
                  <b>{money(r.revenue)}</b>
                </div>
              ))}
            </div>
          ) : (
            <Empty />
          )}
        </section>
      </div>
      <div className="dashboard-grid equal">
        <section className="panel">
          <h2>{t("byStore")}</h2>
          <Table
            headers={[t("store"), t("revenue"), t("grossProfit")]}
            rows={m.byStore.map((r) => [
              r.name,
              money(r.revenue),
              money(r.profit),
            ])}
          />
        </section>
        <section className="panel">
          <h2>{t("categories")}</h2>
          <Table
            headers={[t("category"), t("revenue")]}
            rows={m.categories.map((r) => [r.name, money(r.revenue)])}
          />
          {extended && (
            <PieChart
              items={m.categories.map((r) => ({
                label: r.name,
                value: r.revenue,
              }))}
              format={money}
              label={t("anCatShare")}
              other={t("anOther")}
            />
          )}
        </section>
      </div>
      {!extended && <RecentOperations />}
      {extended && (
        <section className="panel">
          <h2>{t("analytics")}</h2>
          <Table
            headers={[t("name"), t("value")]}
            rows={[
              [t("productsCount"), m.products],
              [t("storesCount"), m.stores],
              [
                t("inventory"),
                m.inventoryByUnit
                  .map((r) => quantity(r.qty) + " " + t(r.unit as Key))
                  .join(" · ") || "—",
              ],
              [t("returnsCount"), m.returns],
              [t("refunds"), money(m.refunds)],
              [t("discounts"), money(m.discounts)],
              [t("low"), m.low],
            ]}
          />
          <Table
            headers={[t("date"), t("revenue"), t("grossProfit")]}
            rows={m.daily.map((r) => [
              r.day,
              money(r.revenue),
              money(r.profit),
            ])}
          />
        </section>
      )}
    </>
  );
}
