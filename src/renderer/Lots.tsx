import { useState } from "react";
import type { LotRow, LotMovement } from "../shared/lots";
import { useQuery } from "./useQuery";
import { Field, Modal, Table, useUI } from "./ui";
const PAGE = 500;
const MAX = 5000;
const HISTORY_PAGE = 200;
const HISTORY_MAX = 1000;
export function LotsPanel() {
  const { t, quantity } = useUI();
  const [expiring, setExpiring] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  // Списки показываются порциями: «Показать ещё» увеличивает предел, пока он не достиг максимума запроса.
  const [limit, setLimit] = useState(PAGE);
  const [historyLimit, setHistoryLimit] = useState(HISTORY_PAGE);
  const rows = useQuery<LotRow[]>(
    "lotBalances",
    { days: 30, expiring, search, limit },
    [expiring, search, limit],
  );
  const history = useQuery<LotMovement[]>(
    "lotMovements",
    { lot: selected ?? "none", limit: historyLimit },
    [selected, historyLimit],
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
        <input
          type="search"
          value={search}
          maxLength={100}
          onChange={(e) => {
            setSearch(e.target.value);
            setLimit(PAGE);
          }}
        />
      </Field>
      <Field label={t("lotAlerts")}>
        <input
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
          <button key="history" onClick={() => setSelected(r.id)}>
            {t("lotHistory")}
          </button>,
        ])}
      />
      {rows && rows.length >= limit && limit < MAX && (
        <button onClick={() => setLimit((v) => Math.min(MAX, v + PAGE))}>
          {t("lotMore")}
        </button>
      )}
      {selected && (
        <Modal
          title={t("lotHistory")}
          close={() => {
            setSelected(null);
            setHistoryLimit(HISTORY_PAGE);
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
          {history && history.length >= historyLimit && historyLimit < HISTORY_MAX && (
            <button
              onClick={() =>
                setHistoryLimit((v) => Math.min(HISTORY_MAX, v + HISTORY_PAGE))
              }
            >
              {t("lotMore")}
            </button>
          )}
        </Modal>
      )}
    </section>
  );
}
