import { HelpButton } from "./HoverHelp";
import { GuidedInput } from "./guidance";
import { useEffect, useState } from "react";
import type { Action, Preview, Product } from "../shared/contracts";
import type {
  PurchaseDetail,
  PurchaseOrderRow,
  PurchaseStatus,
  Reconciliation,
} from "../shared/purchasing";
import { purchaseStatuses } from "../shared/purchasing";
import { scaled } from "../core/numbers";
import { autoMapping } from "../core/table/aliases";
import { LIST_LIMIT_MAX, LIST_PAGE } from "../shared/limits";
import type { Key } from "./i18n";
import { Field, Modal, MoreRows, Table, useUI, errorText } from "./ui";
import { QueryStatus } from "./QueryStatus";
import { useQueryState } from "./useQuery";

// Заказы поставщикам: список, редактор черновика, карточка с действиями, приёмка, сверка.
const swallow = () => {};
const statusBadge = (s: PurchaseStatus) =>
  s === "received" ? "green" : s === "partial" || s === "sent" ? "amber" : "";

type View =
  | { kind: "detail"; id: string }
  | { kind: "editor"; detail?: PurchaseDetail }
  | null;

export function OrdersTab({
  openId,
  onOpened,
}: {
  openId: string | null;
  onOpened: () => void;
}) {
  const { t, data, money } = useUI();
  const [status, setStatus] = useState("all");
  const [supplier, setSupplier] = useState("");
  const [number, setNumber] = useState("");
  // Список отдаёт самые новые заказы не больше `limit`: «ровно столько, сколько запрошено» значит «возможно, есть ещё».
  const [limit, setLimit] = useState(LIST_PAGE);
  const [view, setView] = useState<View>(null);
  const query = useQueryState<PurchaseOrderRow[]>("purchases", {
    status, supplier: supplier || undefined, number: number.trim(), limit, store: undefined,
  });
  const rows = query.data ?? [];
  useEffect(() => {
    if (openId) {
      setView({ kind: "detail", id: openId });
      onOpened();
    }
  }, [openId]);
  return (
    <>
      <div className="toolbar">
        <button data-help-id="PurchaseOrders.001" className="primary" onClick={() => setView({ kind: "editor" })}>
          {t("poNew")}
        </button>
        <GuidedInput data-help-topic="orders" type="search" aria-label={t("poSearchNumber")}
          placeholder={t("poSearchNumber")} value={number} maxLength={200}
          onChange={(e) => { setNumber(e.target.value); setLimit(LIST_PAGE); }} />
        <select data-help-id="PurchaseOrders.002"
          aria-label={t("status")}
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setLimit(LIST_PAGE);
          }}
        >
          <option value="all">{t("poStatusAll")}</option>
          <option value="open">{t("poStatusOpen")}</option>
          {purchaseStatuses.map((s) => (
            <option key={s} value={s}>
              {t(`poStatus_${s}` as Key)}
            </option>
          ))}
        </select>
        <select data-help-id="PurchaseOrders.003"
          aria-label={t("supplier")}
          value={supplier}
          onChange={(e) => {
            setSupplier(e.target.value);
            setLimit(LIST_PAGE);
          }}
        >
          <option value="">{t("poAllSuppliers")}</option>
          {data.suppliers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>
      <QueryStatus query={query} />
      <section className="panel no-padding">
        {query.data && !rows.length && (
          <p className="pad">{t("poNoOrders")}</p>
        )}
        {rows.length > 0 && (
          <Table
            headers={[
              t("poNumber"),
              t("supplier"),
              t("store"),
              t("status"),
              t("date"),
              t("poExpected"),
              t("poLines"),
              t("poTotal"),
              t("poProgress"),
              t("actions"),
            ]}
            rows={rows.map((o) => [
              <strong key="n">{o.number}</strong>,
              o.supplierName,
              o.storeName,
              <span key="s" className={"badge " + statusBadge(o.status)}>
                {t(`poStatus_${o.status}` as Key)}
              </span>,
              new Date(o.created).toLocaleDateString(),
              o.expected ?? "—",
              o.lines,
              money(o.total),
              o.total
                ? `${Math.round((o.receivedValue * 100) / o.total)}%`
                : "—",
              <button data-help-id="PurchaseOrders.004"
                key="o"
                onClick={() => setView({ kind: "detail", id: o.id })}
              >
                {t("poOpen")}
              </button>,
            ])}
          />
        )}
        <MoreRows
          shown={rows.length}
          limit={limit}
          max={LIST_LIMIT_MAX}
          onMore={() => setLimit((n) => Math.min(n + LIST_PAGE, LIST_LIMIT_MAX))}
        />
      </section>
      {view?.kind === "detail" && (
        <PurchaseDetailModal
          id={view.id}
          close={() => setView(null)}
          onEdit={(detail) => setView({ kind: "editor", detail })}
        />
      )}
      {view?.kind === "editor" && (
        <PurchaseEditor
          detail={view.detail}
          close={() => setView(null)}
          onSaved={(d) => setView({ kind: "detail", id: d.order.id })}
        />
      )}
    </>
  );
}

type EditorLine = {
  product: string;
  sku: string;
  name: string;
  unit: string;
  qty: string;
  price: string;
};

function PurchaseEditor({
  detail,
  close,
  onSaved,
}: {
  detail?: PurchaseDetail;
  close: () => void;
  onSaved: (d: PurchaseDetail) => void;
}) {
  const { t, act, busy, data } = useUI();
  const suppliers = data.suppliers.filter(
    (s) => s.active || s.id === detail?.order.supplier,
  );
  const stores = data.stores.filter(
    (s) => s.active || s.id === detail?.order.store,
  );
  const [supplier, setSupplier] = useState(
    detail?.order.supplier ?? suppliers[0]?.id ?? "",
  );
  const [store, setStore] = useState(
    detail?.order.store ?? stores[0]?.id ?? "",
  );
  const [expected, setExpected] = useState(detail?.order.expected ?? "");
  const [note, setNote] = useState(detail?.order.note ?? "");
  const [lines, setLines] = useState<EditorLine[]>(
    detail?.lines.map((l) => ({
      product: l.product,
      sku: l.sku,
      name: l.name,
      unit: l.unit,
      qty: String(l.qty / 1000),
      price: String(l.price / 100),
    })) ?? [],
  );
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Product[]>([]);
  const [pick, setPick] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (!query.trim()) {
      setFound([]);
      return;
    }
    const timer = setTimeout(() => {
      void act<Product[]>("productSearch", { search: query })
        .then(setFound)
        .catch(swallow);
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);
  const set = (i: number, patch: Partial<EditorLine>) =>
    setLines((l) => l.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  async function save() {
    if (!supplier || !store) throw new Error(t("poNeedSupplier"));
    if (!lines.length) throw new Error(t("poNeedLines"));
    const d = await act<PurchaseDetail>("purchaseSave", {
      id: detail?.order.id,
      supplier,
      store,
      note,
      expected: expected || undefined,
      lines: lines.map((l) => ({
        product: l.product,
        qty: scaled(l.qty || "0", 3),
        price: l.price.trim() ? scaled(l.price, 2) : undefined,
      })),
    });
    onSaved(d);
  }
  return (
    <Modal title={t("poEditor")} close={close}>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="form-grid">
        <Field label={t("supplier")}>
          <select data-help-id="PurchaseOrders.005"
            value={supplier}
            onChange={(e) => setSupplier(e.target.value)}
          >
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("store")}>
          <select data-help-id="PurchaseOrders.006" value={store} onChange={(e) => setStore(e.target.value)}>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("poExpectedDate")}>
          <GuidedInput data-help-id="PurchaseOrders.007"
            type="date"
            value={expected}
            onChange={(e) => setExpected(e.target.value)}
          />
        </Field>
        <Field label={t("poNote")}>
          <GuidedInput data-help-id="PurchaseOrders.008"
            maxLength={2000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
      </div>
      <div className="toolbar">
        <GuidedInput data-help-id="PurchaseOrders.009"
          aria-label={t("stFindProduct")}
          placeholder={t("stFindProduct")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select data-help-id="PurchaseOrders.010"
          aria-label={t("products")}
          value={pick}
          onChange={(e) => setPick(e.target.value)}
        >
          <option value="">—</option>
          {found.map((p) => (
            <option key={p.id} value={p.id}>
              {p.sku} · {p.name}
            </option>
          ))}
        </select>
        <HelpButton data-help-disabled-reason={(!pick) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : (lines.some((l) => l.product === pick)) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="PurchaseOrders.011"
          type="button"
          disabled={!pick || lines.some((l) => l.product === pick)}
          onClick={() => {
            const p = found.find((x) => x.id === pick);
            if (!p) return;
            setLines((l) => [
              ...l,
              {
                product: p.id,
                sku: p.sku,
                name: p.name,
                unit: p.unit,
                qty: "1",
                price: "",
              },
            ]);
            setPick("");
          }}
        >
          {t("poAddLine")}
        </HelpButton>
      </div>
      {!!lines.length && (
        <Table
          headers={[
            t("sku"),
            t("name"),
            t("quantity"),
            t("poPriceUnit"),
            t("actions"),
          ]}
          rows={lines.map((l, i) => [
            <code key="s">{l.sku}</code>,
            l.name,
            <GuidedInput data-help-id="PurchaseOrders.012"
              key="q"
              className="narrow"
              inputMode="decimal"
              aria-label={`${t("quantity")} ${l.sku}`}
              value={l.qty}
              onChange={(e) => set(i, { qty: e.target.value })}
            />,
            <GuidedInput data-help-id="PurchaseOrders.013"
              key="p"
              className="narrow"
              inputMode="decimal"
              aria-label={`${t("poPriceUnit")} ${l.sku}`}
              placeholder={t("poPriceAuto")}
              value={l.price}
              onChange={(e) => set(i, { price: e.target.value })}
            />,
            <button data-help-id="PurchaseOrders.014"
              key="r"
              type="button"
              onClick={() => setLines((x) => x.filter((_, j) => j !== i))}
            >
              {t("ruleRemove")}
            </button>,
          ])}
        />
      )}
      <div className="modal-actions">
        <button data-help-id="PurchaseOrders.015" type="button" onClick={close}>
          {t("cancel")}
        </button>
        <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="PurchaseOrders.016"
          className="primary"
          disabled={busy}
          onClick={() =>
            void save().catch((e) =>
              setError(errorText(e)),
            )
          }
        >
          {t("poSaveDraft")}
        </HelpButton>
      </div>
    </Modal>
  );
}

export function PurchaseDetailModal({
  id,
  close,
  onEdit,
}: {
  id: string;
  close: () => void;
  onEdit?: (d: PurchaseDetail) => void;
}) {
  const { t, act, busy, confirm, data, money, quantity } = useUI();
  const [d, setD] = useState<PurchaseDetail | null>(null);
  const [error, setError] = useState("");
  const [sub, setSub] = useState<"receive" | "reconcile" | null>(null);
  const fail = (e: unknown) =>
    setError(errorText(e));
  useEffect(() => {
    void act<PurchaseDetail>("purchase", { id }).then(setD).catch(fail);
  }, [id, data]);
  const step = (action: Action, ask?: Key, extra: object = {}) =>
    void (async () => {
      setError("");
      if (ask && !(await confirm(t(ask)))) return;
      const r = await act<PurchaseDetail | null>(action, { id, ...extra });
      if (r) setD(r);
      else close();
    })().catch(fail);
  if (!d)
    return (
      <Modal title={t("poEditor")} close={close}>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
      </Modal>
    );
  const o = d.order;
  const s = o.status;
  const canReceive = s === "approved" || s === "sent" || s === "partial";
  return (
    <Modal title={`${t("poEditor")} ${o.number}`} close={close}>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <p>
        <span className={"badge " + statusBadge(s)}>
          {t(`poStatus_${s}` as Key)}
        </span>{" "}
        <strong>{o.supplierName}</strong> → {o.storeName}
        {o.expected && (
          <>
            {" "}
            · {t("poExpected")}: {o.expected}
          </>
        )}
      </p>
      {o.note && <p className="footnote">{o.note}</p>}
      {d.warnings.includes("belowMinOrder") && (
        <p className="notice">
          {t("poBelowMinWarn").replace("{n}", money(d.minOrder))}
        </p>
      )}
      {d.warnings.includes("overdue") && (
        <p className="notice">{t("poOverdue")}</p>
      )}
      <Table
        headers={[
          t("sku"),
          t("name"),
          t("poSupplierCode"),
          t("poOrdered"),
          t("poPriceUnit"),
          t("poColSum"),
          t("poReceivedQty"),
          t("poRemaining"),
        ]}
        rows={[
          ...d.lines.map((l) => [
            <code key="s">{l.sku}</code>,
            l.name,
            l.code || "—",
            `${quantity(l.qty)} ${t(l.unit as Key)}`,
            money(l.price),
            money(l.amount),
            quantity(l.received),
            quantity(l.qty - l.received),
          ]),
          [
            "",
            <strong key="t">{t("poTotal")}</strong>,
            "",
            "",
            "",
            <strong key="v">{money(o.total)}</strong>,
            "",
            "",
          ],
        ]}
      />
      {!!d.receipts.length && (
        <>
          <h3>{t("poReceipts")}</h3>
          <Table
            headers={[t("date"), t("poInvoice"), t("poColSum")]}
            rows={d.receipts.map((r) => [
              new Date(r.created).toLocaleString(),
              r.invoice || "—",
              money(r.total),
            ])}
          />
        </>
      )}
      <div className="modal-actions wrap">
        {s === "draft" && (
          <>
            {onEdit && <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="PurchaseOrders.017" disabled={busy} onClick={() => onEdit(d)}>
              {t("poEdit")}
            </HelpButton>}
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="PurchaseOrders.018"
              disabled={busy}
              onClick={() => step("purchaseDelete", "poDeleteConfirm")}
            >
              {t("poDelete")}
            </HelpButton>
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!o.lines) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="PurchaseOrders.019"
              className="primary"
              disabled={busy || !o.lines}
              onClick={() => step("purchaseApprove")}
            >
              {t("poApprove")}
            </HelpButton>
          </>
        )}
        {s === "approved" && (
          <>
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="PurchaseOrders.020" disabled={busy} onClick={() => step("purchaseReopen")}>
              {t("poReopen")}
            </HelpButton>
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="PurchaseOrders.021"
              className="primary"
              disabled={busy}
              onClick={() =>
                step("purchaseSend", "poSendConfirm", { confirm: true })
              }
            >
              {t("poSend")}
            </HelpButton>
          </>
        )}
        {canReceive && (
          <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="PurchaseOrders.022"
            className={s === "approved" ? "" : "primary"}
            disabled={busy}
            onClick={() => setSub("receive")}
          >
            {t("poReceive")}
          </HelpButton>
        )}
        {s === "partial" && (
          <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="PurchaseOrders.023"
            disabled={busy}
            onClick={() => step("purchaseClose", "poCloseConfirm")}
          >
            {t("poClose")}
          </HelpButton>
        )}
        {(s === "draft" || s === "approved" || s === "sent") && (
          <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="PurchaseOrders.024"
            disabled={busy}
            onClick={() => step("purchaseCancel", "poCancelConfirm")}
          >
            {t("poCancel")}
          </HelpButton>
        )}
        <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!o.lines) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="PurchaseOrders.025"
          disabled={busy || !o.lines}
          onClick={() =>
            void act("purchaseExport", { id }).catch((e) => fail(e))
          }
        >
          {t("poExport")}
        </HelpButton>
        <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!o.lines) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="PurchaseOrders.026"
          disabled={busy || !o.lines}
          onClick={() =>
            void act("docPdf", {
              source: { kind: "purchaseOrder", id },
              lang:
                data.settings.language === "uk" ||
                data.settings.language === "en"
                  ? data.settings.language
                  : "ru",
            }).catch((e) => fail(e))
          }
        >
          {t("docPdf")}
        </HelpButton>
        <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!o.lines) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="PurchaseOrders.027" disabled={busy || !o.lines} onClick={() => setSub("reconcile")}>
          {t("poReconcile")}
        </HelpButton>
      </div>
      {sub === "receive" && (
        <ReceiveForm
          detail={d}
          close={() => setSub(null)}
          onDone={(next) => {
            setD(next);
            setSub(null);
          }}
        />
      )}
      {sub === "reconcile" && (
        <ReconcileForm detail={d} close={() => setSub(null)} />
      )}
    </Modal>
  );
}

function ReceiveForm({
  detail,
  close,
  onDone,
}: {
  detail: PurchaseDetail;
  close: () => void;
  onDone: (d: PurchaseDetail) => void;
}) {
  const { t, act, busy, quantity } = useUI();
  // Один идентификатор на форму: повторное нажатие не удвоит приёмку.
  const [receipt] = useState(() => crypto.randomUUID());
  const rows = detail.lines.filter((l) => l.qty > l.received);
  const [qtys, setQtys] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      rows.map((l) => [l.product, String((l.qty - l.received) / 1000)]),
    ),
  );
  const [prices, setPrices] = useState<Record<string, string>>(() =>
    Object.fromEntries(rows.map((l) => [l.product, String(l.price / 100)])),
  );
  const [invoice, setInvoice] = useState("");
  const [error, setError] = useState("");
  async function submit() {
    const lines = rows
      .map((l) => ({
        product: l.product,
        qty: scaled(qtys[l.product] || "0", 3),
        price: scaled(prices[l.product] || "0", 2),
      }))
      .filter((l) => l.qty > 0);
    if (!lines.length) throw new Error(t("poNothingToReceive"));
    onDone(
      await act<PurchaseDetail>("purchaseReceive", {
        id: detail.order.id,
        receipt,
        invoice,
        lines,
      }),
    );
  }
  return (
    <Modal title={t("poReceiveTitle")} close={close}>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <p className="footnote">{t("poReceiveHint")}</p>
      <Field label={t("poInvoice")}>
        <GuidedInput data-help-id="PurchaseOrders.028"
          maxLength={100}
          value={invoice}
          onChange={(e) => setInvoice(e.target.value)}
        />
      </Field>
      <Table
        headers={[
          t("sku"),
          t("name"),
          t("poRemaining"),
          t("poReceiveNow"),
          t("poReceivePrice"),
        ]}
        rows={rows.map((l) => [
          <code key="s">{l.sku}</code>,
          l.name,
          `${quantity(l.qty - l.received)} ${t(l.unit as Key)}`,
          <GuidedInput data-help-id="PurchaseOrders.029"
            key="q"
            className="narrow"
            inputMode="decimal"
            aria-label={`${t("poReceiveNow")} ${l.sku}`}
            value={qtys[l.product] ?? ""}
            onChange={(e) =>
              setQtys((m) => ({ ...m, [l.product]: e.target.value }))
            }
          />,
          <GuidedInput data-help-id="PurchaseOrders.030"
            key="p"
            className="narrow"
            inputMode="decimal"
            aria-label={`${t("poReceivePrice")} ${l.sku}`}
            value={prices[l.product] ?? ""}
            onChange={(e) =>
              setPrices((m) => ({ ...m, [l.product]: e.target.value }))
            }
          />,
        ])}
      />
      <div className="modal-actions">
        <button data-help-id="PurchaseOrders.031" type="button" onClick={close}>
          {t("cancel")}
        </button>
        <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="PurchaseOrders.032"
          className="primary"
          disabled={busy}
          onClick={() =>
            void submit().catch((e) =>
              setError(errorText(e)),
            )
          }
        >
          {t("poReceiveBtn")}
        </HelpButton>
      </div>
    </Modal>
  );
}

function ReconcileForm({
  detail,
  close,
}: {
  detail: PurchaseDetail;
  close: () => void;
}) {
  const { t, act, busy, money, quantity } = useUI();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [sheet, setSheet] = useState("");
  const [map, setMap] = useState({ sku: "", quantity: "", price: "" });
  const [result, setResult] = useState<Reconciliation | null>(null);
  const [error, setError] = useState("");
  const fail = (e: unknown) =>
    setError(errorText(e));
  const headers = preview?.sheets.find((s) => s.name === sheet)?.headers ?? [];
  function guess(sheetHeaders: string[]) {
    const auto = autoMapping(sheetHeaders);
    setMap({
      sku: auto.sku,
      quantity: auto.quantity,
      price: auto.price || auto.cost,
    });
  }
  async function choose() {
    const p = await act<Preview | null>("excelOpen", {});
    if (!p) return;
    setPreview(p);
    setSheet(p.sheets[0].name);
    guess(p.sheets[0].headers);
    setResult(null);
  }
  async function run(exportReport: boolean) {
    if (!preview) return;
    setError("");
    const r = await act<Reconciliation | null>("purchaseReconcile", {
      id: detail.order.id,
      token: preview.token,
      sheet,
      mapping: map,
      export: exportReport,
    });
    if (r) setResult(r);
  }
  const column = (label: Key, key: keyof typeof map, optional = false) => (
    <Field label={t(label)}>
      <select data-help-key={label} data-help-id="PurchaseOrders.033"
        value={map[key]}
        onChange={(e) => setMap((m) => ({ ...m, [key]: e.target.value }))}
      >
        {optional && <option value="">—</option>}
        {!optional && <option value="" disabled />}
        {headers.map((h) => (
          <option key={h}>{h}</option>
        ))}
      </select>
    </Field>
  );
  return (
    <Modal title={t("poRecTitle")} close={close}>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <p className="footnote">{t("poRecHint")}</p>
      <div className="toolbar">
        <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="PurchaseOrders.034" disabled={busy} onClick={() => void choose().catch(fail)}>
          {t("poRecChoose")}
        </HelpButton>
        {preview && <span>{preview.fileName}</span>}
      </div>
      {preview && (
        <>
          <div className="form-grid">
            {preview.sheets.length > 1 && (
              <Field label={t("poRecSheet")}>
                <select data-help-id="PurchaseOrders.035"
                  value={sheet}
                  onChange={(e) => {
                    setSheet(e.target.value);
                    guess(
                      preview.sheets.find((s) => s.name === e.target.value)
                        ?.headers ?? [],
                    );
                    setResult(null);
                  }}
                >
                  {preview.sheets.map((s) => (
                    <option key={s.name}>{s.name}</option>
                  ))}
                </select>
              </Field>
            )}
            {column("poRecMapSku", "sku")}
            {column("poRecMapQty", "quantity")}
            {column("poRecMapPrice", "price", true)}
          </div>
          <div className="toolbar">
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!map.sku) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : (!map.quantity) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="PurchaseOrders.036"
              className="primary"
              disabled={busy || !map.sku || !map.quantity}
              onClick={() => void run(false).catch(fail)}
            >
              {t("poRecRun")}
            </HelpButton>
            {result && (
              <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="PurchaseOrders.037"
                disabled={busy}
                onClick={() => void run(true).catch(fail)}
              >
                {t("poRecSave")}
              </HelpButton>
            )}
          </div>
        </>
      )}
      {result && (
        <section aria-label={t("poRecResult")}>
          <div className="chips">
            {(
              [
                ["poRecOrderTotal", money(result.summary.orderTotal)],
                ["poRecInvoiceTotal", money(result.summary.invoiceTotal)],
                ["poRecDiff", money(result.summary.difference)],
                ["poRec_ok", result.summary.ok],
              ] as [Key, string | number][]
            ).map(([k, v]) => (
              <div className="chip" key={k}>
                <b>{v}</b>
                <span>{t(k)}</span>
              </div>
            ))}
          </div>
          <Table
            headers={[
              t("sku"),
              t("name"),
              t("poRecResult"),
              t("poOrdered"),
              t("poReceivedQty"),
              t("poRecInInvoice"),
              t("poPriceUnit"),
            ]}
            rows={result.rows.map((r) => [
              <code key="s">{r.sku}</code>,
              r.name,
              <span key="r">
                {r.status.map((x) => (
                  <span
                    key={x}
                    className={"badge " + (x === "ok" ? "green" : "amber")}
                  >
                    {t(`poRec_${x}` as Key)}
                  </span>
                ))}
              </span>,
              quantity(r.ordered),
              quantity(r.received),
              quantity(r.invoiceQty),
              r.invoicePrice === null
                ? money(r.orderPrice)
                : r.invoicePrice === r.orderPrice
                  ? money(r.orderPrice)
                  : `${money(r.orderPrice)} → ${money(r.invoicePrice)}`,
            ])}
          />
          {!!result.errors.length && (
            <>
              <h3>{t("poRecErrors")}</h3>
              <Table
                headers={[t("dtRow"), t("dtMessage")]}
                rows={result.errors.map((e) => [e.row, e.message])}
              />
            </>
          )}
        </section>
      )}
    </Modal>
  );
}
