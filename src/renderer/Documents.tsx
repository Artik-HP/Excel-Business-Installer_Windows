import { HelpButton } from "./HoverHelp";
import { GuidedInput, GuidedTextarea } from "./guidance";
import { useEffect, useMemo, useState } from "react";
import { scaled } from "../core/numbers";
import type { Product } from "../shared/contracts";
import {
  labelLayoutIds,
  postedKinds,
  docLangs,
  type DocBuild,
  type DocLang,
  type DocSource,
  type DocSourceRow,
  type LabelLayoutId,
} from "../shared/documents";
import { LIST_LIMIT_MAX, LIST_PAGE } from "../shared/limits";
import type { PurchaseOrderRow } from "../shared/purchasing";
import { CompanyForm } from "./CompanyForm";
import { DocJournal } from "./DocJournal";
import { DocPreview } from "./DocPreview";
import type { Key } from "./i18n";
import { ProductPicker } from "./ProductPicker";
import { Field, MoreRows, Table, useUI, errorText } from "./ui";

// Раздел «Документы»: выбор вида, параметры, предпросмотр, формирование с номером, PDF и XLSX.
type Tab = "create" | "journal" | "company";
type Kind =
  | "posted"
  | "purchaseOrder"
  | "offer"
  | "invoice"
  | "priceList"
  | "priceTags"
  | "report"
  | "management";
const kinds: Kind[] = [
  "posted",
  "purchaseOrder",
  "offer",
  "invoice",
  "priceList",
  "priceTags",
  "report",
  "management",
];
/** Нумерованные виды получают номер и попадают в журнал; остальные строятся по запросу. */
const numbered = new Set<Kind>(["posted", "offer", "invoice"]);
const reportIds = [
  "sales",
  "stores",
  "categories",
  "profit",
  "stock",
  "movements",
  "returns",
  "low",
  "unsold",
  "prices",
  "receipts",
  "transfers",
  "adjustments",
  "catalog",
  "availability",
  "reservations",
] as const;
type Layout = LabelLayoutId;
type Line = {
  key: string;
  product: string;
  sku: string;
  name: string;
  unit: string;
  qty: string;
  /** Для ценников — число копий (в поле qty). */
  price: string;
};
const emptyLines: Line[] = [];
const layoutKey = (id: Layout) => `docLayout_${id.replace(/-/g, "_")}` as Key;

const dayStart = (d: string) =>
  d ? new Date(d + "T00:00:00").toISOString() : undefined;
const dayEnd = (d: string) =>
  d ? new Date(d + "T23:59:59.999").toISOString() : undefined;

export function DocumentsPage() {
  const { t, data } = useUI();
  const [tab, setTab] = useState<Tab>("create");
  const [reload, setReload] = useState(0);
  const tabs: [Tab, Key][] = [
    ["create", "docTabCreate"],
    ["journal", "docTabJournal"],
    ["company", "docTabCompany"],
  ];
  const lang = (data.settings.language as DocLang) || "ru";
  return (
    <div className="documents-page">
      <p className="footnote">{t("docIntro")}</p>
      <div className="tabs" role="tablist">
        {tabs.map(([k, label]) => (
          <button data-help-key={label} data-help-id="Documents.001"
            key={k}
            role="tab"
            aria-selected={tab === k}
            className={tab === k ? "active" : ""}
            onClick={() => setTab(k)}
          >
            {t(label)}
          </button>
        ))}
      </div>
      {tab === "create" && (
        <CreateTab
          initialLang={docLangs.includes(lang) ? lang : "ru"}
          onIssued={() => setReload((n) => n + 1)}
          reload={reload}
        />
      )}
      {tab === "journal" && <DocJournal reload={reload} />}
      {tab === "company" && <CompanyForm />}
      <p className="footnote">{t("docLegal")}</p>
    </div>
  );
}

function CreateTab({
  initialLang,
  onIssued,
  reload,
}: {
  initialLang: DocLang;
  onIssued: () => void;
  reload: number;
}) {
  const { t, act, busy, data, money } = useUI();
  const [kind, setKind] = useState<Kind>("posted");
  const [lang, setLang] = useState<DocLang>(initialLang);
  // складской документ
  const [postedKind, setPostedKind] = useState("");
  const [postedId, setPostedId] = useState("");
  const [posted, setPosted] = useState<DocSourceRow[]>([]);
  // Списки источников отдают самые новые документы не больше предела; «ровно столько, сколько запрошено» значит «возможно, есть ещё».
  const [postedLimit, setPostedLimit] = useState(LIST_PAGE);
  // заказ поставщику
  const [orders, setOrders] = useState<PurchaseOrderRow[]>([]);
  const [ordersLimit, setOrdersLimit] = useState(LIST_PAGE);
  const [orderId, setOrderId] = useState("");
  // КП и счёт
  const [customer, setCustomer] = useState("");
  const [details, setDetails] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<Line[]>(emptyLines);
  // прайс-лист
  const [priceKind, setPriceKind] = useState<"retail" | "wholesale">("retail");
  const [category, setCategory] = useState("");
  const [store, setStore] = useState("");
  const [inStock, setInStock] = useState(false);
  const [barcode, setBarcode] = useState(true);
  // ценники
  const [tags, setTags] = useState<Line[]>(emptyLines);
  const [layout, setLayout] = useState<Layout>("a4-3x8");
  const [code, setCode] = useState<"auto" | "code128" | "qr" | "none">("auto");
  const [showSku, setShowSku] = useState(true);
  // отчёты
  const [report, setReport] = useState<(typeof reportIds)[number]>("sales");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  // результат
  const [built, setBuilt] = useState<{ key: string; value: DocBuild } | null>(null);
  const [error, setError] = useState("");
  const fail = (e: unknown) =>
    setError(errorText(e));

  useEffect(() => {
    if (kind !== "posted") return;
    let live = true;
    setPosted([]);
    void window.storeflow
      .call<DocSourceRow[]>("docSources", {
        kind: postedKind || undefined,
        limit: postedLimit,
      })
      .then((result) => { if (live) setPosted(result); })
      .catch((e) => { if (live) fail(e); });
    return () => { live = false; };
  }, [kind, postedKind, postedLimit, reload]);
  useEffect(() => {
    if (kind !== "purchaseOrder") return;
    let live = true;
    setOrders([]);
    void window.storeflow
      .call<PurchaseOrderRow[]>("purchases", {
        status: "all",
        limit: ordersLimit,
      })
      .then((result) => { if (live) setOrders(result); })
      .catch((e) => { if (live) fail(e); });
    return () => { live = false; };
  }, [kind, ordersLimit]);

  const addLine = (setter: typeof setLines, p: Product, qty: string) =>
    setter((list) =>
      list.some((l) => l.product === p.id)
        ? list
        : [
            ...list,
            {
              key: crypto.randomUUID(),
              product: p.id,
              sku: p.sku,
              name: p.name,
              unit: p.unit,
              qty,
              price: (p.price / 100).toFixed(2),
            },
          ],
    );
  const patchLine = (
    setter: typeof setLines,
    key: string,
    patch: Partial<Line>,
  ) =>
    setter((list) => list.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  /** Источник документа или null, если поля ещё не заполнены. */
  const source = useMemo<DocSource | null>(() => {
    try {
      switch (kind) {
        case "posted":
          return postedId ? { kind: "posted", id: postedId } : null;
        case "purchaseOrder":
          return orderId ? { kind: "purchaseOrder", id: orderId } : null;
        case "offer":
        case "invoice": {
          if (!customer.trim() || !lines.length) return null;
          const items = lines.map((l) => ({
            product: l.product,
            sku: l.sku,
            name: l.name,
            unit: l.unit,
            qty: scaled(l.qty, 3),
            price: scaled(l.price || "0", 2),
          }));
          if (items.some((l) => l.qty < 1)) return null;
          return {
            kind,
            data: {
              customer: customer.trim(),
              customerDetails: details,
              validUntil:
                kind === "offer" && validUntil ? validUntil : undefined,
              note,
              lines: items,
            },
          };
        }
        case "priceList":
          return {
            kind: "priceList",
            priceKind,
            category: category || undefined,
            store: inStock && store ? store : undefined,
            inStockOnly: inStock,
            barcode,
          };
        case "priceTags": {
          if (!tags.length) return null;
          const items = tags.map((l) => ({
            product: l.product,
            copies: Math.min(500, Math.max(1, Math.round(Number(l.qty) || 1))),
          }));
          return { kind: "priceTags", items, layout, code, showSku };
        }
        case "report":
          return {
            kind: "report",
            report,
            store: store || undefined,
            from: dayStart(from),
            to: dayEnd(to),
          };
        case "management":
          return {
            kind: "management",
            store: store || undefined,
            from: dayStart(from),
            to: dayEnd(to),
          };
      }
    } catch {
      return null;
    }
  }, [
    kind,
    postedId,
    orderId,
    customer,
    details,
    validUntil,
    note,
    lines,
    priceKind,
    category,
    store,
    inStock,
    barcode,
    tags,
    layout,
    code,
    showSku,
    report,
    from,
    to,
  ]);
  const sourceKey = JSON.stringify(source);
  const buildKey = JSON.stringify([sourceKey, lang]);
  // A preview/journal ID is valid only for the exact source and language that
  // produced it. Invalidate during render, before the debounced request starts.
  const build = built?.key === buildKey ? built.value : null;

  // Предпросмотр строится в фоне: без «занято» и без общего баннера ошибки.
  useEffect(() => {
    if (!source) {
      setBuilt(null);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      void window.storeflow
        .call<DocBuild>("docBuild", { source, lang })
        .then((b) => {
          if (!live) return;
          setBuilt({ key: buildKey, value: b });
          setError("");
        })
        .catch((e) => {
          if (!live) return;
          setBuilt(null);
          fail(e);
        });
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [sourceKey, lang]);

  const issue = () => {
    if (!source) return;
    void act<DocBuild>("docCreate", { source, lang })
      .then((b) => {
        setBuilt({ key: buildKey, value: b });
        setError("");
        onIssued();
      })
      .catch(fail);
  };
  const needsIssue = numbered.has(kind);
  const ready = !!build && (!needsIssue || !!build.journalId);
  const target = build?.journalId
    ? { kind: "journal" as const, id: build.journalId }
    : source;
  const save = (action: "docPdf" | "docXlsx") => {
    if (!ready || !target) return;
    void act(action, { source: target, lang }).catch(fail);
  };
  const categories = data.categories;

  return (
    <div className="doc-layout">
      <section className="panel doc-params">
        <div className="form-grid">
          <Field label={t("docKind")}>
            <select data-help-id="Documents.002"
              value={kind}
              onChange={(e) => setKind(e.target.value as Kind)}
            >
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {t(`docK_${k}` as Key)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("docLang")}>
            <select data-help-id="Documents.003"
              value={lang}
              onChange={(e) => setLang(e.target.value as DocLang)}
            >
              <option value="ru">Русский</option>
              <option value="uk">Українська</option>
              <option value="en">English</option>
            </select>
          </Field>
        </div>

        {kind === "posted" && (
          <>
            <Field label={t("docPostedKind")}>
              <select data-help-id="Documents.004"
                value={postedKind}
                onChange={(e) => {
                  setPostedKind(e.target.value);
                  setPostedLimit(LIST_PAGE);
                  setPostedId("");
                }}
              >
                <option value="">{t("docAllKinds")}</option>
                {postedKinds.map((k) => (
                  <option key={k} value={k}>
                    {t(k as Key)}
                  </option>
                ))}
              </select>
            </Field>
            {posted.length === 0 ? (
              <p>{t("docNoDocuments")}</p>
            ) : (
              <ul className="pick-list">
                {posted.map((r) => {
                  const date = new Date(r.created).toLocaleDateString();
                  return (
                    <li key={r.id}>
                      <label>
                        <GuidedInput data-help-id="Documents.005"
                          type="radio"
                          name="posted"
                          checked={postedId === r.id}
                          aria-label={`${t(r.kind as Key)} ${date} ${r.storeName}`}
                          onChange={() => setPostedId(r.id)}
                        />
                        <span className="pick-main">
                          <strong>{t(r.kind as Key)}</strong>
                          {r.number && (
                            <span
                              className="badge green"
                              title={t("docIssuedMark")}
                            >
                              {r.number}
                            </span>
                          )}
                        </span>
                        <span className="pick-sub">
                          {date} ·{" "}
                          {r.targetName
                            ? `${r.storeName} → ${r.targetName}`
                            : r.storeName}{" "}
                          ·{" "}
                          {money(
                            r.kind === "sale" || r.kind === "return"
                              ? r.total
                              : r.cost,
                          )}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
            <MoreRows
              shown={posted.length}
              limit={postedLimit}
              max={LIST_LIMIT_MAX}
              onMore={() =>
                setPostedLimit((n) => Math.min(n + LIST_PAGE, LIST_LIMIT_MAX))
              }
            />
          </>
        )}

        {kind === "purchaseOrder" &&
          (orders.length === 0 ? (
            <p>{t("docNoOrders")}</p>
          ) : (
            <>
              <Field label={t("docPickOrder")}>
                <select data-help-id="Documents.006"
                  value={orderId}
                  onChange={(e) => setOrderId(e.target.value)}
                >
                  <option value="">—</option>
                  {orders.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.number} · {o.supplierName} · {money(o.total)}
                    </option>
                  ))}
                </select>
              </Field>
              <MoreRows
                shown={orders.length}
                limit={ordersLimit}
                max={LIST_LIMIT_MAX}
                onMore={() =>
                  setOrdersLimit((n) =>
                    Math.min(n + LIST_PAGE, LIST_LIMIT_MAX),
                  )
                }
              />
            </>
          ))}

        {(kind === "offer" || kind === "invoice") && (
          <>
            <Field label={t("docCustomer")}>
              <GuidedInput data-help-id="Documents.007"
                value={customer}
                maxLength={300}
                onChange={(e) => setCustomer(e.target.value)}
              />
            </Field>
            <Field label={t("docCustomerDetails")}>
              <GuidedTextarea data-help-id="Documents.008"
                rows={3}
                maxLength={1000}
                value={details}
                onChange={(e) => setDetails(e.target.value)}
              />
            </Field>
            {kind === "offer" && (
              <Field label={t("docValidUntil")}>
                <GuidedInput data-help-id="Documents.009"
                  type="date"
                  value={validUntil}
                  onChange={(e) => setValidUntil(e.target.value)}
                />
              </Field>
            )}
            <h3>{t("docLines")}</h3>
            <ProductPicker
              label={t("docSearchProduct")}
              onPick={(p) => addLine(setLines, p, "1")}
            />
            {lines.length === 0 ? (
              <p className="footnote">{t("docNoLines")}</p>
            ) : (
              <Table
                headers={[t("sku"), t("name"), t("docQty"), t("docPrice"), ""]}
                rows={lines.map((l) => [
                  l.sku,
                  l.name,
                  <GuidedInput data-help-id="Documents.010"
                    key="q"
                    className="num"
                    aria-label={`${t("docQty")}: ${l.sku}`}
                    value={l.qty}
                    onChange={(e) =>
                      patchLine(setLines, l.key, { qty: e.target.value })
                    }
                  />,
                  <GuidedInput data-help-id="Documents.011"
                    key="p"
                    className="num"
                    aria-label={`${t("docPrice")}: ${l.sku}`}
                    value={l.price}
                    onChange={(e) =>
                      patchLine(setLines, l.key, { price: e.target.value })
                    }
                  />,
                  <button data-help-id="Documents.012"
                    key="x"
                    aria-label={`${t("docRemoveLine")}: ${l.sku}`}
                    onClick={() =>
                      setLines((list) => list.filter((x) => x.key !== l.key))
                    }
                  >
                    ×
                  </button>,
                ])}
              />
            )}
            <Field label={t("docNote")}>
              <GuidedTextarea data-help-id="Documents.013"
                rows={2}
                maxLength={2000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </Field>
          </>
        )}

        {kind === "priceList" && (
          <div className="form-grid">
            <Field label={t("docPriceKind")}>
              <select data-help-id="Documents.014"
                value={priceKind}
                onChange={(e) =>
                  setPriceKind(e.target.value as typeof priceKind)
                }
              >
                <option value="retail">{t("docRetail")}</option>
                <option value="wholesale">{t("docWholesale")}</option>
              </select>
            </Field>
            <Field label={t("docCategory")}>
              <select data-help-id="Documents.015"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                <option value="">{t("docAllCategories")}</option>
                {categories.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Field>
            <label className="inline-check">
              <GuidedInput data-help-id="Documents.016"
                type="checkbox"
                checked={inStock}
                onChange={(e) => setInStock(e.target.checked)}
              />
              {t("docInStockOnly")}
            </label>
            {inStock && (
              <Field label={t("docStore")}>
                <select data-help-id="Documents.017"
                  value={store}
                  onChange={(e) => setStore(e.target.value)}
                >
                  <option value="">{t("docAllStores")}</option>
                  {data.stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <label className="inline-check">
              <GuidedInput data-help-id="Documents.018"
                type="checkbox"
                checked={barcode}
                onChange={(e) => setBarcode(e.target.checked)}
              />
              {t("docWithBarcode")}
            </label>
          </div>
        )}

        {kind === "priceTags" && (
          <>
            <ProductPicker
              label={t("docSearchProduct")}
              onPick={(p) => addLine(setTags, p, "1")}
            />
            {tags.length === 0 ? (
              <p className="footnote">{t("docNoLines")}</p>
            ) : (
              <Table
                headers={[t("sku"), t("name"), t("docCopies"), ""]}
                rows={tags.map((l) => [
                  l.sku,
                  l.name,
                  <GuidedInput data-help-id="Documents.019"
                    key="q"
                    className="num"
                    aria-label={`${t("docCopies")}: ${l.sku}`}
                    value={l.qty}
                    onChange={(e) =>
                      patchLine(setTags, l.key, { qty: e.target.value })
                    }
                  />,
                  <button data-help-id="Documents.020"
                    key="x"
                    aria-label={`${t("docRemoveLine")}: ${l.sku}`}
                    onClick={() =>
                      setTags((list) => list.filter((x) => x.key !== l.key))
                    }
                  >
                    ×
                  </button>,
                ])}
              />
            )}
            <div className="form-grid">
              <Field label={t("docLayout")}>
                <select data-help-id="Documents.021"
                  value={layout}
                  onChange={(e) => setLayout(e.target.value as Layout)}
                >
                  {labelLayoutIds.map((id) => (
                    <option key={id} value={id}>
                      {t(layoutKey(id))}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("docCode")}>
                <select data-help-id="Documents.022"
                  value={code}
                  onChange={(e) => setCode(e.target.value as typeof code)}
                >
                  {(["auto", "code128", "qr", "none"] as const).map((c) => (
                    <option key={c} value={c}>
                      {t(`docCode_${c}` as Key)}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <label className="inline-check">
              <GuidedInput data-help-id="Documents.023"
                type="checkbox"
                checked={showSku}
                onChange={(e) => setShowSku(e.target.checked)}
              />
              {t("docShowSku")}
            </label>
          </>
        )}

        {(kind === "report" || kind === "management") && (
          <div className="form-grid">
            {kind === "report" && (
              <Field label={t("docReport")}>
                <select data-help-id="Documents.024"
                  value={report}
                  onChange={(e) => setReport(e.target.value as typeof report)}
                >
                  {reportIds.map((r) => (
                    <option key={r} value={r}>
                      {t(r as Key)}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field label={t("docStore")}>
              <select data-help-id="Documents.025" value={store} onChange={(e) => setStore(e.target.value)}>
                <option value="">{t("docAllStores")}</option>
                {data.stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("docFrom")}>
              <GuidedInput data-help-id="Documents.026"
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </Field>
            <Field label={t("docTo")}>
              <GuidedInput data-help-id="Documents.027"
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </Field>
          </div>
        )}

        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <div className="toolbar">
          {needsIssue && (
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!build) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : (!!build.journalId) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="Documents.028"
              className="primary"
              disabled={busy || !build || !!build.journalId}
              onClick={issue}
            >
              {t("docIssue")}
            </HelpButton>
          )}
          <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!ready) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="Documents.029" disabled={busy || !ready} onClick={() => save("docPdf")}>
            {t("docPdf")}
          </HelpButton>
          <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!ready) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="Documents.030" disabled={busy || !ready} onClick={() => save("docXlsx")}>
            {t("docXlsx")}
          </HelpButton>
        </div>
        {needsIssue && build && !build.journalId && (
          <p className="footnote">{t("docDraftHint")}</p>
        )}
      </section>

      <section className="panel doc-preview" aria-label={t("docPreview")}>
        {build ? (
          <DocPreview build={build} />
        ) : (
          <p className="footnote">{t("docEmptyPreview")}</p>
        )}
      </section>
    </div>
  );
}
