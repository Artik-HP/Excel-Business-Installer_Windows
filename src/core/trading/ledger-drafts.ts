import { randomUUID } from "node:crypto";
import type { Service } from "../service.js";
import { actions } from "../../shared/contracts.js";
import { fingerprint } from "../ledger.js";
import { units } from "./planner.js";
import type {
  TradePlan,
  TradeTransferPreview,
  TradeTransferGroup,
  TradeTransferBatch,
} from "../../shared/trading.js";

type Binding = { label: string; store: string };
type DraftRow = {
  id: string;
  owner: string;
  hash: string;
  created: string;
  status: TradeTransferBatch["status"];
  payload: string;
};
const add = (a: number, b: number) => {
  const n = a + b;
  if (!Number.isSafeInteger(n) || n > 1_000_000_000)
    throw new Error("Количество черновика превышает лимит учёта");
  return n;
};

export function previewTransferDrafts(
  svc: Service,
  plan: TradePlan,
  bindings: Binding[],
): TradeTransferPreview {
  if (!plan.lines.length || plan.lines.length > 10000)
    throw new Error("План должен содержать от 1 до 10000 перемещений");
  const labels = [...new Set(plan.lines.flatMap((x) => [x.from, x.to]))].sort();
  const mapping = new Map(bindings.map((x) => [x.label, x.store]));
  if (
    mapping.size !== bindings.length ||
    mapping.size !== labels.length ||
    labels.some((x) => !mapping.has(x)) ||
    new Set(mapping.values()).size !== mapping.size
  )
    throw new Error(
      "Сопоставьте каждую точку плана с отдельной активной точкой учёта",
    );
  const stores = new Map(
    labels.map((label) => {
      const store = svc.db.one<{ id: string; name: string; active: number }>(
        "SELECT id,name,active FROM stores WHERE id=?",
        mapping.get(label)!,
      );
      if (!store?.active)
        throw new Error("Сопоставленная точка отсутствует или отключена");
      return [label, store] as const;
    }),
  );
  const groups = new Map<string, TradeTransferGroup>();
  const products = new Map<
    string,
    { id: string; sku: string; name: string; unit: string; active: number }
  >();
  for (const line of plan.lines) {
    let product = products.get(line.sku);
    if (!product) {
      product = svc.db.one(
        "SELECT id,sku,name,unit,active FROM products WHERE sku=?",
        line.sku,
      );
      if (product) products.set(line.sku, product);
    }
    if (!product?.active)
      throw new Error(
        `Активный товар с точным артикулом не найден: ${line.sku}`,
      );
    const qty = units(line.quantity, line.sku, "reject");
    if (
      !qty ||
      qty > 1_000_000_000 ||
      (product.unit === "pcs" && qty % 1000 !== 0)
    )
      throw new Error(`Количество несовместимо с единицей учёта: ${line.sku}`);
    const from = stores.get(line.from)!,
      to = stores.get(line.to)!;
    if (from.id === to.id)
      throw new Error("Магазины перемещения должны отличаться");
    const key = JSON.stringify([from.id, to.id]),
      group = groups.get(key) ?? {
        id: "",
        store: from.id,
        target: to.id,
        from: from.name,
        to: to.name,
        lines: [],
      };
    const existing = group.lines.find((x) => x.product === product.id);
    if (existing) existing.qty = add(existing.qty, qty);
    else
      group.lines.push({
        product: product.id,
        sku: product.sku,
        name: product.name,
        unit: product.unit,
        qty,
        available:
          svc.ledger.balance(from.id, product.id).qty -
          svc.ledger.reserved(from.id, product.id),
      });
    if (group.lines.length > 500 || groups.size > 100)
      throw new Error("План превышает лимит комплекта черновиков");
    groups.set(key, group);
  }
  if (groups.size > 100)
    throw new Error("План превышает лимит комплекта черновиков");
  const totals = new Map<
    string,
    { store: string; product: string; sku: string; qty: number }
  >();
  for (const group of groups.values())
    for (const line of group.lines) {
      const key = JSON.stringify([group.store, line.product]),
        old = totals.get(key);
      totals.set(key, {
        store: group.store,
        product: line.product,
        sku: line.sku,
        qty: add(old?.qty ?? 0, line.qty),
      });
    }
  const warnings: string[] = [];
  for (const total of totals.values()) {
    const free =
      svc.ledger.balance(total.store, total.product).qty -
      svc.ledger.reserved(total.store, total.product);
    if (total.qty > free)
      warnings.push(
        `Доступный учётный остаток меньше плана: ${total.sku}. Перед проведением требуется сверка.`,
      );
  }
  const result = {
    plan: plan.id,
    groups: [...groups.values()]
      .sort(
        (a, b) =>
          a.store.localeCompare(b.store) || a.target.localeCompare(b.target),
      )
      .map((x) => ({
        ...x,
        lines: x.lines.sort((a, b) => a.sku.localeCompare(b.sku)),
      })),
    warnings,
  };
  return { ...result, hash: fingerprint(result) };
}

function batch(row: DraftRow): TradeTransferBatch {
  const value = JSON.parse(row.payload) as TradeTransferPreview;
  if (
    value.plan !== row.id ||
    value.hash !== row.hash ||
    fingerprint({
      plan: value.plan,
      groups: value.groups.map((group) => ({ ...group, id: "" })),
      warnings: value.warnings,
    }) !== row.hash
  )
    throw new Error("Комплект черновиков повреждён: проведение запрещено");
  return {
    ...value,
    id: row.id,
    created: row.created,
    status: row.status,
  };
}
function owned(svc: Service, id: string, owner: string): DraftRow {
  const row = svc.db.one<DraftRow>(
    "SELECT * FROM trade_transfer_drafts WHERE id=? AND owner=?",
    id,
    owner,
  );
  if (!row)
    throw new Error("Комплект черновиков не найден для этого пользователя");
  return row;
}
export function createTransferDrafts(
  svc: Service,
  preview: TradeTransferPreview,
  owner: string,
): TradeTransferBatch {
  return svc.db.transaction(() => {
    const old = svc.db.one<DraftRow>(
      "SELECT * FROM trade_transfer_drafts WHERE id=?",
      preview.plan,
    );
    if (old) {
      if (old.owner !== owner || old.hash !== preview.hash)
        throw new Error(
          "Для этого плана уже сохранён другой комплект черновиков",
        );
      return batch(old);
    }
    const count = svc.db.one<{ n: number }>(
      "SELECT COUNT(*) n FROM trade_transfer_drafts WHERE owner=? AND status='draft'",
      owner,
    )!.n;
    if (count >= 100)
      throw new Error(
        "Достигнут лимит черновиков: проведите или отмените ненужные комплекты",
      );
    const value = {
      ...preview,
      groups: preview.groups.map((group) => ({ ...group, id: randomUUID() })),
    };
    const created = new Date().toISOString();
    svc.db.run(
      "INSERT INTO trade_transfer_drafts VALUES(?,?,?,?,?,?)",
      preview.plan,
      owner,
      preview.hash,
      created,
      "draft",
      JSON.stringify(value),
    );
    svc.ledger.audit("trade.transfer.draft", preview.plan, {
      owner,
      hash: preview.hash,
      documents: value.groups.length,
    });
    return batch(owned(svc, preview.plan, owner));
  });
}
export function listTransferDrafts(
  svc: Service,
  owner: string,
): TradeTransferBatch[] {
  return svc.db
    .all<DraftRow>(
      "SELECT * FROM trade_transfer_drafts WHERE owner=? ORDER BY CASE WHEN status='draft' THEN 0 ELSE 1 END,created DESC,id DESC LIMIT 100",
      owner,
    )
    .map(batch);
}
export function existingTransferDraft(
  svc: Service,
  id: string,
  owner: string,
  hash: string,
): TradeTransferBatch | null {
  const row = svc.db.one<DraftRow>(
    "SELECT * FROM trade_transfer_drafts WHERE id=?",
    id,
  );
  if (!row) return null;
  if (row.owner !== owner || row.hash !== hash)
    throw new Error("Для этого плана уже сохранён другой комплект черновиков");
  return batch(row);
}
export function postTransferDrafts(
  svc: Service,
  id: string,
  owner: string,
): TradeTransferBatch {
  return svc.db.transaction(() => {
    const row = owned(svc, id, owner),
      value = batch(row);
    if (row.status === "posted") return value;
    if (row.status !== "draft")
      throw new Error("Отменённый комплект нельзя провести");
    // All document validation, physical stock, reservations, lots and costing use
    // the original Ledger. A failure rolls back every document and batch state.
    for (const group of value.groups) {
      for (const line of group.lines) {
        const current = svc.ledger.product(line.product);
        if (current.sku !== line.sku || current.unit !== line.unit)
          throw new Error("Каталог изменился: создайте новый план и черновики");
      }
      svc.ledger.postInside(
        actions.post.parse({
          id: group.id,
          kind: "transfer",
          store: group.store,
          target: group.target,
          note: `Торговый план ${value.plan}`,
          lines: group.lines.map((line) => ({
            product: line.product,
            qty: line.qty,
          })),
        }),
      );
    }
    svc.db.run(
      "UPDATE trade_transfer_drafts SET status='posted' WHERE id=?",
      id,
    );
    svc.ledger.audit("trade.transfer.post", id, {
      owner,
      documents: value.groups.map((x) => x.id),
    });
    return { ...value, status: "posted" };
  });
}
export function cancelTransferDrafts(
  svc: Service,
  id: string,
  owner: string,
): TradeTransferBatch {
  return svc.db.transaction(() => {
    const row = owned(svc, id, owner);
    if (row.status === "posted")
      throw new Error("Проведённый комплект нельзя отменить как черновик");
    svc.db.run(
      "UPDATE trade_transfer_drafts SET status='cancelled' WHERE id=?",
      id,
    );
    svc.ledger.audit("trade.transfer.cancel", id, { owner });
    return { ...batch(row), status: "cancelled" };
  });
}
