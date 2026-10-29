import { actions, type Document } from "../shared/contracts.js";
import {
  BULK_TRANSFER_LIMIT,
  bulkTransferInput,
  type BulkTransferInput,
  type BulkTransferItem,
  type BulkTransferPage,
  type BulkTransferPreview,
  type TransferSelection,
} from "../shared/bulk-transfer.js";
import type { Service } from "./service.js";
import { RESERVED_SQL } from "./availability.js";
import { fingerprint } from "./ledger.js";
import { add, mulDiv } from "./numbers.js";
import { likePattern } from "./search-fold.js";

function activeStore(svc: Service, id: string) {
  const store = svc.db.one<{ name: string }>(
    "SELECT name FROM stores WHERE id=? AND active=1",
    id,
  );
  if (!store) throw new Error("Магазин не найден или отключён");
  return store.name;
}

/** Свободный физический остаток; ни поступления, ни «в пути» не дают права отгрузки. */
export function bulkTransferItems(
  svc: Service,
  input: {
    store: string;
    search?: string;
    category?: string;
    limit: number;
    offset: number;
  },
): BulkTransferPage {
  activeStore(svc, input.store);
  const pattern = likePattern(input.search ?? "");
  const params = [
    input.store,
    input.category ?? "",
    input.category ?? "",
    pattern,
    pattern,
    pattern,
  ];
  const joins = `FROM balances b JOIN products p ON p.id=b.product LEFT JOIN ${RESERVED_SQL} r ON r.store=b.store AND r.product=b.product`;
  const where = `b.store=? AND p.active=1 AND b.qty-COALESCE(r.qty,0)>0 AND (?='' OR p.category=?)
    AND (storeflow_fold(p.name) LIKE ? ESCAPE '\\' OR storeflow_fold(p.sku) LIKE ? ESCAPE '\\' OR storeflow_fold(p.barcode) LIKE ? ESCAPE '\\')`;
  const total = svc.db.one<{ n: number }>(
    `SELECT COUNT(*) n ${joins} WHERE ${where}`,
    ...params,
  )!.n;
  const rows = svc.db.all<BulkTransferItem>(
    `SELECT p.id product,p.sku,p.name,COALESCE(p.category,'') category,p.unit,b.qty,COALESCE(r.qty,0) reserved,b.qty-COALESCE(r.qty,0) available
    ${joins} WHERE ${where} ORDER BY storeflow_sortkey(p.name),p.name,p.sku,p.id LIMIT ? OFFSET ?`,
    ...params,
    input.limit,
    input.offset,
  );
  return { total, rows };
}

/** Общий неизменяющий предпросмотр для UI и AI. */
export function previewBulkTransfer(
  svc: Service,
  raw: BulkTransferInput,
): BulkTransferPreview {
  const input = bulkTransferInput.parse(raw);
  const from = activeStore(svc, input.store),
    to = activeStore(svc, input.target);
  if (input.store === input.target)
    throw new Error("Магазины перемещения должны отличаться");
  if (new Set(input.lines.map((l) => l.product)).size !== input.lines.length)
    throw new Error("Объедините повторяющиеся товары в одну позицию");
  const lines = input.lines.map((line) => {
    const p = svc.ledger.product(line.product);
    if (!p.active) throw new Error("Товар архивирован: " + p.name);
    if (p.unit === "pcs" && line.qty % 1000 !== 0)
      throw new Error("Штучный товар требует целого количества");
    const current = svc.ledger.balance(input.store, p.id);
    const reserved = svc.ledger.reserved(input.store, p.id);
    const available = current.qty - reserved;
    if (line.qty > available)
      throw new Error(
        `Недостаточно свободного остатка для перемещения: ${p.sku}`,
      );
    const cost =
      line.qty === current.qty
        ? current.value
        : mulDiv(current.value, line.qty, current.qty);
    return {
      product: p.id,
      sku: p.sku,
      name: p.name,
      category: p.category ?? "",
      unit: p.unit,
      qty: current.qty,
      reserved,
      available,
      sending: line.qty,
      after: current.qty - line.qty,
      freeAfter: available - line.qty,
      targetQty: svc.ledger.balance(input.target, p.id).qty,
      cost,
    };
  });
  const cost = lines.reduce((n, l) => add(n, l.cost), 0);
  const value = { input, from, to, lines, cost };
  return { ...value, hash: fingerprint(value) };
}

/** Выбор модели — только фильтр; реальные UUID и количества разрешает core. */
export function selectBulkTransfer(
  svc: Service,
  store: string,
  target: string,
  selection: TransferSelection,
  quantity?: number,
): BulkTransferPreview {
  let lines: BulkTransferInput["lines"];
  if (selection.kind === "skus") {
    activeStore(svc, store);
    if (new Set(selection.skus).size !== selection.skus.length)
      throw new Error("Артикулы для перемещения не должны повторяться");
    lines = selection.skus.map((sku) => {
      const p = svc.db.one<{ id: string }>(
        "SELECT id FROM products WHERE sku=? AND active=1",
        sku,
      );
      if (!p || svc.ledger.available(store, p.id) <= 0)
        throw new Error(
          `Нет свободного активного товара для перемещения: ${sku}`,
        );
      return {
        product: p.id,
        qty: quantity ?? svc.ledger.available(store, p.id),
      };
    });
  } else {
    const page = bulkTransferItems(svc, {
      store,
      search: selection.kind === "search" ? selection.query : "",
      category:
        selection.kind === "category"
          ? selection.category
          : selection.kind === "search"
            ? selection.category
            : "",
      limit: BULK_TRANSFER_LIMIT + 1,
      offset: 0,
    });
    if (page.total > BULK_TRANSFER_LIMIT)
      throw new Error(
        "В перемещении больше 500 товаров: уточните поиск или категорию",
      );
    lines = page.rows.map((r) => ({
      product: r.product,
      qty: quantity ?? r.available,
    }));
  }
  if (!lines.length)
    throw new Error(
      "Нет свободных товаров для перемещения по выбранным условиям",
    );
  return previewBulkTransfer(
    svc,
    bulkTransferInput.parse({ store, target, lines }),
  );
}

/** Сверка и единственный штатный transfer выполняются в одной транзакции. */
export function postBulkTransfer(
  svc: Service,
  input: BulkTransferInput & { id: string; hash: string; confirm: true },
): Document {
  const posting = actions.post.parse({
    id: input.id,
    kind: "transfer",
    store: input.store,
    target: input.target,
    note: input.note,
    lotPolicy: input.lotPolicy,
    lines: input.lines,
  });
  return svc.db.transaction(() => {
    if (svc.db.one("SELECT id FROM documents WHERE id=?", input.id))
      return svc.ledger.postInside(posting); // Ledger проверяет тот же payload до идемпотентного ответа.
    const preview = previewBulkTransfer(
      svc,
      bulkTransferInput.parse({
        store: input.store,
        target: input.target,
        note: input.note,
        lotPolicy: input.lotPolicy,
        lines: input.lines,
      }),
    );
    if (preview.hash !== input.hash)
      throw new Error(
        "Остатки или параметры изменились: обновите предпросмотр перемещения",
      );
    return svc.ledger.postInside(posting);
  });
}
