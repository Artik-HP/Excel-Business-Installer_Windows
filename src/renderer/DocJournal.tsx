import { HelpButton } from "./HoverHelp";
import { GuidedInput } from "./guidance";
import { useState } from "react";
import {
  numberedKinds,
  type DocBuild,
  type JournalRow,
  type NumberedKind,
} from "../shared/documents";
import { LIST_LIMIT_MAX, LIST_PAGE } from "../shared/limits";
import { DocPreview } from "./DocPreview";
import { QueryStatus } from "./QueryStatus";
import { useQueryState } from "./useQuery";
import type { Key } from "./i18n";
import { Modal, MoreRows, Table, useUI, errorText } from "./ui";

/** Подпись вида нумерованного документа в списках. */
export const numberedLabel = (kind: NumberedKind): Key =>
  kind === "offer"
    ? "docK_offer"
    : kind === "invoice"
      ? "docK_invoice"
      : (kind as Key);

/** Журнал сформированных документов: открыть, сохранить в файл или отменить. */
export function DocJournal() {
  const { t, act, busy, confirm } = useUI();
  const [kind, setKind] = useState<NumberedKind | "">("");
  const [status, setStatus] = useState<JournalRow["status"] | "">("");
  const [search, setSearch] = useState("");
  // Журнал отдаёт самые новые документы не больше `limit`; «ровно столько, сколько запрошено» значит «возможно, есть ещё».
  const [limit, setLimit] = useState(LIST_PAGE);
  const [open, setOpen] = useState<DocBuild | null>(null);
  const [error, setError] = useState("");
  const query = useQueryState<JournalRow[]>("docJournal", {
    kind: kind || undefined,
    status: status || undefined,
    search: search.trim(),
    limit,
  });
  const rows = query.data ?? [];
  const fail = (e: unknown) => setError(errorText(e));
  const show = (row: JournalRow) =>
    void act<DocBuild>("docBuild", {
      source: { kind: "journal", id: row.id },
      lang: row.lang,
    })
      .then(setOpen)
      .catch(fail);
  const file = (action: "docPdf" | "docXlsx", row: JournalRow) =>
    void act(action, {
      source: { kind: "journal", id: row.id },
      lang: row.lang,
    }).catch(fail);
  return (
    <section className="panel">
      <p className="footnote">{t("docJournalHint")}</p>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="toolbar">
        <GuidedInput
          data-help-id="DocJournal.006"
          type="search"
          aria-label={t("docJournalSearch")}
          placeholder={t("docJournalSearch")}
          value={search}
          maxLength={300}
          onChange={(e) => {
            setSearch(e.target.value);
            setLimit(LIST_PAGE);
          }}
        />
        <label className="inline-check">
          {t("docJournalFilter")}
          <select data-help-id="DocJournal.001"
            aria-label={t("docJournalFilter")}
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as NumberedKind | "");
              setLimit(LIST_PAGE);
            }}
          >
            <option value="">{t("docAllKinds")}</option>
            {numberedKinds.map((k) => (
              <option key={k} value={k}>
                {t(numberedLabel(k))}
              </option>
            ))}
          </select>
        </label>
        <label className="inline-check">
          {t("docStatus")}
          <select
            data-help-id="DocJournal.007"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as JournalRow["status"] | "");
              setLimit(LIST_PAGE);
            }}
          >
            <option value="">{t("docAllStatuses")}</option>
            <option value="issued">{t("docStatus_issued")}</option>
            <option value="cancelled">{t("docStatus_cancelled")}</option>
          </select>
        </label>
      </div>
      <QueryStatus query={query} />
      {query.data && rows.length === 0 && (
        <p>{t(kind || status || search.trim() ? "docJournalNoMatches" : "docJournalEmpty")}</p>
      )}
      {rows.length > 0 && (
        <Table
          headers={[
            t("docNumber"),
            t("docTitle"),
            t("docDate"),
            t("docStatus"),
            "",
          ]}
          rows={rows.map((r) => [
            <code key="n">{r.number}</code>,
            r.title,
            new Date(r.created).toLocaleString(),
            <span
              key="s"
              data-help-status={r.status} data-help-status-topic="document" tabIndex={0} className={"badge " + (r.status === "issued" ? "green" : "amber")}
            >
              {t(`docStatus_${r.status}` as Key)}
            </span>,
            <span key="a" className="row-actions">
              <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="DocJournal.002" disabled={busy} onClick={() => show(r)}>
                {t("docOpen")}
              </HelpButton>
              <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="DocJournal.003"
                disabled={busy}
                aria-label={`${t("docPdf")}: ${r.number}`}
                onClick={() => file("docPdf", r)}
              >
                PDF
              </HelpButton>
              <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="DocJournal.004"
                disabled={busy}
                aria-label={`${t("docXlsx")}: ${r.number}`}
                onClick={() => file("docXlsx", r)}
              >
                XLSX
              </HelpButton>
              {r.status === "issued" && (
                <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="DocJournal.005"
                  disabled={busy}
                  aria-label={`${t("docCancel")}: ${r.number}`}
                  onClick={() =>
                    void confirm(t("docCancelConfirm")).then((yes) => {
                      if (yes) {
                        setError("");
                        void act("docCancel", { id: r.id })
                          .then(query.retry)
                          .catch(fail);
                      }
                    })
                  }
                >
                  {t("docCancel")}
                </HelpButton>
              )}
            </span>,
          ])}
        />
      )}
      <MoreRows
        shown={rows.length}
        limit={limit}
        max={LIST_LIMIT_MAX}
        onMore={() => setLimit((n) => Math.min(n + LIST_PAGE, LIST_LIMIT_MAX))}
      />
      {open && (
        <Modal title={open.title} close={() => setOpen(null)}>
          <DocPreview build={open} />
        </Modal>
      )}
    </section>
  );
}
