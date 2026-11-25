import { HelpButton } from "./HoverHelp";
import { GuidedInput, GuidedTextarea } from "./guidance";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type {
  Product,
  Store,
  Supplier,
  Line,
  Document,
  ProductInput,
  StockCountInput,
} from "../shared/contracts";
import type { StockCountPreview } from "../shared/stock";
import { productHint } from "./guidance-data";
import type { Key } from "./i18n";
import { scaled, mulDiv } from "../core/numbers";
import { receiptDraftIssues } from "./receipt-draft";
import { useUI, Field, Modal, errorText } from "./ui";

import { ProductExtras } from "./Stock";

export function ProductForm({
  product,
  close,
}: {
  product?: Product;
  close: () => void;
}) {
  const [error, setError] = useState("");
  const { t, data, act, busy } = useUI();
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const value = (k: string) => String(f.get(k) ?? "");
    const input: ProductInput = {
      id: product?.id,
      sku: value("sku"),
      name: value("name"),
      barcode: value("barcode"),
      category: value("category"),
      brand: value("brand"),
      description: value("description"),
      unit: value("unit") as Product["unit"],
      cost: scaled(value("cost"), 2),
      price: scaled(value("price"), 2),
      minimum: scaled(value("minimum"), 3),
      supplier: value("supplier") || null,
      tax: scaled(value("tax"), 2),
      active: f.get("active") === "on",
      // Расширенная карточка: всегда передаётся целиком, чтобы поля не «сбрасывались».
      wholesale: scaled(value("wholesale") || "0", 2),
      manufacturer: value("manufacturer"),
      maximum: scaled(value("maximum") || "0", 3),
      safety: scaled(value("safety") || "0", 3),
      pack: scaled(value("pack") || "0", 3),
      shelfDays: Number(value("shelfDays") || 0),
      location: value("location"),
      image: value("image"),
    };
    await act("productSave", input);
    close();
  }
  return (
    <Modal title={product ? t("edit") : t("newProduct")} close={close}>
      <form
        onSubmit={(e) => {
          void save(e).catch((e) =>
            setError(errorText(e)),
          );
        }}
      >
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <Field label={t("active")}>
          <GuidedInput data-help-id="Forms.001"
            type="checkbox"
            name="active"
            defaultChecked={product?.active ?? true}
          />
        </Field>
        <div className="form-grid">
          {(["sku", "name", "barcode", "category", "brand"] as const).map(
            (k) => (
              <Field key={k} label={t(k)} hint={productHint(t, k)}>
                <GuidedInput data-help-key={k} data-help-id="Forms.002"
                  name={k}
                  defaultValue={product?.[k] ?? ""}
                  required={k === "sku" || k === "name"}
                  maxLength={300}
                />
              </Field>
            ),
          )}
          <Field label={t("unit")}>
            <select data-help-id="Forms.003" name="unit" defaultValue={product?.unit ?? "pcs"}>
              {(["pcs", "kg", "l"] as const).map((k) => (
                <option key={k} value={k}>
                  {t(k)}
                </option>
              ))}
            </select>
          </Field>
          {(["cost", "price", "minimum", "tax"] as const).map((k) => (
            <Field key={k} label={t(k)} hint={productHint(t, k)}>
              <GuidedInput data-help-key={k} data-help-id="Forms.004"
                name={k}
                inputMode="decimal"
                defaultValue={String(
                  (product?.[k] ?? 0) / (k === "minimum" ? 1000 : 100),
                )}
                required
              />
            </Field>
          ))}
          <Field label={t("supplier")}>
            <select data-help-id="Forms.005" name="supplier" defaultValue={product?.supplier ?? ""}>
              <option value="">—</option>
              {data.suppliers
                .filter((s) => s.active || s.id === product?.supplier)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </select>
          </Field>
          <Field label={t("description")}>
            <GuidedTextarea data-help-id="Forms.006"
              name="description"
              defaultValue={product?.description ?? ""}
            />
          </Field>
        </div>
        <details>
          <summary data-help-id="Forms.007">{t("stMoreFields")}</summary>
          <div className="form-grid">
            <Field label={t("stWholesale")}>
              <GuidedInput data-help-id="Forms.008"
                name="wholesale"
                inputMode="decimal"
                defaultValue={String((product?.wholesale ?? 0) / 100)}
              />
            </Field>
            <Field label={t("stManufacturer")}>
              <GuidedInput data-help-id="Forms.009"
                name="manufacturer"
                maxLength={150}
                defaultValue={product?.manufacturer ?? ""}
              />
            </Field>
            {(["maximum", "safety", "pack"] as const).map((k) => (
              <Field
                key={k}
                label={t(
                  k === "maximum"
                    ? "stMaximum"
                    : k === "safety"
                      ? "stSafety"
                      : "stPack",
                )}
              >
                <GuidedInput data-help-id="Forms.010"
                  name={k}
                  inputMode="decimal"
                  defaultValue={String((product?.[k] ?? 0) / 1000)}
                />
              </Field>
            ))}
            <Field label={t("stShelfDays")}>
              <GuidedInput data-help-id="Forms.011"
                name="shelfDays"
                type="number"
                min={0}
                max={36500}
                defaultValue={product?.shelfDays ?? 0}
              />
            </Field>
            <Field label={t("stLocation")}>
              <GuidedInput data-help-id="Forms.012"
                name="location"
                maxLength={150}
                defaultValue={product?.location ?? ""}
              />
            </Field>
            <Field label={t("stImage")}>
              <GuidedInput data-help-id="Forms.013"
                name="image"
                maxLength={500}
                defaultValue={product?.image ?? ""}
              />
            </Field>
          </div>
        </details>
        <div className="modal-actions">
          <button data-help-id="Forms.014" type="button" onClick={close}>
            {t("cancel")}
          </button>
          <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Forms.015" className="primary" disabled={busy}>
            {t("save")}
          </HelpButton>
        </div>
      </form>
      {product ? (
        <ProductExtras product={product} />
      ) : (
        <p className="footnote">{t("stSaveFirst")}</p>
      )}
    </Modal>
  );
}
export function EntityForm({
  kind,
  entity,
  close,
}: {
  kind: "store" | "supplier";
  entity?: Store | Supplier;
  close: () => void;
}) {
  const [error, setError] = useState("");
  const { t, act, busy } = useUI();
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const value = (k: string) => String(f.get(k) ?? "");
    const base = {
      id: entity?.id,
      name: value("name"),
      contact: value("contact"),
      address: value("address"),
      active: f.get("active") === "on",
    };
    if (kind === "store")
      await act("storeSave", { ...base, kind: value("kind") || "store" });
    else
      await act("supplierSave", {
        ...base,
        phone: value("phone"),
        email: value("email"),
        currency: value("currency"),
        paymentTerms: value("paymentTerms"),
        leadDays: Number(value("leadDays") || 0),
        minOrder: scaled(value("minOrder") || "0", 2),
        note: value("note"),
      });
    close();
  }
  const store = kind === "store" ? (entity as Store | undefined) : undefined;
  const supplier =
    kind === "supplier" ? (entity as Supplier | undefined) : undefined;
  return (
    <Modal
      title={
        entity ? t("edit") : t(kind === "store" ? "newStore" : "newSupplier")
      }
      close={close}
    >
      <form
        onSubmit={(e) => {
          void save(e).catch((e) =>
            setError(errorText(e)),
          );
        }}
      >
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <Field label={t("name")}>
          <GuidedInput data-help-id="Forms.016" name="name" defaultValue={entity?.name ?? ""} required />
        </Field>
        <Field label={t("active")}>
          <GuidedInput data-help-id="Forms.017"
            name="active"
            type="checkbox"
            defaultChecked={entity ? Boolean(entity.active) : true}
          />
        </Field>
        {kind === "store" && (
          <Field label={t("stKindLabel")}>
            <select data-help-id="Forms.018" name="kind" defaultValue={store?.kind ?? "store"}>
              <option value="store">{t("stKindStore")}</option>
              <option value="warehouse">{t("stKindWarehouse")}</option>
            </select>
          </Field>
        )}
        <Field label={t("address")}>
          <GuidedInput data-help-id="Forms.019"
            name="address"
            defaultValue={store?.address ?? supplier?.address ?? ""}
          />
        </Field>
        <Field label={t("contact")}>
          <GuidedInput data-help-id="Forms.020" name="contact" defaultValue={entity?.contact ?? ""} />
        </Field>
        {kind === "supplier" && (
          <div className="form-grid">
            <Field label={t("stPhone")}>
              <GuidedInput data-help-id="Forms.021"
                name="phone"
                maxLength={60}
                defaultValue={supplier?.phone ?? ""}
              />
            </Field>
            <Field label={t("stEmail")}>
              <GuidedInput data-help-id="Forms.022"
                name="email"
                type="email"
                maxLength={200}
                defaultValue={supplier?.email ?? ""}
              />
            </Field>
            <Field label={t("stCurrency")}>
              <select data-help-id="Forms.023" name="currency" defaultValue={supplier?.currency ?? ""}>
                <option value="">{t("stNone")}</option>
                {(["UAH", "RUB", "EUR", "USD"] as const).map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Field>
            <Field label={t("stPaymentTerms")}>
              <GuidedInput data-help-id="Forms.024"
                name="paymentTerms"
                maxLength={300}
                defaultValue={supplier?.paymentTerms ?? ""}
              />
            </Field>
            <Field label={t("stLeadDays")}>
              <GuidedInput data-help-id="Forms.025"
                name="leadDays"
                type="number"
                min={0}
                max={3650}
                defaultValue={supplier?.leadDays ?? 0}
              />
            </Field>
            <Field label={t("stMinOrder")}>
              <GuidedInput data-help-id="Forms.026"
                name="minOrder"
                inputMode="decimal"
                defaultValue={String((supplier?.minOrder ?? 0) / 100)}
              />
            </Field>
            <Field label={t("stNote")}>
              <GuidedTextarea data-help-id="Forms.027"
                name="note"
                maxLength={1000}
                defaultValue={supplier?.note ?? ""}
              />
            </Field>
          </div>
        )}
        <div className="modal-actions">
          <button data-help-id="Forms.028" type="button" onClick={close}>
            {t("cancel")}
          </button>
          <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Forms.029" className="primary" disabled={busy}>
            {t("save")}
          </HelpButton>
        </div>
      </form>
    </Modal>
  );
}
type FormLine = {
  key: string;
  product: string;
  qty: string;
  price: string;
  discount: string;
  batch?: string;
  expiry?: string;
  serials?: string;
};
export function DocumentForm({
  sale,
  store,
  close,
}: {
  sale: boolean;
  store: string;
  close: () => void;
}) {
  const [error, setError] = useState("");
  const { data, t, act, busy, confirm, money, quantity } = useUI();
  const [kind, setKind] = useState(sale ? "sale" : "receipt");
  const [selectedStore, setSelectedStore] = useState(store);
  const [note, setNote] = useState("");
  const counting = kind === "adjustment";
  const [review, setReview] = useState<{ count: StockCountInput; result: StockCountPreview } | null>(null);
  const [differencesOnly, setDifferencesOnly] = useState(false);
  const [exportNotice, setExportNotice] = useState<"sheet" | "review" | null>(null);
  const visibleReviewRows = review?.result.rows.filter(row => !differencesOnly || row.difference !== 0) ?? [];
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const hasDifferences = review?.result.rows.some((row) => row.difference !== 0);
  useEffect(() => {
    if (review) reviewHeading.current?.focus();
  }, [review]);
  const [lotPolicy, setLotPolicy] = useState<"fifo" | "fefo">("fefo");
  const [lines, setLines] = useState<FormLine[]>([
    {
      key: crypto.randomUUID(),
      product: "",
      qty: "1",
      price: "",
      discount: "0",
    },
  ]);
  const [discount, setDiscount] = useState("0");
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<Product[]>(
    data.products.filter((p) => p.active),
  );
  const selectedProducts = lines.map((line) => line.product).join(",");
  const countSheetDisabled = !selectedStore || lines.some(line => !line.product);
  const receiptIssues = kind === "receipt" ? receiptDraftIssues(lines, new Map(options.map((p) => [p.id, p.cost]))) : [];
  useEffect(() => {
    let valid = true;
    const timer = setTimeout(() => {
      void window.storeflow
        .call<Product[]>("productSearch", { search: query })
        .then((products) => {
          if (!valid) return;
          const selected = new Set(selectedProducts.split(","));
          setOptions((previous) => [
            ...new Map(
              [...previous.filter((p) => selected.has(p.id)), ...products].map(
                (p) => [p.id, p],
              ),
            ).values(),
          ]);
        })
        .catch((e) => {
          if (valid) setError(errorText(e));
        });
    }, 150);
    return () => {
      valid = false;
      clearTimeout(timer);
    };
  }, [query, selectedProducts]);
  const [docId] = useState(crypto.randomUUID());
  function update(index: number, patch: Partial<FormLine>) {
    setLines((prev) =>
      prev.map((l, i) => (i === index ? { ...l, ...patch } : l)),
    );
  }
  let total = 0;
  try {
    total =
      lines.reduce(
        (sum, l) =>
          sum +
          mulDiv(scaled(l.price || "0", 2), scaled(l.qty, 3), 1000) -
          scaled(l.discount, 2),
        0,
      ) - scaled(discount, 2);
  } catch {
    /* Invalid draft stays editable. */
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setError("");
    if (review) {
      if (!hasDifferences || !(await confirm(t("confirmPost")))) return;
      try {
        await act("stockCountPost", { count: review.count, hash: review.result.hash });
      } catch (e) {
        setReview(null);
        throw e;
      }
      close();
      return;
    }
    const f = new FormData(e.currentTarget);
    const input = {
      id: docId,
      kind,
      lotPolicy,
      store: String(f.get("store")),
      target: String(f.get("target") || "") || undefined,
      note,
      discount: sale ? scaled(discount, 2) : 0,
      lines: lines.map((l) => ({
        product: l.product,
        qty: scaled(l.qty, 3),
        price: l.price ? scaled(l.price, 2) : undefined,
        discount: sale ? scaled(l.discount, 2) : 0,
        batch:
          l.batch || l.expiry || l.serials
            ? {
                code: l.batch ?? "",
                expiry:
                  kind === "receipt" || kind === "adjustment"
                    ? l.expiry || undefined
                    : undefined,
                serials: (l.serials ?? "")
                  .split(",")
                  .map((s) => s.trim())
                  .filter(Boolean),
              }
            : undefined,
      })),
    };
    if (counting) {
      const count: StockCountInput = {
        id: docId, kind: "adjustment", store: input.store,
        note: input.note, lotPolicy, lines: input.lines,
      };
      const result = await act<StockCountPreview>("stockCountPreview", count);
      setDifferencesOnly(false);
      setExportNotice(null);
      setReview({ count, result });
      return;
    }
    if (!(await confirm(t("confirmPost")))) return;
    await act("post", input);
    close();
  }
  async function exportReview() {
    if (!review || busy) return;
    setError("");
    setExportNotice(null);
    try {
      const file = await act<string | null>("stockCountExport", { count: review.count, hash: review.result.hash });
      if (file) setExportNotice("review");
    } catch (e) {
      setError(errorText(e));
    }
  }
  async function exportCountSheet() {
    if (busy || countSheetDisabled) return;
    setError("");
    setExportNotice(null);
    try {
      const file = await act<string | null>("stockCountSheet", {
        store: selectedStore, products: lines.map(line => line.product),
      });
      if (file) setExportNotice("sheet");
    } catch (e) {
      setError(errorText(e));
    }
  }
  return (
    <Modal title={t(sale ? "newSale" : "stockOperation")} close={close}>
      <form
        onSubmit={(e) => {
          void save(e).catch((e) =>
            setError(errorText(e)),
          );
        }}
      >
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <fieldset className="document-form-fields" disabled={counting && (busy || review !== null)} hidden={review !== null}>
        <div className="form-grid">
          <Field label={t("store")} help="documentStore">
            <select data-help-id="Forms.030" data-help-topic="documentStore" name="store"
              value={selectedStore} onChange={e => setSelectedStore(e.target.value)} required>
              <option value="">{t("selectStore")}</option>
              {data.stores
                .filter((s) => s.active)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </select>
          </Field>
          {!sale && (
            <Field label={t("operation")}>
              <select data-help-id="Forms.031" value={kind} onChange={(e) => {
                const next = e.target.value;
                setKind(next);
                if (next === "adjustment" || counting)
                  setLines((previous) => previous.map((line) => ({ ...line, qty: next === "adjustment" ? "" : (line.qty || "1") })));
              }}>
                {(
                  [
                    "receipt",
                    "writeoff",
                    "supplierReturn",
                    "adjustment",
                    "transfer",
                  ] as const
                ).map((k) => (
                  <option key={k} value={k}>
                    {t(k)}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {kind === "transfer" && (
            <Field label={t("target")}>
              <select data-help-id="Forms.032" name="target" required>
                <option value="">—</option>
                {data.stores
                  .filter((s) => s.active)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </select>
            </Field>
          )}
          <Field label={t("note")} help={counting ? "stockCount" : undefined} hint={counting ? t("stCountReason") : undefined}>
            <GuidedInput data-help-id="Forms.033" data-help-key={counting ? "stCountReason" : undefined}
              data-help-topic={counting ? "stockCount" : undefined} name="note" required={counting}
              value={note} onChange={e => setNote(e.target.value)} />
          </Field>
        </div>
        <Field label={t("search")}>
          <GuidedInput data-help-id="Forms.034" value={query} onChange={(e) => setQuery(e.target.value)} />
        </Field>
        <Field label={t("lotPolicy")}>
          <select data-help-id="Forms.035"
            value={lotPolicy}
            onChange={(e) => setLotPolicy(e.target.value as "fifo" | "fefo")}
          >
            <option value="fefo">{t("lotFEFO")}</option>
            <option value="fifo">{t("lotFIFO")}</option>
          </select>
        </Field>
        <p className="footnote">{t("lotHelp")}</p>
        {counting && <p className="footnote">{t("stCountInstruction")}</p>}
        <div className="document-lines">
          {lines.map((line, i) => (
            <div className="doc-line" key={line.key}>
              <Field label={t("products")}>
                <select data-help-id="Forms.036"
                  required
                  value={line.product}
                  onChange={(e) => {
                    const p = options.find((p) => p.id === e.target.value);
                    update(i, {
                      product: e.target.value,
                      price: p ? String((sale ? p.price : p.cost) / 100) : "",
                      ...(counting ? { qty: "", batch: "", expiry: "", serials: "" } : {}),
                    });
                  }}
                >
                  <option value="">—</option>
                  {options
                    .filter((p) => p.active)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.sku} · {p.name}
                      </option>
                    ))}
                </select>
              </Field>
              <Field label={t(counting ? "stCounted" : "quantity")} help={counting ? "stockCount" : undefined}>
                <GuidedInput data-help-id="Forms.037"
                  data-help-topic={counting ? "stockCount" : undefined}
                  data-help-key={counting ? "stCounted" : "quantity"}
                  required
                  inputMode="decimal"
                  value={line.qty}
                  onChange={(e) => update(i, { qty: e.target.value })}
                />
              </Field>
              {(sale || kind === "receipt" || kind === "adjustment") && (
                <Field label={t(sale ? "price" : counting ? "stCountSurplusCost" : "cost")}>
                  <GuidedInput data-help-id="Forms.038" data-help-key={sale ? "price" : "cost"}
                    value={line.price}
                    onChange={(e) => update(i, { price: e.target.value })}
                  />
                </Field>
              )}
              {sale && (
                <Field label={t("discount")}>
                  <GuidedInput data-help-id="Forms.039"
                    value={line.discount}
                    onChange={(e) => update(i, { discount: e.target.value })}
                  />
                </Field>
              )}
              <HelpButton data-help-disabled-reason={(lines.length === 1) ? t("gdKeepLine") : ""} data-help-id="Forms.040"
                type="button"
                disabled={lines.length === 1}
                onClick={() =>
                  setLines((prev) => prev.filter((_, j) => j !== i))
                }
              >
                {t("remove")}
              </HelpButton>
              <details>
                <summary data-help-id="Forms.041">{t("lotTitle")}</summary>
                <Field label={t("lotCode")}>
                  <GuidedInput data-help-id="Forms.042"
                    value={line.batch ?? ""}
                    onChange={(e) => update(i, { batch: e.target.value })}
                  />
                </Field>
                <Field label={t("lotSerials")}>
                  <GuidedInput data-help-id="Forms.043"
                    value={line.serials ?? ""}
                    onChange={(e) => update(i, { serials: e.target.value })}
                  />
                </Field>
                {(kind === "receipt" || kind === "adjustment") && (
                  <Field label={t("lotExpiry")}>
                    <GuidedInput data-help-id="Forms.044"
                      type="date"
                      value={line.expiry ?? ""}
                      onChange={(e) => update(i, { expiry: e.target.value })}
                    />
                  </Field>
                )}
              </details>
            </div>
          ))}
        </div>
        {receiptIssues.length > 0 && (
          <aside className="notice" role="status" aria-label={t("stReceiptDraftIssues")}>
            <strong>{t("stReceiptDraftIssues")}</strong>
            <ul>{receiptIssues.map((issue, i) => <li key={i}>{t(issue.key).replace("{rows}", issue.rows.join(", "))}</li>)}</ul>
          </aside>
        )}
        <button data-help-id="Forms.045"
          type="button"
          onClick={() =>
            setLines((prev) => [
              ...prev,
              {
                key: crypto.randomUUID(),
                product: "",
                qty: counting ? "" : "1",
                price: "",
                discount: "0",
              },
            ])
          }
        >
          {t("addLine")}
        </button>
        {counting && (
          <div className="toolbar">
            <HelpButton type="button" data-help-id="Forms.055" data-help-key="stCountSheet"
              data-help-disabled-reason={busy ? t("loading") : countSheetDisabled ? t("stCountSheetSelect") : ""}
              disabled={busy || countSheetDisabled} onClick={() => void exportCountSheet()}>
              {t("stCountSheet")}
            </HelpButton>
            {exportNotice === "sheet" && <span role="status">{t("stCountSheetSaved")}</span>}
          </div>
        )}
        {sale && (
          <div className="sale-total">
            <Field label={t("discount")}>
              <GuidedInput data-help-id="Forms.046"
                value={discount}
                onChange={(e) => setDiscount(e.target.value)}
              />
            </Field>
            <strong>
              {t("total")}: {money(total)}
            </strong>
          </div>
        )}
        </fieldset>
        {review && (
          <section aria-labelledby="stock-count-review">
            <h2 id="stock-count-review" tabIndex={-1} ref={reviewHeading}>{t("stCountReview")} · {review.result.storeName}</h2>
            <p>{t("note")}: {review.count.note}</p>
            <p role="status">{t(hasDifferences ? "stCountReviewInstruction" : "stCountMatches")}</p>
            <p className="footnote">{t("stCountExportNotice")}</p>
            <div className="toolbar">
              <label>
                <input type="checkbox" data-help-id="Forms.053"
                  data-help-key="stCountOnlyDifferences" checked={differencesOnly}
                  onChange={e => setDifferencesOnly(e.target.checked)} />
                {t("stCountOnlyDifferences")}
              </label>
              <span>{t("stCountShown")}: {visibleReviewRows.length} / {review.result.rows.length}</span>
              <HelpButton type="button" data-help-id="Forms.054" data-help-key="stCountExport"
                data-help-disabled-reason={busy ? t("loading") : ""}
                disabled={busy} onClick={() => void exportReview()}>
                {t("stCountExport")}
              </HelpButton>
            </div>
            {exportNotice === "review" && <p role="status">{t("stCountExportSaved")}</p>}
            <div className="table-wrap" role="region" aria-label={t("stCountReview")} tabIndex={0}>
              <table>
                <thead><tr>
                  <th scope="col">{t("products")}</th>
                  <th scope="col">{t("stCountOnHand")}</th>
                  <th scope="col">{t("stCounted")}</th>
                  <th scope="col">{t("stCountDifference")}</th>
                  <th scope="col">{t("stCountValueChange")}</th>
                  <th scope="col">{t("stReserved")}</th>
                </tr></thead>
                <tbody>{visibleReviewRows.map((row) => (
                  <tr key={row.product}>
                    <th scope="row">{row.sku} · {row.name}</th>
                    <td>{quantity(row.onHand)} {t(row.unit)}</td>
                    <td>{quantity(row.counted)} {t(row.unit)}</td>
                    <td>{row.difference > 0 && "+"}{quantity(row.difference)} {t(row.unit)}</td>
                    <td>{row.valueChange > 0 && "+"}{money(row.valueChange)}</td>
                    <td>{quantity(row.reserved)} {t(row.unit)}{row.reserved > row.counted && <div>{t("stCountReserveShortage")}</div>}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </section>
        )}
        <div className="modal-actions">
          <button data-help-id="Forms.047" type="button" onClick={close}>
            {t("cancel")}
          </button>
          {review && <button data-help-id="Forms.052" type="button" disabled={busy} onClick={() => {
            setReview(null);
            setError("");
            requestAnimationFrame(() => reviewButton.current?.focus());
          }}>{t("stCountEdit")}</button>}
          <HelpButton ref={reviewButton}
            data-help-id="Forms.048" data-help-key={counting ? (review ? "stCountPost" : "stCountReview") : "post"}
            data-help-topic={counting ? "stockCount" : undefined}
            data-help-disabled-reason={busy ? t("loading") : (review && !hasDifferences ? t("stCountMatches") : "")}
            className="primary" disabled={busy || (review !== null && !hasDifferences)}>
            {t(counting ? (review ? "stCountPost" : "stCountReview") : "post")}
          </HelpButton>
        </div>
      </form>
    </Modal>
  );
}
export function ReturnForm({
  doc,
  lines,
  close,
}: {
  doc: Document;
  lines: Line[];
  close: () => void;
}) {
  const [error, setError] = useState("");
  const { t, act, busy, confirm, quantity } = useUI();
  const [id] = useState(crypto.randomUUID());
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const selected = lines
      .map((l) => ({
        line: l.id,
        qty: scaled(String(form.get(l.id) || "0"), 3),
      }))
      .filter((l) => l.qty > 0);
    if (!(await confirm(t("confirmPost")))) return;
    await act("returnSale", { id, sale: doc.id, lines: selected });
    close();
  }
  return (
    <Modal title={t("returnItems")} close={close}>
      <form
        onSubmit={(e) => {
          void save(e).catch((e) =>
            setError(errorText(e)),
          );
        }}
      >
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        {lines.map((l) => (
          <Field
            key={l.id}
            label={`${l.name} · ${quantity(l.qty - l.returned)} ${t(l.unit as Key)}`}
          >
            <GuidedInput data-help-disabled-reason={(l.returned === l.qty) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="Forms.049"
              name={l.id}
              placeholder="Например: 1"
              defaultValue="0"
              disabled={l.returned === l.qty}
            />
          </Field>
        ))}
        <div className="modal-actions">
          <button data-help-id="Forms.050" type="button" onClick={close}>
            {t("cancel")}
          </button>
          <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Forms.051" className="primary" disabled={busy}>
            {t("post")}
          </HelpButton>
        </div>
      </form>
    </Modal>
  );
}
