import { useEffect, useState } from "react";
import type { Preview } from "../shared/contracts";
import { useUI, Field, Modal } from "./ui";
type Grid = {
  headers: string[];
  rows: string[][];
  count: number;
  offset: number;
  rowNumbers: number[];
};
export function Workbook({
  preview,
  sheet,
  change,
  close,
}: {
  preview: Preview;
  sheet: string;
  change: (p: Preview) => void;
  close: () => void;
}) {
  const { t, act, busy } = useUI();
  const [grid, setGrid] = useState<Grid | null>(null);
  const [offset, setOffset] = useState(0);
  const [column, setColumn] = useState("");
  const [filter, setFilter] = useState("");
  const [dedup, setDedup] = useState(false);
  const [priceColumn, setPriceColumn] = useState("");
  const [percent, setPercent] = useState("0");
  const [key, setKey] = useState("");
  const [error, setError] = useState("");
  async function load(nextOffset = offset) {
    setGrid(
      await act<Grid>("excelRows", {
        token: preview.token,
        sheet,
        offset: nextOffset,
      }),
    );
  }
  useEffect(() => {
    let valid = true;
    void window.storeflow
      .call<Grid>("excelRows", { token: preview.token, sheet, offset })
      .then((value) => {
        if (valid) setGrid(value);
      })
      .catch((e) => {
        if (valid) setError(String(e));
      });
    return () => {
      valid = false;
    };
  }, [preview.token, sheet, offset]);
  const run = (fn: () => Promise<unknown>) => {
    void fn().catch((e) => setError(String(e)));
  };
  return (
    <Modal title={t("editWorkbook")} close={close}>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      {grid && (
        <>
          <div className="table-wrap workbook">
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  {grid.headers.map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {grid.rows.map((row, i) => (
                  <tr key={i + offset}>
                    <td>{grid.rowNumbers[i]}</td>
                    {row.map((value, j) => (
                      <td key={j}>
                        <input
                          aria-label={`${grid.rowNumbers[i]} · ${grid.headers[j]}`}
                          defaultValue={value}
                          key={value}
                          onBlur={(e) => {
                            const next = e.target.value;
                            if (next !== value)
                              run(async () => {
                                change(
                                  await act<Preview>("excelEdit", {
                                    token: preview.token,
                                    sheet,
                                    row: grid.offset + i,
                                    column: j,
                                    value: next,
                                  }),
                                );
                                await load();
                              });
                          }}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pagination">
            <span>
              {grid.count} {t("rows")}
            </span>
            <button
              disabled={!offset}
              onClick={() => setOffset((v) => Math.max(0, v - 20))}
            >
              {t("previous")}
            </button>
            <button
              disabled={offset + 20 >= grid.count}
              onClick={() => setOffset((v) => v + 20)}
            >
              {t("next")}
            </button>
          </div>
          <div className="toolbar">
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  change(
                    await act<Preview>("excelAppend", {
                      token: preview.token,
                      sheet,
                      kind: "row",
                    }),
                  );
                  const nextOffset = Math.floor(grid.count / 20) * 20;
                  setOffset(nextOffset);
                  await load(nextOffset);
                })
              }
            >
              {t("addRow")}
            </button>
            <input
              aria-label={t("addColumn")}
              value={column}
              onChange={(e) => setColumn(e.target.value)}
              placeholder={t("addColumn")}
            />
            <button
              disabled={!column || busy}
              onClick={() =>
                run(async () => {
                  change(
                    await act<Preview>("excelAppend", {
                      token: preview.token,
                      sheet,
                      kind: "column",
                      name: column,
                    }),
                  );
                  setColumn("");
                  await load();
                })
              }
            >
              {t("addColumn")}
            </button>
          </div>
          <h2>{t("export")}</h2>
          <div className="form-grid">
            <Field label={t("search")}>
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </Field>
            <Field label={t("deduplicate")}>
              <input
                type="checkbox"
                checked={dedup}
                onChange={(e) => setDedup(e.target.checked)}
              />
            </Field>
            <Field label={t("price")}>
              <select
                value={priceColumn}
                onChange={(e) => setPriceColumn(e.target.value)}
              >
                <option value="">—</option>
                {grid.headers.map((h) => (
                  <option key={h}>{h}</option>
                ))}
              </select>
            </Field>
            <Field label={t("pricePercent")}>
              <input
                value={percent}
                onChange={(e) => setPercent(e.target.value)}
              />
            </Field>
          </div>
          <p className="footnote">{t("newCopy")}</p>
          <button
            className="primary"
            disabled={busy}
            onClick={() =>
              run(() =>
                act("excelExport", {
                  token: preview.token,
                  sheet,
                  filter,
                  deduplicate: dedup,
                  priceColumn,
                  pricePercent: Number(percent),
                }),
              )
            }
          >
            {t("export")}
          </button>
          <h2 className="workbook-subtitle">{t("combineTables")}</h2>
          <Field label={t("compareKey")}>
            <select value={key} onChange={(e) => setKey(e.target.value)}>
              <option value="">—</option>
              {grid.headers.map((h) => (
                <option key={h}>{h}</option>
              ))}
            </select>
          </Field>
          <p className="footnote">{t("combineHint")}</p>
          <div className="toolbar">
            <button
              disabled={!key || busy}
              onClick={() =>
                run(() =>
                  act("excelCombine", {
                    token: preview.token,
                    sheet,
                    mode: "compare",
                    key,
                  }),
                )
              }
            >
              {t("compareTables")}
            </button>
            <button
              disabled={!key || busy}
              onClick={() =>
                run(() =>
                  act("excelCombine", {
                    token: preview.token,
                    sheet,
                    mode: "merge",
                    key,
                  }),
                )
              }
            >
              {t("mergeTables")}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
