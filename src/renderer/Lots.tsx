import { HelpButton } from "./HoverHelp";
import { GuidedInput } from "./guidance";
import { useEffect, useState } from "react";
import type { LotRow, LotMovement } from "../shared/lots";
import { useQuery } from "./useQuery";
import { Field, Modal, Table, useUI } from "./ui";
const PAGE = 500;
const HISTORY_PAGE = 200;
export function LotsPanel() {
  const { t, quantity, data, period } = useUI();
  const [expiring, setExpiring] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [historyOffset, setHistoryOffset] = useState(0);
  const [includeEmpty, setIncludeEmpty] = useState(false);
  useEffect(() => { setOffset(0); setSelected(null); setHistoryOffset(0); }, [period.store, data.demo, expiring, search, includeEmpty]);
  const rows = useQuery<LotRow[]>(
    "lotBalances",
    { days: 30, expiring, search, includeEmpty, limit: PAGE, offset },
    [expiring, search, includeEmpty, offset],
  );
  const history = useQuery<LotMovement[]>(
    "lotMovements",
    { lot: selected ?? "none", limit: HISTORY_PAGE, offset: historyOffset },
    [selected, historyOffset],
  );
  const warnings = rows?.filter((r) => r.expired || r.soon).length ?? 0;
  return (
    <section className="panel">
      <h2>{t("lotTitle")}</h2>
      <p className="footnote">{t("lotHelp")}</p>
      {warnings > 0 && (
        <p className="notice" role="status">
          {t("lotExpiry")}: {warnings} · {t("lotExpired")} / {t("lotSoon")}
        </p>
      )}
      <Field label={t("lotSearch")}>
        <GuidedInput data-help-id="Lots.001"
          type="search"
          value={search}
          maxLength={100}
          onChange={(e) => {
            setSearch(e.target.value);
          }}
        />
      </Field>
      <Field label={t("lotIncludeEmpty")}><GuidedInput data-help-id="Lots.002" type="checkbox" checked={includeEmpty} onChange={e => setIncludeEmpty(e.target.checked)} /></Field>
      <Field label={t("lotAlerts")}>
        <GuidedInput data-help-id="Lots.003"
          type="checkbox"
          checked={expiring}
          onChange={(e) => setExpiring(e.target.checked)}
        />
      </Field>
      <Table
        headers={[
          t("store"),
          t("sku"),
          t("name"),
          t("lotCode"),
          t("lotSerials"),
          t("lotExpiry"),
          t("quantity"),
          t("actions"),
        ]}
        rows={(rows ?? []).map((r) => [
          r.storeName,
          r.sku,
          r.name,
          r.code,
          r.serial || "—",
          <span
            className={r.expired ? "error-text" : r.soon ? "notice" : ""}
            key="expiry"
          >
            {r.expiry ?? "—"}
            {r.expired
              ? " · " + t("lotExpired")
              : r.soon
                ? " · " + t("lotSoon")
                : ""}
          </span>,
          quantity(r.qty),
          <button data-help-id="Lots.004" key="history" onClick={() => setSelected(r.id)}>
            {t("lotHistory")}
          </button>,
        ])}
      />
      <div className="pagination">
        <HelpButton data-help-disabled-reason={(!offset) ? "Достигнута граница текущего списка или шага." : (!rows) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="Lots.005" disabled={!offset || !rows} onClick={() => setOffset(v => Math.max(0,v - PAGE))}>{t("previous")}</HelpButton>
        <span>{t("page")} {Math.floor(offset / PAGE) + 1}</span>
        <HelpButton data-help-disabled-reason={(!rows) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : (rows.length < PAGE) ? "Достигнута граница текущего списка или шага." : ""} data-help-id="Lots.006" disabled={!rows || rows.length < PAGE} onClick={() => setOffset(v => v + PAGE)}>{t("next")}</HelpButton>
      </div>
      {selected && (
        <Modal
          title={t("lotHistory")}
          close={() => {
            setSelected(null);
            setHistoryOffset(0);
          }}
        >
          <Table
            headers={[
              t("date"),
              t("store"),
              t("lotCode"),
              t("quantity"),
              t("stDocument"),
            ]}
            rows={(history ?? []).map((r) => [
              r.created,
              r.storeName,
              r.code,
              quantity(r.qty),
              r.document ?? "—",
            ])}
          />
          <div className="pagination">
            <HelpButton data-help-disabled-reason={(!historyOffset) ? "Достигнута граница текущего списка или шага." : (!history) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="Lots.007" disabled={!historyOffset || !history} onClick={() => setHistoryOffset(v => Math.max(0,v - HISTORY_PAGE))}>{t("previous")}</HelpButton>
            <span>{t("page")} {Math.floor(historyOffset / HISTORY_PAGE) + 1}</span>
            <HelpButton data-help-disabled-reason={(!history) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : (history.length < HISTORY_PAGE) ? "Достигнута граница текущего списка или шага." : ""} data-help-id="Lots.008" disabled={!history || history.length < HISTORY_PAGE} onClick={() => setHistoryOffset(v => v + HISTORY_PAGE)}>{t("next")}</HelpButton>
          </div>
        </Modal>
      )}
    </section>
  );
}
