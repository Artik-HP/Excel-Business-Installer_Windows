import { HelpSelect } from "./HoverHelp";
import { HelpButton } from "./HoverHelp";
import { GuidedInput } from "./guidance";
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
      <summary data-help-id="TradeHistory.001">{t("tradeHistoryTitle")}</summary>
      <p>{t("tradeHistoryHint")}</p>
      <details>
        <summary data-help-id="TradeHistory.002">{t("tradeHistoryExample")}</summary>
        <pre>
          {"SKU;Store;Stock;2025-01;2025-02;2025-03\n001;A;10;20;10;10"}
        </pre>
        <p>{t("tradeHistoryExampleHint")}</p>
      </details>
      <div className="toolbar">
        <HelpButton data-help-disabled-reason={(disabled) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="TradeHistory.003"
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
        </HelpButton>
        <HelpButton data-help-disabled-reason={(disabled) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : (history.length >= 60) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="TradeHistory.004"
          disabled={disabled || history.length >= 60}
          onClick={() => change([...history, { month: "", column: "" }])}
        >
          {t("tradeHistoryAdd")}
        </HelpButton>
      </div>
      {history.map((period, index) => (
        <div className="trade-grid" key={index}>
          <Field label={`${t("tradeHistoryMonth")} ${index + 1}`}>
            <GuidedInput data-help-disabled-reason={(disabled) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="TradeHistory.005"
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
            <HelpSelect data-help-disabled-reason={(disabled) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="TradeHistory.006"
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
            </HelpSelect>
          </Field>
          <HelpButton data-help-disabled-reason={(disabled) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="TradeHistory.007"
            disabled={disabled}
            onClick={() => change(history.filter((_, i) => i !== index))}
          >
            {t("tradeHistoryRemove")} {index + 1}
          </HelpButton>
        </div>
      ))}
      <HelpButton data-help-disabled-reason={(disabled) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : (!history.length) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="TradeHistory.008" disabled={disabled || !history.length} onClick={calculate}>
        {t("tradeHistoryCalculate")}
      </HelpButton>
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
          <HelpButton data-help-disabled-reason={(disabled) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="TradeHistory.009" disabled={disabled} onClick={exportResult}>
            {t("tradeHistoryExport")}
          </HelpButton>
        </section>
      ) : null}
    </details>
  );
}
