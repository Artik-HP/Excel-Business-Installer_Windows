import type { MonthHistory, TradeDemandResult } from "../shared/trading";
import { Field, useUI, localizedMessage } from "./ui";

export function TradeHistory({
  headers,
  history,
  change,
  result,
  calculate,
  exportResult,
  disabled,
}: {
  headers: string[];
  history: MonthHistory;
  change: (value: MonthHistory) => void;
  result: TradeDemandResult | null;
  calculate: () => void;
  exportResult: () => void;
  disabled: boolean;
}) {
  const { t } = useUI();
  return (
    <details data-testid="trade-history">
      <summary>{t("tradeHistoryTitle")}</summary>
      <p>{t("tradeHistoryHint")}</p>
      <details>
        <summary>{t("tradeHistoryExample")}</summary>
        <pre>
          {"SKU;Store;Stock;2025-01;2025-02;2025-03\n001;A;10;20;10;10"}
        </pre>
        <p>{t("tradeHistoryExampleHint")}</p>
      </details>
      <div className="toolbar">
        <button
          disabled={disabled}
          onClick={() =>
            change(
              headers
                .filter((header) => /^\d{4}-(0[1-9]|1[0-2])$/.test(header))
                .sort()
                .slice(0, 60)
                .map((column) => ({ month: column, column })),
            )
          }
        >
          {t("tradeHistorySuggest")}
        </button>
        <button
          disabled={disabled || history.length >= 60}
          onClick={() => change([...history, { month: "", column: "" }])}
        >
          {t("tradeHistoryAdd")}
        </button>
      </div>
      {history.map((period, index) => (
        <div className="trade-grid" key={index}>
          <Field label={`${t("tradeHistoryMonth")} ${index + 1}`}>
            <input
              type="month"
              value={period.month}
              disabled={disabled}
              onChange={(event) =>
                change(
                  history.map((p, i) =>
                    i === index ? { ...p, month: event.target.value } : p,
                  ),
                )
              }
            />
          </Field>
          <Field label={`${t("tradeHistoryColumn")} ${index + 1}`}>
            <select
              value={period.column}
              disabled={disabled}
              onChange={(event) =>
                change(
                  history.map((p, i) =>
                    i === index ? { ...p, column: event.target.value } : p,
                  ),
                )
              }
            >
              <option value="">—</option>
              {headers.map((header) => (
                <option key={header}>{header}</option>
              ))}
            </select>
          </Field>
          <button
            disabled={disabled}
            onClick={() => change(history.filter((_, i) => i !== index))}
          >
            {t("tradeHistoryRemove")} {index + 1}
          </button>
        </div>
      ))}
      <button disabled={disabled || !history.length} onClick={calculate}>
        {t("tradeHistoryCalculate")}
      </button>
      {result ? (
        <section data-testid="trade-history-result">
          <p>{localizedMessage(result.model)}</p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>SKU</th>
                  <th>{t("tf_store")}</th>
                  <th>XYZ</th>
                  <th>CV, %</th>
                  <th>{t("tradeHistoryIndex")}</th>
                  <th>{t("tradeHistoryReason")}</th>
                </tr>
              </thead>
              <tbody>
                {result.products.slice(0, 100).map((item) => (
                  <tr key={JSON.stringify([item.sku, item.store])}>
                    <td>{item.sku}</td>
                    <td>{item.store ?? t("tradeScopeNetwork")}</td>
                    <td>{item.xyz ?? "—"}</td>
                    <td>{item.cv ?? "—"}</td>
                    <td>{item.seasonality?.join("; ") ?? "—"}</td>
                    <td>{localizedMessage(item.reason)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            {t("tradeHistoryLimit")} ({result.products.length})
          </p>
          <button disabled={disabled} onClick={exportResult}>
            {t("tradeHistoryExport")}
          </button>
        </section>
      ) : null}
    </details>
  );
}
