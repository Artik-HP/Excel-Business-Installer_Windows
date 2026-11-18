import { HelpButton } from "./HoverHelp";
import { GuidedInput } from "./guidance";
import { useEffect, useState, type FormEvent } from "react";
import type { Balance, Product, Supplier } from "../shared/contracts";
import type {
  MovementPage,
  PriceHistoryRow,
  ProductSupplierRow,
  ReservationRow,
} from "../shared/stock";
import { scaled } from "../core/numbers";
import {
  HISTORY_LIST,
  MOVEMENT_ROWS_LIMIT,
  RESERVATIONS_LIST_MAX,
  RESERVATIONS_PAGE,
} from "../shared/limits";
import type { Key } from "./i18n";
import { Field, Modal, MoreRows, Table, useUI, errorText } from "./ui";
import { QueryStatus } from "./QueryStatus";
import { useQueryState } from "./useQuery";

// Резервы, история движений, поставщики товара и история цен (этап 4).
// Ошибки действий показывает общий баннер приложения; здесь их только гасим.
const swallow = () => {};

/** Форма нового резерва для строки остатка. */
export function ReserveForm({
  balance,
  close,
}: {
  balance: Balance;
  close: () => void;
}) {
  const { t, act, busy, quantity } = useUI();
  const [id] = useState(() => crypto.randomUUID());
  const [error, setError] = useState("");
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const value = (k: string) => String(f.get(k) ?? "");
    await act("reservationCreate", {
      id,
      store: balance.store,
      product: balance.product,
      qty: scaled(value("qty"), 3),
      customer: value("customer"),
      note: value("note"),
      until: value("until") || undefined,
    });
    close();
  }
  return (
    <Modal title={t("stNewReservation")} close={close}>
      <form
        onSubmit={(e) => {
          void save(e).catch((err) =>
            setError(err instanceof Error ? err.message : String(err)),
          );
        }}
      >
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <p>
          <strong>{balance.name}</strong> · {balance.storeName} ·{" "}
          {t("stAvailable")}: {quantity(balance.available)}{" "}
          {t(balance.unit as Key)}
        </p>
        <div className="form-grid">
          <Field label={t("quantity")}>
            <GuidedInput data-help-id="Stock.001" name="qty" inputMode="decimal" defaultValue="1" required />
          </Field>
          <Field label={t("stCustomer")}>
            <GuidedInput data-help-id="Stock.002" name="customer" maxLength={200} />
          </Field>
          <Field label={t("stUntil")}>
            <GuidedInput data-help-id="Stock.003" name="until" type="date" />
          </Field>
          <Field label={t("stNote")}>
            <GuidedInput data-help-id="Stock.004" name="note" maxLength={1000} />
          </Field>
        </div>
        <div className="modal-actions">
          <button data-help-id="Stock.005" type="button" onClick={close}>
            {t("cancel")}
          </button>
          <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Stock.006" className="primary" disabled={busy}>
            {t("stReserve")}
          </HelpButton>
        </div>
      </form>
    </Modal>
  );
}

/** Список резервов со снятием. Обновляется вместе со снимком данных приложения. */
export function ReservationsPanel() {
  const { t, act, busy, confirm, data, quantity } = useUI();
  const [all, setAll] = useState(false);
  const [customer, setCustomer] = useState("");
  const [store, setStore] = useState("");
  // Список отдаёт самые новые резервы не больше `limit`: старые действующие резервы не должны пропадать молча,
  // иначе их нельзя снять. Итога у списка нет — «ровно столько, сколько запрошено» значит «возможно, есть ещё».
  const [limit, setLimit] = useState(RESERVATIONS_PAGE);
  const query = useQueryState<ReservationRow[]>("reservations", {
    status: all ? "all" : "active", customer: customer.trim(), store: store || undefined, limit,
  });
  const rows = query.data ?? [];
  return (
    <section className="panel" aria-label={t("reservations")}>
      <div className="panel-heading">
        <h2>{t("reservations")}</h2>
        <label className="inline-check">
          <GuidedInput data-help-id="Stock.007"
            type="checkbox"
            checked={all}
            onChange={(e) => {
              setAll(e.target.checked);
              setLimit(RESERVATIONS_PAGE);
            }}
          />
          {t("stShowReleased")}
        </label>
      </div>
      <div className="toolbar">
        <GuidedInput data-help-topic="ledger" type="search" aria-label={t("stSearchCustomer")}
          placeholder={t("stSearchCustomer")} value={customer} maxLength={200}
          onChange={(e) => { setCustomer(e.target.value); setLimit(RESERVATIONS_PAGE); }} />
        <select data-help-topic="ledger" aria-label={t("stReservationStore")} value={store}
          onChange={(e) => { setStore(e.target.value); setLimit(RESERVATIONS_PAGE); }}>
          <option value="">{t("stAllStores")}</option>
          {data.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </div>
      <QueryStatus query={query} />
      <p className="footnote">{t("stReservationsHint")}</p>
      {query.data && !rows.length && (
        <p>{t(customer.trim() || store || all ? "stNoMatchingReservations" : "stNoReservations")}</p>
      )}
      {rows.length > 0 && (
        <Table
          headers={[
            t("date"),
            t("store"),
            t("sku"),
            t("name"),
            t("quantity"),
            t("stCustomer"),
            t("stUntil"),
            t("status"),
            t("actions"),
          ]}
          rows={rows.map((r) => [
            new Date(r.created).toLocaleDateString(),
            r.storeName,
            <code key="c">{r.sku}</code>,
            r.name,
            quantity(r.qty) + " " + t(r.unit as Key),
            r.customer || "—",
            r.until ? (
              <span key="u">
                {r.until}{" "}
                {r.overdue && (
                  <span className="badge amber">{t("stOverdue")}</span>
                )}
              </span>
            ) : (
              "—"
            ),
            <span
              key="s"
              className={"badge " + (r.status === "active" ? "green" : "")}
            >
              {t(`stStatus_${r.status}` as Key)}
            </span>,
            r.status === "active" ? (
              <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Stock.008"
                key="a"
                disabled={busy}
                onClick={() =>
                  void (async () => {
                    if (!(await confirm(t("stReleaseConfirm")))) return;
                    await act("reservationRelease", { id: r.id });
                  })().catch(swallow)
                }
              >
                {t("stRelease")}
              </HelpButton>
            ) : (
              "—"
            ),
          ])}
        />
      )}
      <MoreRows
        shown={rows.length}
        limit={limit}
        max={RESERVATIONS_LIST_MAX}
        onMore={() =>
          setLimit((n) => Math.min(n + RESERVATIONS_PAGE, RESERVATIONS_LIST_MAX))
        }
      />
    </section>
  );
}

const movementKinds = [
  "receipt",
  "sale",
  "writeoff",
  "supplierReturn",
  "adjustment",
  "transfer",
  "return",
] as const;

/** История движений товара с фильтрами и остатком после движения. */
export function MovementsPanel() {
  const { t, act, data, money, quantity } = useUI();
  const [store, setStore] = useState("");
  const [kind, setKind] = useState("");
  const [product, setProduct] = useState("");
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Product[]>([]);
  const [limit, setLimit] = useState(50);
  const [page, setPage] = useState<MovementPage>({ total: 0, rows: [] });
  useEffect(() => {
    void act<MovementPage>("stockMovements", {
      store: store || undefined,
      product: product || undefined,
      kind: kind || undefined,
      limit,
    })
      .then(setPage)
      .catch(swallow);
  }, [data, store, kind, product, limit]);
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
  const withBalance = !!store && !!product;
  return (
    <section className="panel" aria-label={t("stMovements")}>
      <h2>{t("stMovements")}</h2>
      <p className="footnote">{t("stMovementsHint")}</p>
      <div className="toolbar">
        <select data-help-id="Stock.009"
          aria-label={t("store")}
          value={store}
          onChange={(e) => {
            setStore(e.target.value);
            setLimit(50);
          }}
        >
          <option value="">{t("stAllStores")}</option>
          {data.stores.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <select data-help-id="Stock.010"
          aria-label={t("operation")}
          value={kind}
          onChange={(e) => {
            setKind(e.target.value);
            setLimit(50);
          }}
        >
          <option value="">{t("stAllKinds")}</option>
          {movementKinds.map((k) => (
            <option key={k} value={k}>
              {t(k)}
            </option>
          ))}
        </select>
        <GuidedInput data-help-id="Stock.011"
          aria-label={t("stFindProduct")}
          placeholder={t("stFindProduct")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select data-help-id="Stock.012"
          aria-label={t("products")}
          value={product}
          onChange={(e) => {
            setProduct(e.target.value);
            setLimit(50);
          }}
        >
          <option value="">{t("stAllProducts")}</option>
          {found.map((p) => (
            <option key={p.id} value={p.id}>
              {p.sku} · {p.name}
            </option>
          ))}
          {product && !found.some((p) => p.id === product) && (
            <option value={product}>…</option>
          )}
        </select>
      </div>
      <Table
        headers={[
          t("date"),
          t("operation"),
          t("store"),
          t("sku"),
          t("name"),
          t("quantity"),
          t("value"),
          ...(withBalance ? [t("stBalanceAfter")] : []),
        ]}
        rows={page.rows.map((r) => [
          new Date(r.created).toLocaleString(),
          <span key="k">
            <span className="badge">{t(r.kind as Key)}</span>{" "}
            <code title={t("stDocument")}>{r.document.slice(0, 8)}</code>
          </span>,
          r.storeName,
          <code key="s">{r.sku}</code>,
          r.name,
          (r.qty > 0 ? "+" : "") + quantity(r.qty) + " " + t(r.unit as Key),
          money(r.value),
          ...(withBalance
            ? [r.balance === null ? "—" : quantity(r.balance)]
            : []),
        ])}
      />
      <div className="pagination">
        <span>
          {page.rows.length} / {page.total} {t("stRecords")}
        </span>
        <HelpButton data-help-disabled-reason={(page.rows.length >= page.total) ? "Достигнута граница текущего списка или шага." : (limit >= MOVEMENT_ROWS_LIMIT) ? "Достигнута граница текущего списка или шага." : ""} data-help-id="Stock.013"
          disabled={
            page.rows.length >= page.total || limit >= MOVEMENT_ROWS_LIMIT
          }
          onClick={() =>
            setLimit((n) => Math.min(n + 50, MOVEMENT_ROWS_LIMIT))
          }
        >
          {t("stMore")}
        </HelpButton>
        {/* Предел окна: кнопка выше на нём не работает, поэтому он назван явно, а не молчаливо отключает показ. */}
        {limit >= MOVEMENT_ROWS_LIMIT && page.rows.length < page.total && (
          <span className="footnote" role="status">
            {t("stMovementsMax").replace("{n}", String(MOVEMENT_ROWS_LIMIT))}
          </span>
        )}
      </div>
    </section>
  );
}

/** Поставщики товара (цена, код, минимальная партия, срок) и история цен — для сохранённого товара. */
export function ProductExtras({ product }: { product: Product }) {
  const { t, act, busy, data, money, quantity } = useUI();
  const [rows, setRows] = useState<ProductSupplierRow[]>([]);
  const [history, setHistory] = useState<PriceHistoryRow[]>([]);
  const [error, setError] = useState("");
  // Карточка товара открыта в модальном окне: общий баннер ошибок под ним не виден.
  const fail = (e: unknown) =>
    setError(errorText(e));
  const load = () => {
    void act<ProductSupplierRow[]>("productSuppliers", { product: product.id })
      .then(setRows)
      .catch(fail);
    void act<PriceHistoryRow[]>("priceHistory", {
      product: product.id,
      limit: HISTORY_LIST.priceHistory.page,
    })
      .then(setHistory)
      .catch(fail);
  };
  useEffect(load, [product.id]);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const value = (k: string) => String(f.get(k) ?? "");
    const next = await act<ProductSupplierRow[]>("productSupplierSave", {
      product: product.id,
      supplier: value("supplier"),
      code: value("code"),
      price: scaled(value("price") || "0", 2),
      moq: scaled(value("moq") || "0", 3),
      leadDays: Number(value("leadDays") || 0),
      primary: f.get("primary") === "on",
    });
    setRows(next);
    form.reset();
    load();
  }
  const suppliers: Supplier[] = data.suppliers.filter((s) => s.active);
  return (
    <>
      <h3>{t("stProductSuppliers")}</h3>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {!!rows.length && (
        <Table
          headers={[
            t("supplier"),
            t("stSupplierCode"),
            t("stSupplierPrice"),
            t("stMoq"),
            t("stLeadDays"),
            t("actions"),
          ]}
          rows={rows.map((r) => [
            <span key="n">
              {r.supplierName}{" "}
              {r.primary && (
                <span className="badge green">{t("stPrimary")}</span>
              )}
            </span>,
            r.code || "—",
            r.price ? money(r.price) : "—",
            r.moq ? quantity(r.moq) : "—",
            r.leadDays || "—",
            <div className="row-actions" key="a">
              {!r.primary && (
                <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Stock.014"
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void act<ProductSupplierRow[]>("productSupplierSave", {
                      product: r.product,
                      supplier: r.supplier,
                      code: r.code,
                      price: r.price,
                      moq: r.moq,
                      pack: r.pack,
                      leadDays: r.leadDays,
                      note: r.note,
                      primary: true,
                    })
                      .then(setRows)
                      .catch(fail)
                  }
                >
                  {t("stMakePrimary")}
                </HelpButton>
              )}
              <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Stock.015"
                type="button"
                disabled={busy}
                onClick={() =>
                  void act<ProductSupplierRow[]>("productSupplierDelete", {
                    product: r.product,
                    supplier: r.supplier,
                  })
                    .then(setRows)
                    .catch(fail)
                }
              >
                {t("stRemove")}
              </HelpButton>
            </div>,
          ])}
        />
      )}
      <form
        className="supplier-add"
        onSubmit={(e) => {
          setError("");
          void save(e).catch((err) =>
            setError(err instanceof Error ? err.message : String(err)),
          );
        }}
      >
        <div className="form-grid">
          <Field label={t("supplier")}>
            <select data-help-id="Stock.016" name="supplier" required defaultValue="">
              <option value="" disabled>
                —
              </option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("stSupplierCode")}>
            <GuidedInput data-help-id="Stock.017" name="code" maxLength={100} />
          </Field>
          <Field label={t("stSupplierPrice")}>
            <GuidedInput data-help-id="Stock.018" name="price" inputMode="decimal" />
          </Field>
          <Field label={t("stMoq")}>
            <GuidedInput data-help-id="Stock.019" name="moq" inputMode="decimal" />
          </Field>
          <Field label={t("stLeadDays")}>
            <GuidedInput data-help-id="Stock.020" name="leadDays" type="number" min={0} max={3650} />
          </Field>
          <label className="inline-check">
            <GuidedInput data-help-id="Stock.021" name="primary" type="checkbox" />
            {t("stPrimary")}
          </label>
        </div>
        <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!suppliers.length) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="Stock.022" disabled={busy || !suppliers.length}>
          {t("stSaveSupplier")}
        </HelpButton>
      </form>
      <details>
        <summary data-help-id="Stock.023">{t("stPriceHistory")}</summary>
        {!history.length ? (
          <p className="footnote">{t("stNoHistory")}</p>
        ) : (
          <Table
            headers={[
              t("date"),
              t("stPriceWhat"),
              t("stPriceChange"),
              t("stPriceSource"),
            ]}
            rows={history.map((h) => [
              new Date(h.created).toLocaleString(),
              t(`stPriceKind_${h.kind}` as Key) +
                (h.refName ? ` · ${h.refName}` : ""),
              `${money(h.oldValue)} → ${money(h.newValue)}`,
              h.source,
            ])}
          />
        )}
        <MoreRows
          shown={history.length}
          limit={HISTORY_LIST.priceHistory.page}
        />
      </details>
    </>
  );
}
