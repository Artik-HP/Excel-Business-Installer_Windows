import { HelpButton } from "./HoverHelp";
import { GuidedInput } from "./guidance";
import { useEffect, useRef, useState } from "react";
import type { Document } from "../shared/contracts";
import {
  BULK_TRANSFER_LIMIT,
  type BulkTransferItem,
  type BulkTransferPage,
  type BulkTransferPreview,
  type TransferSelection,
} from "../shared/bulk-transfer";
import { scaled } from "../core/numbers";
import { Field, Modal, Table, useUI, errorText } from "./ui";
import type { Key } from "./i18n";

type Picked = { item: BulkTransferItem; amount: string };
export function BulkTransferForm({
  store: initialStore,
  close,
}: {
  store: string;
  close: () => void;
}) {
  const { t, data, act, busy, quantity, money, confirm } = useUI();
  const [store, setStore] = useState(initialStore);
  const [target, setTarget] = useState("");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<BulkTransferPage>({ total: 0, rows: [] });
  const [selected, setSelected] = useState<Map<string, Picked>>(new Map());
  const [preview, setPreview] = useState<BulkTransferPreview>();
  const [note, setNote] = useState("");
  const [lotPolicy, setLotPolicy] = useState<"fifo" | "fefo">("fefo");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState<Document>();
  const token = useRef(0),
    posting = useRef(false),
    documentId = useRef(crypto.randomUUID());
  const change = () => {
    token.current++;
    setPreview(undefined);
    setError("");
  };
  useEffect(() => {
    let valid = true;
    setLoading(!!store);
    if (!store) {
      setPage({ total: 0, rows: [] });
      return;
    }
    const timer = setTimeout(() => {
      void window.storeflow
        .call<BulkTransferPage>("bulkTransferItems", {
          store,
          search,
          category,
          offset,
          limit: 50,
        })
        .then((value) => {
          if (valid) setPage(value);
        })
        .catch((e) => {
          if (valid) setError(errorText(e));
        })
        .finally(() => {
          if (valid) setLoading(false);
        });
    }, 150);
    return () => {
      valid = false;
      clearTimeout(timer);
    };
  }, [store, search, category, offset, data]);
  useEffect(
    () => () => {
      token.current++;
    },
    [],
  );
  function choose(items: BulkTransferItem[]) {
    if (
      selected.size +
        items.filter((item) => !selected.has(item.product)).length >
      BULK_TRANSFER_LIMIT
    ) {
      setError(t("btLimit"));
      return;
    }
    change();
    setSelected((old) => {
      const next = new Map(old);
      for (const item of items)
        if (!next.has(item.product))
          next.set(item.product, {
            item,
            amount: String(item.available / 1000),
          });
      return next;
    });
  }
  async function chooseAll() {
    if (!store || !target) {
      setError(t("btChooseStores"));
      return;
    }
    change();
    const current = token.current;
    const selection: TransferSelection = search.trim()
      ? {
          kind: "search",
          query: search.trim(),
          ...(category ? { category } : {}),
        }
      : category
        ? { kind: "category", category }
        : { kind: "all" };
    const result = await act<BulkTransferPreview>("bulkTransferSelect", {
      store,
      target,
      selection,
    });
    if (current !== token.current) return;
    setSelected(
      new Map(
        result.lines.map((item) => [
          item.product,
          { item, amount: String(item.sending / 1000) },
        ]),
      ),
    );
  }
  async function prepare() {
    change();
    const current = token.current;
    const value = await act<BulkTransferPreview>("bulkTransferPreview", {
      store,
      target,
      note,
      lotPolicy,
      lines: [...selected].map(([product, p]) => ({
        product,
        qty: scaled(p.amount, 3),
      })),
    });
    if (current === token.current) {
      documentId.current = crypto.randomUUID();
      setPreview(value);
    }
  }
  async function send() {
    if (!preview || posting.current) return;
    posting.current = true;
    const current = token.current;
    try {
      if (
        !(await confirm(
          `${preview.from} → ${preview.to}. ${preview.lines.map((l) => `${l.sku}: ${quantity(l.sending)} ${t(l.unit as Key)}`).join("; ")}. ${t("btHint")}`,
        ))
      )
        return;
      if (current !== token.current) return;
      const document = await act<Document>("bulkTransferPost", {
        ...preview.input,
        id: documentId.current,
        hash: preview.hash,
        confirm: true,
      });
      if (current === token.current) {
        setSent(document);
        setPreview(undefined);
      }
    } finally {
      posting.current = false;
    }
  }
  const safe = (job: () => Promise<unknown>) =>
    void job().catch((e) => setError(errorText(e)));
  const active = data.stores.filter((s) => s.active);
  return (
    <Modal title={t("btTitle")} close={close}>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      {sent ? (
        <>
          <p role="status">
            {t("btSent")} <code>{sent.id.slice(0, 8)}</code>
          </p>
          <p>{t("btHint")}</p>
          <button data-help-id="BulkTransfer.001" onClick={close}>{t("close")}</button>
        </>
      ) : (
        <>
          <p className="footnote">
            {t("btHint")} {t("btLimit")}
          </p>
          <fieldset disabled={busy} className="bt-fields">
            <div className="form-grid">
              <Field label={t("btFrom")}>
                <select data-help-id="BulkTransfer.002"
                  value={store}
                  onChange={(e) => {
                    change();
                    setStore(e.target.value);
                    if (target === e.target.value) setTarget("");
                    setSelected(new Map());
                    setOffset(0);
                    setPage({ total: 0, rows: [] });
                  }}
                >
                  <option value="">—</option>
                  {active.map((s) => (
                    <option value={s.id} key={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("btTo")}>
                <select data-help-id="BulkTransfer.003"
                  value={target}
                  onChange={(e) => {
                    change();
                    setTarget(e.target.value);
                  }}
                >
                  <option value="">—</option>
                  {active
                    .filter((s) => s.id !== store)
                    .map((s) => (
                      <option value={s.id} key={s.id}>
                        {s.name}
                      </option>
                    ))}
                </select>
              </Field>
              <Field label={t("search")}>
                <GuidedInput data-help-id="BulkTransfer.004"
                  value={search}
                  maxLength={150}
                  onChange={(e) => {
                    change();
                    setSearch(e.target.value);
                    setOffset(0);
                  }}
                />
              </Field>
              <Field label={t("category")}>
                <select data-help-id="BulkTransfer.005"
                  value={category}
                  onChange={(e) => {
                    change();
                    setCategory(e.target.value);
                    setOffset(0);
                  }}
                >
                  <option value="">{t("all")}</option>
                  {data.categories.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
              <Field label={t("lotPolicy")}>
                <select data-help-id="BulkTransfer.006"
                  value={lotPolicy}
                  onChange={(e) => {
                    change();
                    setLotPolicy(e.target.value as "fifo" | "fefo");
                  }}
                >
                  <option value="fefo">{t("lotFEFO")}</option>
                  <option value="fifo">{t("lotFIFO")}</option>
                </select>
              </Field>
              <Field label={t("note")}>
                <GuidedInput data-help-id="BulkTransfer.007"
                  value={note}
                  maxLength={2000}
                  onChange={(e) => {
                    change();
                    setNote(e.target.value);
                  }}
                />
              </Field>
            </div>
            {loading && <p role="status">{t("loading")}</p>}
            <div className="row-actions">
              <HelpButton data-help-disabled-reason={(!page.rows.length) ? "Достигнута граница текущего списка или шага." : (loading) ? "Дождитесь завершения текущей операции." : ""} data-help-id="BulkTransfer.008"
                disabled={!page.rows.length || loading}
                onClick={() => choose(page.rows)}
              >
                {t("btChoosePage")}
              </HelpButton>
              <HelpButton data-help-disabled-reason={(!store) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : (!target) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : (loading) ? "Дождитесь завершения текущей операции." : ""} data-help-id="BulkTransfer.009"
                disabled={!store || !target || loading}
                onClick={() => safe(chooseAll)}
              >
                {t("btChooseAll")}
              </HelpButton>
            </div>
            <Table
              headers={[t("btPick"), t("sku"), t("name"), t("stAvailable")]}
              rows={page.rows.map((item) => [
                <GuidedInput data-help-disabled-reason={(loading) ? "Дождитесь завершения текущей операции." : ((!selected.has(item.product) &&
                      selected.size >= BULK_TRANSFER_LIMIT)) ? "Достигнута граница текущего списка или шага." : ""} data-help-id="BulkTransfer.010"
                  key="p"
                  type="checkbox"
                  aria-label={`${t("btPick")} ${item.sku}`}
                  checked={selected.has(item.product)}
                  disabled={
                    loading ||
                    (!selected.has(item.product) &&
                      selected.size >= BULK_TRANSFER_LIMIT)
                  }
                  onChange={(e) => {
                    if (e.target.checked) choose([item]);
                    else {
                      change();
                      setSelected((old) => {
                        const next = new Map(old);
                        next.delete(item.product);
                        return next;
                      });
                    }
                  }}
                />,
                item.sku,
                item.name,
                `${quantity(item.available)} ${t(item.unit as Key)}`,
              ])}
            />
            <div className="pagination">
              <HelpButton data-help-disabled-reason={(offset === 0) ? "Достигнута граница текущего списка или шага." : (loading) ? "Дождитесь завершения текущей операции." : ""} data-help-id="BulkTransfer.011"
                disabled={offset === 0 || loading}
                onClick={() => setOffset((n) => Math.max(0, n - 50))}
              >
                {t("btPrevious")}
              </HelpButton>
              <span>
                {offset + page.rows.length} / {page.total}
              </span>
              <HelpButton data-help-disabled-reason={(offset + page.rows.length >= page.total) ? "Достигнута граница текущего списка или шага." : (loading) ? "Дождитесь завершения текущей операции." : ""} data-help-id="BulkTransfer.012"
                disabled={offset + page.rows.length >= page.total || loading}
                onClick={() => setOffset((n) => n + 50)}
              >
                {t("btNext")}
              </HelpButton>
            </div>
            <h3>
              {t("btSelected")}: {selected.size}
            </h3>
            <Table
              headers={[
                t("sku"),
                t("name"),
                t("stAvailable"),
                t("btSending"),
                t("actions"),
              ]}
              rows={[...selected].map(([id, p]) => [
                p.item.sku,
                p.item.name,
                `${quantity(p.item.available)} ${t(p.item.unit as Key)}`,
                <GuidedInput data-help-id="BulkTransfer.013"
                  key="q"
                  aria-label={`${t("btSending")} ${p.item.sku}`}
                  inputMode="decimal"
                  value={p.amount}
                  maxLength={20}
                  onChange={(e) => {
                    change();
                    const amount = e.target.value;
                    setSelected((old) =>
                      new Map(old).set(id, { ...p, amount }),
                    );
                  }}
                />,
                <button data-help-id="BulkTransfer.014"
                  key="r"
                  onClick={() => {
                    change();
                    setSelected((old) => {
                      const next = new Map(old);
                      next.delete(id);
                      return next;
                    });
                  }}
                >
                  {t("btRemove")}
                </button>,
              ])}
            />
            <HelpButton data-help-disabled-reason={(!store) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : (!target) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : (selected.size === 0) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="BulkTransfer.015"
              disabled={!store || !target || selected.size === 0}
              onClick={() => safe(prepare)}
            >
              {t("btPreview")}
            </HelpButton>
          </fieldset>
          {preview && (
            <section aria-label={t("btPreview")} className="panel">
              <h3>
                {preview.from} → {preview.to}
              </h3>
              <p>
                {t("btSelected")}: {preview.lines.length} · {t("value")}:{" "}
                {money(preview.cost)}
              </p>
              <Table
                headers={[
                  t("sku"),
                  t("name"),
                  t("stAvailable"),
                  t("btSending"),
                  t("btAfter"),
                  t("btFreeAfter"),
                  t("btDestinationQty"),
                ]}
                rows={preview.lines.map((l) => [
                  l.sku,
                  l.name,
                  quantity(l.available),
                  quantity(l.sending),
                  quantity(l.after),
                  quantity(l.freeAfter),
                  quantity(l.targetQty),
                ])}
              />
              <p className="footnote">{t("btBeforeSend")}</p>
              <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="BulkTransfer.016"
                className="primary"
                disabled={busy}
                onClick={() => safe(send)}
              >
                {t("btSend")}
              </HelpButton>
            </section>
          )}
        </>
      )}
    </Modal>
  );
}
