import { HelpButton } from "./HoverHelp";
import { useEffect, useState } from "react";
import type { DbInfo, IntegrityReport } from "../shared/system";
import { useUI, Modal, errorText } from "./ui";
import { BackgroundPanel } from "./Background";
import { UpdatesPanel } from "./UpdatesPanel";

// Версия схемы, сведения о миграциях и проверка целостности базы (read-only).
export function SystemPanel() {
  const { t, act, data, busy } = useUI();
  const [info, setInfo] = useState<DbInfo | null>(null);
  const [report, setReport] = useState<IntegrityReport | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let valid = true;
    void window.storeflow
      .call<DbInfo>("dbInfo", {})
      .then((value) => {
        if (valid) setInfo(value);
      })
      .catch((e) => {
        if (valid) setError(errorText(e));
      });
    return () => {
      valid = false;
    };
  }, [data.demo, data.audit.length]);
  return (
    <>
      <BackgroundPanel />
      <UpdatesPanel />
      <section className="panel" aria-label={t("systemPanel")}>
        <h2>{t("systemPanel")}</h2>
        {error && <p className="error-text">{error}</p>}
        {info && (
          <p>
            {t("schemaVersion")}: <b>{info.version}</b> / {info.latest} ·{" "}
            {t("dataKind")}: {t(info.kind)} · {t("lastMigration")}:{" "}
            {info.lastMigrationBackup ?? t("none")}
          </p>
        )}
        <div className="toolbar">
          <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="SystemPanel.001"
            disabled={busy}
            onClick={() => {
              void act<IntegrityReport>("integrityCheck")
                .then(setReport)
                .catch((e) => setError(errorText(e)));
            }}
          >
            {t("integrityCheck")}
          </HelpButton>
        </div>
        {report && (
          <Modal title={t("integrityCheck")} close={() => setReport(null)}>
            <p role="status">
              {report.ok ? t("integrityOk") : t("integrityBad")}
            </p>
            {!report.ok && (
              <ul>
                {report.issues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            )}
            <p className="footnote">
              {t("schemaVersion")}: {report.version} · {t("checkedAt")}:{" "}
              {new Date(report.checkedAt).toLocaleString()}
            </p>
            {info && (
              <details>
                <summary data-help-id="SystemPanel.002">{t("tablesTitle")}</summary>
                <ul>
                  {info.tables.map((tb) => (
                    <li key={tb.name}>
                      {tb.name}: {tb.rows}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <div className="modal-actions">
              <button data-help-id="SystemPanel.003" className="primary" onClick={() => setReport(null)}>
                {t("close")}
              </button>
            </div>
          </Modal>
        )}
      </section>
    </>
  );
}
