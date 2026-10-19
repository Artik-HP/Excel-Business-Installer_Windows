import { useState } from "react";
import type { Preview } from "../shared/contracts";
import type { CheckResult, CheckSpec, CleanOpInput } from "../shared/clean";
import type { CleanResponse } from "../core/modules/table";
import { functionNames } from "../shared/expression-functions";
import { OpBuilder } from "./OpBuilder";
import { useUI, Modal, Table } from "./ui";

// Окно «Инструменты данных»: очистка открытой таблицы (с предпросмотром и отменой) и проверки качества.
export function DataTools({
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
  const [tab, setTab] = useState<"clean" | "checks">("clean");
  const [ops, setOps] = useState<CleanOpInput[]>([]);
  const [result, setResult] = useState<CleanResponse | null>(null);
  const [applied, setApplied] = useState(false);
  const [error, setError] = useState("");
  const headers = preview.sheets.find((s) => s.name === sheet)?.headers ?? [];

  const run = async (apply: boolean) => {
    setError("");
    const r = await act<CleanResponse>("excelClean", {
      token: preview.token,
      sheet,
      ops,
      apply,
    });
    setResult(r);
    setApplied(apply);
    if (apply && r.preview) change(r.preview);
  };
  const history = async (action: "excelUndo" | "excelRedo") => {
    setError("");
    const r = await act<{ preview: Preview }>(action, {
      token: preview.token,
      sheet,
    });
    change(r.preview);
    setResult(null);
  };
  const guard = (fn: () => Promise<unknown>) => {
    void fn().catch((e) =>
      setError(e instanceof Error ? e.message : String(e)),
    );
  };

  return (
    <Modal title={t("dataTools")} close={close}>
      <div className="tabs" role="tablist">
        {(["clean", "checks"] as const).map((k) => (
          <button
            key={k}
            role="tab"
            aria-selected={tab === k}
            className={tab === k ? "active" : ""}
            onClick={() => setTab(k)}
          >
            {t(k === "clean" ? "dtCleaning" : "dtChecks")}
          </button>
        ))}
      </div>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {tab === "clean" ? (
        <>
          <p className="footnote">{t("dtNote")}</p>
          <OpBuilder headers={headers} ops={ops} onChange={setOps} />
          <details>
            <summary>{t("dtFunctions")}</summary>
            <p className="footnote">{t("dtExprHint")}</p>
            <p className="functions">{functionNames.join(", ")}</p>
          </details>
          <div className="modal-actions">
            <button
              disabled={busy}
              onClick={() => guard(() => history("excelUndo"))}
            >
              {t("dtUndo")}
            </button>
            <button
              disabled={busy}
              onClick={() => guard(() => history("excelRedo"))}
            >
              {t("dtRedo")}
            </button>
            <button
              disabled={busy || !ops.length}
              onClick={() => guard(() => run(false))}
            >
              {t("dtPreview")}
            </button>
            <button
              className="primary"
              disabled={busy || !ops.length}
              onClick={() => guard(() => run(true))}
            >
              {t("dtApply")}
            </button>
          </div>
          {result && <CleanResult result={result} applied={applied} />}
        </>
      ) : (
        <Checks
          preview={preview}
          sheet={sheet}
          headers={headers}
          onError={setError}
        />
      )}
    </Modal>
  );
}

function CleanResult({
  result,
  applied,
}: {
  result: CleanResponse;
  applied: boolean;
}) {
  const { t } = useUI();
  return (
    <section className="panel" aria-label={t("dtResult")}>
      <h3>{t("dtResult")}</h3>
      {applied && <p className="notice">{t("dtApplied")}</p>}
      <p role="status">
        {t("dtRowsChange")
          .replace("{a}", String(result.rowsBefore))
          .replace("{b}", String(result.rowsAfter))}
      </p>
      <ul className="op-reports">
        {result.reports.map((r, i) => (
          <li key={i}>
            <strong>{r.label}</strong> — {r.changed} {t("dtChanged")},{" "}
            {r.removed} {t("dtRemoved")}
            {r.added ? `, ${r.added} ${t("dtAdded")}` : ""}
            {r.errors ? `, ${r.errors} ${t("dtErrors")}` : ""}
            {r.warnings.map((w) => (
              <p className="error-text" key={w}>
                {w}
              </p>
            ))}
            {!!r.examples.length && (
              <details>
                <summary>{t("dtExamples")}</summary>
                <Table
                  headers={[
                    t("dtRow"),
                    t("dtColumn"),
                    t("dtBefore"),
                    t("dtAfter"),
                  ]}
                  rows={r.examples.map((e) => [
                    e.row || "",
                    e.column,
                    e.before,
                    e.after,
                  ])}
                />
              </details>
            )}
          </li>
        ))}
      </ul>
      {!!result.sample.length && (
        <Table headers={result.headers} rows={result.sample} />
      )}
    </section>
  );
}

function Checks({
  preview,
  sheet,
  headers,
  onError,
}: {
  preview: Preview;
  sheet: string;
  headers: string[];
  onError: (message: string) => void;
}) {
  const { t, act, busy } = useUI();
  const [unique, setUnique] = useState<string[]>([]);
  const [required, setRequired] = useState<string[]>([]);
  const [idColumn, setIdColumn] = useState("");
  const [idKind, setIdKind] = useState<
    "ean13" | "ean8" | "upca" | "gtin14" | "barcode" | "sku"
  >("barcode");
  const [anomalies, setAnomalies] = useState(false);
  const [results, setResults] = useState<CheckResult[] | null>(null);
  const toggle = (
    list: string[],
    set: (v: string[]) => void,
    h: string,
    on: boolean,
  ) => set(on ? [...list, h] : list.filter((x) => x !== h));
  const checks: CheckSpec[] = [
    ...(unique.length ? [{ check: "unique" as const, columns: unique }] : []),
    ...(required.length
      ? [{ check: "required" as const, columns: required }]
      : []),
    ...(idColumn
      ? [{ check: "identifier" as const, column: idColumn, kind: idKind }]
      : []),
    ...(anomalies ? [{ check: "anomalies" as const }] : []),
  ];
  const picker = (
    label: string,
    list: string[],
    set: (v: string[]) => void,
  ) => (
    <fieldset className="checks">
      <legend>{label}</legend>
      {headers.map((h) => (
        <label key={h} className="inline-check">
          <input
            type="checkbox"
            checked={list.includes(h)}
            onChange={(e) => toggle(list, set, h, e.target.checked)}
          />
          {h}
        </label>
      ))}
    </fieldset>
  );
  return (
    <>
      <div className="form-grid">
        {picker(t("dtCheckUnique"), unique, setUnique)}
        {picker(t("dtCheckRequired"), required, setRequired)}
        <div className="field">
          <span>{t("dtCheckId")}</span>
          <select
            aria-label={t("f_column")}
            value={idColumn}
            onChange={(e) => setIdColumn(e.target.value)}
          >
            <option value="">—</option>
            {headers.map((h) => (
              <option key={h}>{h}</option>
            ))}
          </select>
          <select
            aria-label={t("f_kind")}
            value={idKind}
            onChange={(e) => setIdKind(e.target.value as typeof idKind)}
          >
            {(
              ["barcode", "ean13", "ean8", "upca", "gtin14", "sku"] as const
            ).map((k) => (
              <option key={k} value={k}>
                {k.toUpperCase()}
              </option>
            ))}
          </select>
        </div>
        <label className="inline-check">
          <input
            type="checkbox"
            checked={anomalies}
            onChange={(e) => setAnomalies(e.target.checked)}
          />
          {t("dtCheckAnomalies")}
        </label>
      </div>
      <div className="modal-actions">
        <button
          className="primary"
          disabled={busy || !checks.length}
          onClick={() => {
            onError("");
            void act<CheckResult[]>("excelCheck", {
              token: preview.token,
              sheet,
              checks,
            })
              .then(setResults)
              .catch((e) =>
                onError(e instanceof Error ? e.message : String(e)),
              );
          }}
        >
          {t("dtRunChecks")}
        </button>
      </div>
      {results?.map((r, i) => (
        <section className="panel" key={i}>
          <h3>{r.title}</h3>
          {r.total === 0 ? (
            <p role="status">{t("dtNoIssues")}</p>
          ) : (
            <>
              <p role="status">
                {t("dtIssues")}: {r.total}
                {r.total > r.issues.length ? ` (${t("dtFirst200")})` : ""}
              </p>
              <Table
                headers={[
                  t("dtRow"),
                  t("dtColumn"),
                  t("dtValue"),
                  t("dtMessage"),
                ]}
                rows={r.issues.map((x) => [
                  x.row,
                  x.column,
                  x.value,
                  x.message,
                ])}
              />
            </>
          )}
        </section>
      ))}
    </>
  );
}
