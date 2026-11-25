import { HelpSelect } from "./HoverHelp";
import { HelpButton } from "./HoverHelp";
import { GuidedInput, GuidedTextarea } from "./guidance";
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
type LoadedGrid = Grid & { token: string; sheet: string };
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
  const [grid, setGrid] = useState<LoadedGrid | null>(null);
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
  const operations = useRef(Promise.resolve());
  const cellEdits = useRef(new Map<string, { value: string; error?: string }>());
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
    const token = preview.token;
    const value = await act<Grid>("excelRows", { token, sheet, offset: nextOffset });
    setGrid({ ...value, token, sheet });
  }
  useEffect(() => {
    let valid = true;
    setGrid(null);
    setError("");
    void window.storeflow
      .call<Grid>("excelRows", { token: preview.token, sheet, offset })
      .then((value) => {
        if (valid) setGrid({ ...value, token: preview.token, sheet });
      })
      .catch((e) => {
        if (valid) setError(errorText(e));
      });
    return () => {
      valid = false;
    };
  }, [preview.token, sheet, offset]);
  const enqueue = (fn: () => Promise<void>) => {
    operations.current = operations.current.then(fn).catch(e => setError(errorText(e)));
  };
  const run = (fn: () => Promise<unknown>) => {
    if (operationInFlight.current) return;
    operationInFlight.current = true;
    enqueue(async () => {
      try {
        const failedEdit = [...cellEdits.current.values()].find(edit => edit.error);
        if (failedEdit) throw new Error(failedEdit.error);
        setError("");
        await fn();
      } finally {
        operationInFlight.current = false;
      }
    });
  };
  function editCell(from: LoadedGrid, row: number, column: number, value: string) {
    const { token, sheet } = from;
    const position = from.offset + row;
    const key = JSON.stringify([token, sheet, position, column]);
    const pending = cellEdits.current.get(key);
    if (!pending?.error && value === (pending?.value ?? from.rows[row][column])) return;
    const edit: { value: string; error?: string } = { value };
    cellEdits.current.set(key, edit);
    enqueue(async () => {
      try {
        change(await act<Preview>("excelEdit", { token, sheet, row: position, column, value }));
        if (cellEdits.current.get(key) === edit) cellEdits.current.delete(key);
        setGrid(current => {
          if (!current || current.token !== token || current.sheet !== sheet) return current;
          const index = position - current.offset;
          if (!current.rows[index]) return current;
          const rows = current.rows.map((cells, i) =>
            i === index ? cells.map((cell, j) => j === column ? value : cell) : cells,
          );
          return { ...current, rows };
        });
        setError([...cellEdits.current.values()].find(pending => pending.error)?.error ?? "");
      } catch (e) {
        edit.error = errorText(e);
        throw e;
      }
    });
  }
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
            <select data-help-id="Workbook.001" aria-label={t("sheet")} value={sheet} onChange={e => { change(preview, e.target.value); setOffset(0); }}>
              {preview.sheets.map(s => <option key={s.name}>{s.name}</option>)}
            </select>
            <GuidedInput data-help-id="Workbook.002" aria-label={t("wbSheetName")} value={sheetName} maxLength={31} onChange={e => setSheetName(e.target.value)} />
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!sheetName.trim()) ? "Заполните обязательные значения этой формы и проверьте их допустимость." : ""} data-help-id="Workbook.003" disabled={busy || !sheetName.trim()} onClick={() => manageSheet("rename")}>{t("wbRename")}</HelpButton>
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!sheetName.trim()) ? "Заполните обязательные значения этой формы и проверьте их допустимость." : ""} data-help-id="Workbook.004" disabled={busy || !sheetName.trim()} onClick={() => manageSheet("duplicate")}>{t("wbDuplicate")}</HelpButton>
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (sheetIndex <= 0) ? "Достигнута граница текущего списка или шага." : ""} data-help-id="Workbook.005" disabled={busy || sheetIndex <= 0} onClick={() => manageSheet("move", sheetIndex - 1)}>{t("wbUp")}</HelpButton>
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (sheetIndex >= preview.sheets.length - 1) ? "Достигнута граница текущего списка или шага." : ""} data-help-id="Workbook.006" disabled={busy || sheetIndex >= preview.sheets.length - 1} onClick={() => manageSheet("move", sheetIndex + 1)}>{t("wbDown")}</HelpButton>
          </div>
          <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Workbook.007" disabled={busy} onClick={() => run(() => act("excelExportBook", { token: preview.token }))}>{t("wbExport")}</HelpButton>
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
                        <GuidedInput data-help-id="Workbook.008"
                          aria-label={`${grid.rowNumbers[i]} · ${grid.headers[j]}`}
                          defaultValue={value}
                          key={value}
                          onBlur={(e) => editCell(grid, i, j, e.currentTarget.value)}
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
            <HelpButton data-help-disabled-reason={(!offset) ? "Достигнута граница текущего списка или шага." : ""} data-help-id="Workbook.009"
              disabled={!offset}
              onClick={() => setOffset((v) => Math.max(0, v - 20))}
            >
              {t("previous")}
            </HelpButton>
            <HelpButton data-help-disabled-reason={(offset + 20 >= grid.count) ? "Достигнута граница текущего списка или шага." : ""} data-help-id="Workbook.010"
              disabled={offset + 20 >= grid.count}
              onClick={() => setOffset((v) => v + 20)}
            >
              {t("next")}
            </HelpButton>
          </div>
          <div className="toolbar">
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Workbook.011"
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
            </HelpButton>
            <GuidedInput data-help-id="Workbook.012"
              aria-label={t("addColumn")}
              value={column}
              onChange={(e) => setColumn(e.target.value)}
              placeholder={t("addColumn")}
            />
            <HelpButton data-help-disabled-reason={(!column) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : (busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Workbook.013"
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
            </HelpButton>
          </div>
          <h2>{t("wbRange")}</h2>
          <p className="footnote">{t("wbRangeHint")}</p>
          <div className="form-grid">
            <Field label={t("wbStartRow")}><GuidedInput data-help-id="Workbook.014" type="number" min={1} max={grid.count} value={rangeRow} onChange={e => setRangeRow(Number(e.target.value))} /></Field>
            <Field label={t("wbStartColumn")}><select data-help-id="Workbook.015" value={rangeColumn} onChange={e => setRangeColumn(Number(e.target.value))}>{grid.headers.map((h, i) => <option key={h} value={i}>{h}</option>)}</select></Field>
            <Field label={t("wbPaste")}><GuidedTextarea data-help-id="Workbook.016" value={rangeText} onChange={e => setRangeText(e.target.value)} /></Field>
          </div>
          <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!rangeText) ? "Заполните обязательные значения этой формы и проверьте их допустимость." : (!Number.isInteger(rangeRow)) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : (rangeRow < 1) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="Workbook.017" disabled={busy || !rangeText || !Number.isInteger(rangeRow) || rangeRow < 1} onClick={() => run(async () => {
            const values = rangeText.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n").map(r => r.split("\t"));
            change(await act<Preview>("excelEditRange", { token: preview.token, sheet, row: rangeRow - 1, column: rangeColumn, values }));
            setRangeText(""); await load();
          })}>{t("wbApply")}</HelpButton>
          <h2>{t("export")}</h2>
          <div className="form-grid">
            <Field label={t("search")}>
              <GuidedInput data-help-id="Workbook.018"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </Field>
            <Field label={t("deduplicate")}>
              <GuidedInput data-help-id="Workbook.019"
                type="checkbox"
                checked={dedup}
                onChange={(e) => setDedup(e.target.checked)}
              />
            </Field>
            <Field label={t("price")}>
              <select data-help-id="Workbook.020"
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
              <GuidedInput data-help-id="Workbook.021"
                value={percent}
                onChange={(e) => setPercent(e.target.value)}
              />
            </Field>
          </div>
          <p className="footnote">{t("newCopy")}</p>
          <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Workbook.022"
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
          </HelpButton>
          <h2 className="workbook-subtitle">{t("combineTables")}</h2>
          <Field label={t("compareKey")}>
            <HelpSelect data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Workbook.023" disabled={busy} value={key} onChange={(e) => { setKey(e.target.value); setComparison(null); }}>
              <option value="">—</option>
              {grid.headers.map((h) => (
                <option key={h}>{h}</option>
              ))}
            </HelpSelect>
          </Field>
          <p className="footnote">{t("combineHint")}</p>
          <Field label={t("compareExtraKeys")}>
            <HelpSelect data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Workbook.024" multiple disabled={busy} value={extraKeys} onChange={(e) => {
              setExtraKeys(Array.from(e.target.selectedOptions, (o) => o.value)); setComparison(null);
            }}>
              {grid.headers.filter((h) => h !== key).map((h) => <option key={h}>{h}</option>)}
            </HelpSelect>
          </Field>
          {secondSheets.length > 0 && <Field label={t("compareSecondSheet")}>
            <HelpSelect data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Workbook.025" disabled={busy} value={secondSheet} onChange={(e) => { setSecondSheet(e.target.value); setComparison(null); }}>
              {secondSheets.map((s) => <option key={s}>{s}</option>)}
            </HelpSelect>
          </Field>}
          {rightHeaders.length > 0 && <details><summary data-help-id="Workbook.026">{t("compareMapColumns")}</summary>
            <Field label={t("compareLeftColumn")}><HelpSelect data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Workbook.027" value={mappingColumn} disabled={busy} onChange={(e) => setMappingColumn(e.target.value)}>
              <option value="">—</option>{grid.headers.map((h) => <option key={h}>{h}</option>)}
            </HelpSelect></Field>
            <Field label={t("compareRightColumn")}><HelpSelect data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Workbook.028" value={mappingTarget} disabled={busy} onChange={(e) => setMappingTarget(e.target.value)}>
              <option value="">—</option>{rightHeaders.map((h) => <option key={h}>{h}</option>)}
            </HelpSelect></Field>
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!mappingColumn) ? "Заполните обязательные значения этой формы и проверьте их допустимость." : (!mappingTarget) ? "Заполните обязательные значения этой формы и проверьте их допустимость." : ""} data-help-id="Workbook.029" disabled={busy || !mappingColumn || !mappingTarget} onClick={() => { setColumnMapping({ ...columnMapping, [mappingColumn]: mappingTarget }); setComparison(null); }}>{t("compareMapAdd")}</HelpButton>
            <ul>{Object.entries(columnMapping).map(([from, to]) => <li key={from}>{from} → {to} <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Workbook.030" aria-label={`${t("compareMapRemove")}: ${from}`} disabled={busy} onClick={() => { setColumnMapping(Object.fromEntries(Object.entries(columnMapping).filter(([key]) => key !== from))); setComparison(null); }}>×</HelpButton></li>)}</ul>
          </details>}
          <div className="toolbar">
            <HelpButton data-help-disabled-reason={(!key) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : (busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Workbook.031"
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
            </HelpButton>
            <HelpButton data-help-disabled-reason={(!key) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : (busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Workbook.032"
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
            </HelpButton>
          </div>
          {secondToken && <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Workbook.033" disabled={busy} onClick={() => { setSecondToken(undefined); setSecondSheet(undefined); setSecondSheets([]); setComparison(null); setRightHeaders([]); setColumnMapping({}); }}>
            {t("compareOtherFile")}
          </HelpButton>}
          {comparison && <section data-testid="comparison-preview">
            <h3>{t("comparePreview")} ({comparison.rows.length})</h3>
            <Field label={t("search")}><GuidedInput data-help-id="Workbook.034" value={comparisonFilter} onChange={(e) => setComparisonFilter(e.target.value)} /></Field>
            <div className="table-wrap"><table>
              <thead><tr>{comparison.headers.map((h) => <th key={h}>{h}</th>)}</tr></thead>
              <tbody>{comparison.rows.filter((r) => r.join(" ").toLocaleLowerCase().includes(comparisonFilter.toLocaleLowerCase())).slice(0, 100).map((row, i) =>
                <tr key={i}>{row.map((value, j) => <td key={j}>{value}</td>)}</tr>)}</tbody>
            </table></div>
            <p className="footnote">{t("comparePreviewLimit")}</p>
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (comparison.rows.length > 50000) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="Workbook.035" disabled={busy || comparison.rows.length > 50000} onClick={() => run(() => act("excelSave", { headers: comparison.headers, rows: comparison.rows }))}>
              {t("export")}
            </HelpButton>
          </section>}
        </>
      )}
    </Modal>
  );
}
