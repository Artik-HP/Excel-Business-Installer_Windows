import { useEffect, useState, useRef } from "react";
import type { Preview } from "../shared/contracts";
import { useUI, Field, Modal, errorText } from "./ui";
type Grid = {
  headers: string[];
  rows: string[][];
  count: number;
  offset: number;
  rowNumbers: number[];
};
type Comparison = { headers: string[]; rows: string[][]; secondToken: string; sheets: string[]; rightHeaders: string[] };
export function Workbook({
  preview,
  sheet,
  change,
  close,
}: {
  preview: Preview;
  sheet: string;
  change: (p: Preview, nextSheet?: string) => void;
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
  const [extraKeys, setExtraKeys] = useState<string[]>([]);
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [secondToken, setSecondToken] = useState<string | undefined>();
  const [secondSheet, setSecondSheet] = useState<string | undefined>();
  const [secondSheets, setSecondSheets] = useState<string[]>([]);
  const [rightHeaders, setRightHeaders] = useState<string[]>([]);
  const [columnMapping, setColumnMapping] = useState<Record<string, string>>({});
  const [mappingColumn, setMappingColumn] = useState("");
  const [mappingTarget, setMappingTarget] = useState("");
  const [comparisonFilter, setComparisonFilter] = useState("");
  const operationInFlight = useRef(false);
  useEffect(() => { setComparison(null); }, [preview, sheet]);
  const [error, setError] = useState("");
  const [rangeRow, setRangeRow] = useState(1);
  const [rangeColumn, setRangeColumn] = useState(0);
  const [rangeText, setRangeText] = useState("");
  const [sheetName, setSheetName] = useState("");
  const sheetIndex = preview.sheets.findIndex(s => s.name === sheet);
  const manageSheet = (operation: "rename" | "duplicate" | "move", position?: number) => run(async () => {
    const p = await act<Preview>("excelSheet", { token: preview.token, sheet, operation, name: operation === "move" ? undefined : sheetName, position });
    change(p, operation === "move" ? sheet : sheetName.trim());
    setSheetName("");
    setOffset(0);
  });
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
    setGrid(null);
    setError("");
    void window.storeflow
      .call<Grid>("excelRows", { token: preview.token, sheet, offset })
      .then((value) => {
        if (valid) setGrid(value);
      })
      .catch((e) => {
        if (valid) setError(errorText(e));
      });
    return () => {
      valid = false;
    };
  }, [preview.token, sheet, offset]);
  const run = (fn: () => Promise<unknown>) => {
    if (operationInFlight.current) return;
    operationInFlight.current = true;
    setError("");
    void Promise.resolve().then(fn).catch((e) => setError(errorText(e))).finally(() => { operationInFlight.current = false; });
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
          <h2>{t("wbSheets")}</h2>
          <div className="toolbar">
            <select aria-label={t("sheet")} value={sheet} onChange={e => { change(preview, e.target.value); setOffset(0); }}>
              {preview.sheets.map(s => <option key={s.name}>{s.name}</option>)}
            </select>
            <input aria-label={t("wbSheetName")} value={sheetName} maxLength={31} onChange={e => setSheetName(e.target.value)} />
            <button disabled={busy || !sheetName.trim()} onClick={() => manageSheet("rename")}>{t("wbRename")}</button>
            <button disabled={busy || !sheetName.trim()} onClick={() => manageSheet("duplicate")}>{t("wbDuplicate")}</button>
            <button disabled={busy || sheetIndex <= 0} onClick={() => manageSheet("move", sheetIndex - 1)}>{t("wbUp")}</button>
            <button disabled={busy || sheetIndex >= preview.sheets.length - 1} onClick={() => manageSheet("move", sheetIndex + 1)}>{t("wbDown")}</button>
          </div>
          <button disabled={busy} onClick={() => run(() => act("excelExportBook", { token: preview.token }))}>{t("wbExport")}</button>
          <p className="footnote">{t("wbExportHint")}</p>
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
          <h2>{t("wbRange")}</h2>
          <p className="footnote">{t("wbRangeHint")}</p>
          <div className="form-grid">
            <Field label={t("wbStartRow")}><input type="number" min={1} max={grid.count} value={rangeRow} onChange={e => setRangeRow(Number(e.target.value))} /></Field>
            <Field label={t("wbStartColumn")}><select value={rangeColumn} onChange={e => setRangeColumn(Number(e.target.value))}>{grid.headers.map((h, i) => <option key={h} value={i}>{h}</option>)}</select></Field>
            <Field label={t("wbPaste")}><textarea value={rangeText} onChange={e => setRangeText(e.target.value)} /></Field>
          </div>
          <button disabled={busy || !rangeText || !Number.isInteger(rangeRow) || rangeRow < 1} onClick={() => run(async () => {
            const values = rangeText.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n").map(r => r.split("\t"));
            change(await act<Preview>("excelEditRange", { token: preview.token, sheet, row: rangeRow - 1, column: rangeColumn, values }));
            setRangeText(""); await load();
          })}>{t("wbApply")}</button>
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
            <select disabled={busy} value={key} onChange={(e) => { setKey(e.target.value); setComparison(null); }}>
              <option value="">—</option>
              {grid.headers.map((h) => (
                <option key={h}>{h}</option>
              ))}
            </select>
          </Field>
          <p className="footnote">{t("combineHint")}</p>
          <Field label={t("compareExtraKeys")}>
            <select multiple disabled={busy} value={extraKeys} onChange={(e) => {
              setExtraKeys(Array.from(e.target.selectedOptions, (o) => o.value)); setComparison(null);
            }}>
              {grid.headers.filter((h) => h !== key).map((h) => <option key={h}>{h}</option>)}
            </select>
          </Field>
          {secondSheets.length > 0 && <Field label={t("compareSecondSheet")}>
            <select disabled={busy} value={secondSheet} onChange={(e) => { setSecondSheet(e.target.value); setComparison(null); }}>
              {secondSheets.map((s) => <option key={s}>{s}</option>)}
            </select>
          </Field>}
          {rightHeaders.length > 0 && <details><summary>{t("compareMapColumns")}</summary>
            <Field label={t("compareLeftColumn")}><select value={mappingColumn} disabled={busy} onChange={(e) => setMappingColumn(e.target.value)}>
              <option value="">—</option>{grid.headers.map((h) => <option key={h}>{h}</option>)}
            </select></Field>
            <Field label={t("compareRightColumn")}><select value={mappingTarget} disabled={busy} onChange={(e) => setMappingTarget(e.target.value)}>
              <option value="">—</option>{rightHeaders.map((h) => <option key={h}>{h}</option>)}
            </select></Field>
            <button disabled={busy || !mappingColumn || !mappingTarget} onClick={() => { setColumnMapping({ ...columnMapping, [mappingColumn]: mappingTarget }); setComparison(null); }}>{t("compareMapAdd")}</button>
            <ul>{Object.entries(columnMapping).map(([from, to]) => <li key={from}>{from} → {to} <button aria-label={`${t("compareMapRemove")}: ${from}`} disabled={busy} onClick={() => { setColumnMapping(Object.fromEntries(Object.entries(columnMapping).filter(([key]) => key !== from))); setComparison(null); }}>×</button></li>)}</ul>
          </details>}
          <div className="toolbar">
            <button
              disabled={!key || busy}
              onClick={() =>
                run(async () => {
                  setComparison(null);
                  const meta = await act<Comparison | null>("excelCombine", {
                    token: preview.token,
                    sheet,
                    mode: "compare",
                    key,
                    keys: [...new Set([key, ...extraKeys])],
                    preview: true, describe: true, secondToken, secondSheet,
                  });
                  if (!meta) return;
                  setSecondToken(meta.secondToken); setSecondSheets(meta.sheets); setRightHeaders(meta.rightHeaders);
                  setSecondSheet(secondSheet ?? meta.sheets[0]);
                  if (grid.headers.some((h) => !meta.rightHeaders.includes(Object.hasOwn(columnMapping, h) ? columnMapping[h] : h))) { setError(t("compareMapHint")); return; }
                  const result = await act<Comparison>("excelCombine", { token: preview.token, sheet, mode: "compare", key,
                    keys: [...new Set([key, ...extraKeys])], preview: true, secondToken: meta.secondToken, secondSheet, columnMapping });
                  setComparison(result); setComparisonFilter("");
                })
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
          {secondToken && <button disabled={busy} onClick={() => { setSecondToken(undefined); setSecondSheet(undefined); setSecondSheets([]); setComparison(null); setRightHeaders([]); setColumnMapping({}); }}>
            {t("compareOtherFile")}
          </button>}
          {comparison && <section data-testid="comparison-preview">
            <h3>{t("comparePreview")} ({comparison.rows.length})</h3>
            <Field label={t("search")}><input value={comparisonFilter} onChange={(e) => setComparisonFilter(e.target.value)} /></Field>
            <div className="table-wrap"><table>
              <thead><tr>{comparison.headers.map((h) => <th key={h}>{h}</th>)}</tr></thead>
              <tbody>{comparison.rows.filter((r) => r.join(" ").toLocaleLowerCase().includes(comparisonFilter.toLocaleLowerCase())).slice(0, 100).map((row, i) =>
                <tr key={i}>{row.map((value, j) => <td key={j}>{value}</td>)}</tr>)}</tbody>
            </table></div>
            <p className="footnote">{t("comparePreviewLimit")}</p>
            <button disabled={busy || comparison.rows.length > 50000} onClick={() => run(() => act("excelSave", { headers: comparison.headers, rows: comparison.rows }))}>
              {t("export")}
            </button>
          </section>}
        </>
      )}
    </Modal>
  );
}
