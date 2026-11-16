import { useEffect, useState } from "react";
import type { StoreCompareRow } from "../shared/analysis";
import { Field, Table, useUI, errorText } from "./ui";
import type { Key } from "./i18n";

type SortKey = "name" | "stockQty" | "revenue" | "profit" | "soldQty" | "turnoverDays";
const sorts: [SortKey, Key][] = [
  ["name", "scSortName"],
  ["stockQty", "scSortStock"],
  ["revenue", "scSortRevenue"],
  ["profit", "scSortProfit"],
  ["soldQty", "scSortSold"],
  ["turnoverDays", "scSortDays"],
];

/** Сравнение торговых точек (раздел «Магазины»): остатки сейчас и продажи за выбранный период. */
export function StoreCompareTable() {
  const { t, data, period, money, quantity } = useUI();
  const [rows, setRows] = useState<StoreCompareRow[]>([]);
  const [sort, setSort] = useState<SortKey>("name");
  const [error, setError] = useState("");
  useEffect(() => {
    let valid = true;
    void window.storeflow
      .call<StoreCompareRow[]>("storeCompare", { from: period.from, to: period.to })
      .then((value) => valid && setRows(value))
      .catch((e) => valid && setError(errorText(e)));
    return () => {
      valid = false;
    };
  }, [data, period.from, period.to]);
  const ordered = [...rows].sort((a, b) => {
    if (sort === "name") return 0;
    const x = a[sort],
      y = b[sort];
    // «нет продаж» для запаса в днях — в конец списка
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return (y as number) - (x as number);
  });
  if (!rows.length && !error) return null;
  return (
    <section className="panel" aria-label={t("scTitle")}>
      <h2>{t("scTitle")}</h2>
      <p className="footnote">{t("scHint")}</p>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      <Field label={t("scSort")}>
        <select data-help-id="StoreCompare.001" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
          {sorts.map(([key, label]) => (
            <option key={key} value={key}>
              {t(label)}
            </option>
          ))}
        </select>
      </Field>
      <Table
        headers={[t("store"), t("scPositions"), t("scStock"), t("scValue"), t("scReserved"), t("scIncoming"), t("scLow"), t("scSold"), t("scRevenue"), t("scProfit"), t("scDays")]}
        rows={ordered.map((r) => [
          r.name,
          r.positions,
          quantity(r.stockQty),
          money(r.stockValue),
          quantity(r.reserved),
          quantity(r.incoming),
          r.low,
          quantity(r.soldQty),
          money(r.revenue),
          money(r.profit),
          r.turnoverDays === null ? "—" : r.turnoverDays,
        ])}
      />
    </section>
  );
}
