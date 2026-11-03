import { HelpButton } from "./HoverHelp";
import { GuidedInput, GuidedTextarea } from "./guidance";
import { useState } from "react";
import {
  excelVersions,
  excelProfiles,
  formulaProviders,
  type ExcelVersion,
  type FormulaProvider,
  type FormulaSyntax,
  type FormulaCheck,
} from "../shared/excel-compatibility";
import type { Preview } from "../shared/contracts";
import { Field, Modal, useUI, errorText } from "./ui";

export function FormulaWorkspace({
  preview,
  sheet,
  close,
}: {
  preview: Preview | null;
  sheet: string;
  close: () => void;
}) {
  const { t, act, busy } = useUI();
  const [version, setVersion] = useState<ExcelVersion>("2007");
  const [provider, setProvider] = useState<FormulaProvider>("oreate");
  const [task, setTask] = useState(t("fxExampleTask"));
  const [headers, setHeaders] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [formula, setFormula] = useState("=IFERROR(ROUNDUP(MAX(0,10-3),0),0)");
  const [syntax, setSyntax] = useState<FormulaSyntax>("en");
  const [cell, setCell] = useState("D2");
  const [check, setCheck] = useState<FormulaCheck | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const run = (fn: () => Promise<unknown>) => {
    setError("");
    setMessage("");
    void fn().catch((e) => setError(errorText(e)));
  };
  return (
    <Modal title={t("fxTitle")} close={close}>
      <fieldset disabled={busy} className="formula-fields">
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
        {message && <p role="status">{message}</p>}
        <div className="form-grid">
          <Field label={t("fxVersion")}>
            <select data-help-id="FormulaWorkspace.001"
              value={version}
              onChange={(e) => {
                setVersion(e.target.value as ExcelVersion);
                setCheck(null);
                setPrompt("");
              }}
            >
              {excelVersions.map((v) => (
                <option key={v} value={v}>
                  {excelProfiles[v].label} ·{" "}
                  {excelProfiles[v].applicationVersion}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("fxProvider")}>
            <select data-help-id="FormulaWorkspace.002"
              value={provider}
              onChange={(e) => setProvider(e.target.value as FormulaProvider)}
            >
              {Object.entries(formulaProviders).map(([id, p]) => (
                <option key={id} value={id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <p className="footnote">{t("fxProfileHint")}</p>
        <Field label={t("fxTask")}>
          <GuidedTextarea data-help-id="FormulaWorkspace.003"
            rows={3}
            maxLength={4000}
            value={task}
            onChange={(e) => {
              setTask(e.target.value);
              setPrompt("");
            }}
          />
        </Field>
        {preview && (
          <label className="check">
            <GuidedInput data-help-id="FormulaWorkspace.004"
              type="checkbox"
              checked={headers}
              onChange={(e) => {
                setHeaders(e.target.checked);
                setPrompt("");
              }}
            />
            {t("fxHeaders")}
          </label>
        )}
        <p className="notice">{t("fxPrivacy")}</p>
        <div className="toolbar">
          <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!task.trim()) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="FormulaWorkspace.005"
            disabled={busy || !task.trim()}
            onClick={() =>
              run(async () => {
                const response = await act<{ prompt: string }>(
                  "excelFormulaPrompt",
                  {
                    version,
                    task,
                    headers: headers
                      ? (
                          preview?.sheets.find((s) => s.name === sheet)
                            ?.headers ?? []
                        )
                          .slice(0, 200)
                          .map((h) => h.slice(0, 300))
                      : [],
                  },
                );
                setPrompt(response.prompt);
              })
            }
          >
            {t("fxPrepare")}
          </HelpButton>
          <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!prompt) ? "Заполните обязательные значения этой формы и проверьте их допустимость." : ""} data-help-id="FormulaWorkspace.006"
            disabled={busy || !prompt}
            onClick={() =>
              run(async () => {
                await act("excelFormulaCopy", { prompt });
                setMessage(t("fxCopied"));
              })
            }
          >
            {t("fxCopy")}
          </HelpButton>
          <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="FormulaWorkspace.007"
            disabled={busy}
            onClick={() =>
              run(() => act("excelFormulaProviderOpen", { provider }))
            }
          >
            {t("fxOpen")} · {formulaProviders[provider].name}
          </HelpButton>
        </div>
        {prompt && (
          <Field label={t("fxPrompt")}>
            <GuidedTextarea data-help-id="FormulaWorkspace.008" rows={7} readOnly value={prompt} />
          </Field>
        )}
        <p className="footnote">{t("fxExample")}</p>
        <Field label={t("fxSyntax")}>
          <select data-help-id="FormulaWorkspace.009"
            value={syntax}
            onChange={(e) => {
              setSyntax(e.target.value as FormulaSyntax);
              setCheck(null);
            }}
          >
            <option value="en">{t("fxEnglish")}</option>
            <option value="ru">{t("fxRussian")}</option>
          </select>
        </Field>
        <Field label={t("fxFormula")}>
          <GuidedTextarea data-help-id="FormulaWorkspace.010"
            rows={3}
            maxLength={9000}
            value={formula}
            onChange={(e) => {
              setFormula(e.target.value);
              setCheck(null);
            }}
          />
        </Field>
        <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!formula.trim()) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="FormulaWorkspace.011"
          disabled={busy || !formula.trim()}
          onClick={() =>
            run(async () =>
              setCheck(
                await act<FormulaCheck>("excelFormulaCheck", {
                  version,
                  formula,
                  syntax,
                }),
              ),
            )
          }
        >
          {t("fxCheck")}
        </HelpButton>
        <p className="footnote">{t("fxLimit")}</p>
        {check && (
          <section aria-label={t("fxNormalized")} className="notice">
            <p role="status">
              {check.compatible ? t("fxReady") : t("fxBlocked")}
            </p>
            {check.normalized && (
              <pre className="formula-result">{check.normalized}</pre>
            )}
            {!!check.issues.length && (
              <ul>
                {check.issues.map((issue, i) => (
                  <li key={i}>{issue}</li>
                ))}
              </ul>
            )}
            {!!check.notes.length && (
              <>
                <p>{t("fxNotes")}</p>
                <ul data-testid="formula-notes">
                  {check.notes.map((note, i) => (
                    <li key={i}>{note}</li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}
        <Field label={t("fxCell")}>
          <GuidedInput data-help-id="FormulaWorkspace.012"
            value={cell}
            maxLength={9}
            onChange={(e) => setCell(e.target.value.toUpperCase())}
          />
        </Field>
        <p className="footnote">{t("fxExportHint")}</p>
        {preview?.modified && <p role="note">{t("fxWorkingExport")}</p>}
        <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!check?.compatible) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : (!/^[A-Z]{1,3}[1-9]\d{0,5}$/.test(cell)) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="FormulaWorkspace.013"
          className="primary"
          disabled={
            busy || !check?.compatible || !/^[A-Z]{1,3}[1-9]\d{0,5}$/.test(cell)
          }
          onClick={() =>
            run(async () => {
              const saved = await act("excelFormulaExport", {
                version,
                formula,
                syntax,
                cell,
                token: preview?.token,
                sheet: preview ? sheet : undefined,
                confirm: true,
              });
              if (saved) setMessage(t("fxSaved"));
            })
          }
        >
          {t(preview?.modified ? "fxExportWorking" : "fxExport")}
        </HelpButton>
      </fieldset>
    </Modal>
  );
}
