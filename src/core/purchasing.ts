import { randomUUID } from "node:crypto";
import type { z } from "zod";
import { actions } from "../shared/contracts.js";
import type { Supplier } from "../shared/contracts.js";
import {
  openPurchaseStatuses,
  type PriceCompareRow,
  type PurchaseDetail,
  type PurchaseLineRow,
  type PurchaseOrderRow,
  type PurchaseReceiptRow,
  type PurchaseStatus,
  type ReconcileRow,
  type ReconcileStatus,
  type Reconciliation,
  type ReorderGroup,
  type ReorderLine,
  type ReorderPlan,
} from "../shared/purchasing.js";
import type { ExcelSheet } from "../shared/contracts.js";
import type { Ledger } from "./ledger.js";
import { mulDiv, scaled } from "./numbers.js";
import { foldQuery, likePattern } from "./search-fold.js";
import { EXPECTED_SQL, INCOMING_SQL, RESERVED_SQL } from "./availability.js";
import {
  planReorder,
  type ReorderItem,
  type SupplierOffer,
} from "./reorder.js";

// Закупки: расчёт заказа, заказы поставщикам с жизненным циклом, приёмка, сверка с накладной,
// сравнение цен поставщиков. Складские проводки выполняет Ledger (приёмка = обычное поступление),
// поэтому себестоимость и остатки считаются теми же правилами, что и раньше.

const ORDER_SELECT = `SELECT po.id,po.number,po.supplier,s.name supplierName,po.store,st.name storeName,po.status,po.note,po.expected,po.created,po.updated,po.approved,po.sent,po.closed,
  (SELECT COUNT(*) FROM purchase_lines l WHERE l.purchase=po.id) lines,
  COALESCE((SELECT SUM((l.price*l.qty+500)/1000) FROM purchase_lines l WHERE l.purchase=po.id),0) total,
  COALESCE((SELECT SUM((l.price*l.received+500)/1000) FROM purchase_lines l WHERE l.purchase=po.id),0) receivedValue
  FROM purchase_orders po JOIN suppliers s ON s.id=po.supplier JOIN stores st ON st.id=po.store`;

const localDay = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

type PlanInput = z.output<typeof actions.purchasePlan>;
type SaveInput = z.output<typeof actions.purchaseSave>;
type ReceiveInput = z.output<typeof actions.purchaseReceive>;
type PlanSnapshot = { store: {id:string;name:string}; rows: Omit<ReorderItem,"offers">[]; offers: Map<string,SupplierOffer[]>; at:string; since:string; revision:string; windowDays:number };
type CachedPlan = {plan:ReorderPlan; source:PlanSnapshot; writeRevision:string; owner:string; expires:number; created:Map<string,{fingerprint:string;id:string;supplier:string}>};

export class Purchasing {
  private plans = new Map<string,CachedPlan>();
  constructor(public ledger: Ledger) {}
  get db() {
    return this.ledger.db;
  }

  // ---------- расчёт заказа ----------
  /** Предложения поставщиков по товарам: прайс товара у поставщика + основной поставщик из карточки. */
  private offers(): Map<string, SupplierOffer[]> {
    const map = new Map<string, SupplierOffer[]>();
    const push = (product: string, offer: SupplierOffer) => {
      const list = map.get(product) ?? [];
      list.push(offer);
      map.set(product, list);
    };
    const listed = new Set<string>();
    for (const r of this.db.all<{
      product: string;
      supplier: string;
      supplierName: string;
      code: string;
      price: number;
      moq: number;
      pack: number;
      leadDays: number;
      minOrder: number;
      currency: string;
      main: string | null;
    }>(
      `SELECT ps.product,ps.supplier,s.name supplierName,ps.code,ps.price,ps.moq,ps.pack,COALESCE(NULLIF(ps.leadDays,0),s.leadDays) leadDays,s.minOrder,s.currency,p.supplier main FROM product_suppliers ps JOIN suppliers s ON s.id=ps.supplier JOIN products p ON p.id=ps.product WHERE s.active=1`,
    )) {
      listed.add(r.product + "|" + r.supplier);
      push(r.product, {
        supplier: r.supplier,
        supplierName: r.supplierName,
        price: r.price,
        code: r.code,
        moq: r.moq,
        pack: r.pack,
        leadDays: r.leadDays,
        primary: r.main === r.supplier,
        minOrder: r.minOrder,
        currency: r.currency,
      });
    }
    // Основной поставщик из карточки товара участвует, даже если для него нет цены.
    for (const r of this.db.all<{
      product: string;
      supplier: string;
      supplierName: string;
      leadDays: number;
      minOrder: number;
      currency: string;
    }>(
      `SELECT p.id product,s.id supplier,s.name supplierName,s.leadDays,s.minOrder,s.currency FROM products p JOIN suppliers s ON s.id=p.supplier WHERE s.active=1`,
    ))
      if (!listed.has(r.product + "|" + r.supplier))
        push(r.product, {
          supplier: r.supplier,
          supplierName: r.supplierName,
          price: 0,
          code: "",
          moq: 0,
          pack: 0,
          leadDays: r.leadDays,
          primary: true,
          minOrder: r.minOrder,
          currency: r.currency,
        });
    return map;
  }
  plan(input: PlanInput, owner = "local"): ReorderPlan {
    return this.db.readSnapshot(() => this.planInside(input,owner));
  }
  private planInside(input: PlanInput, owner:string, frozen?:PlanSnapshot): ReorderPlan {
    const at = frozen?.at ?? new Date().toISOString();
    const store = frozen?.store ?? this.db.one<{ id: string; name: string }>(
      "SELECT id,name FROM stores WHERE id=?",
      input.store,
    );
    if (!store) throw new Error("Точка не найдена");
    const since = frozen?.since ?? new Date(
      Date.parse(at) - input.windowDays * 24 * 3600 * 1000,
    ).toISOString();
    const rows = frozen?.rows ?? this.db.all<Omit<ReorderItem, "offers">>(
      `SELECT p.id product,p.sku,p.name,p.unit,p.minimum,p.maximum,p.safety,p.pack,p.cost,
        COALESCE(b.qty,0) onHand,COALESCE(r.qty,0) reserved,COALESCE(i.qty,0) incoming,COALESCE(e.qty,0) expected,COALESCE(s.qty,0) sold
      FROM products p
      LEFT JOIN balances b ON b.product=p.id AND b.store=?
      LEFT JOIN ${RESERVED_SQL} r ON r.product=p.id AND r.store=?
      LEFT JOIN ${INCOMING_SQL} i ON i.product=p.id AND i.store=?
      LEFT JOIN ${EXPECTED_SQL} e ON e.product=p.id AND e.store=?
      LEFT JOIN (SELECT l.product product,SUM(CASE WHEN d.kind='sale' THEN l.qty ELSE -l.qty END) qty FROM lines l JOIN documents d ON d.id=l.document WHERE d.store=? AND d.kind IN ('sale','return') AND d.created>=? AND d.created<=? GROUP BY l.product) s ON s.product=p.id
      WHERE p.active=1 AND (p.minimum>0 OR p.maximum>0 OR COALESCE(b.qty,0)>0 OR COALESCE(r.qty,0)>0 OR COALESCE(i.qty,0)>0 OR COALESCE(e.qty,0)>0 OR COALESCE(s.qty,0)>0)`,
      input.store,
      input.store,
      input.store,
      input.store,
      input.store,
      since,
      at,
    );
    const offers = frozen?.offers ?? this.offers();
    const revision = frozen?.revision ?? this.db.revision;
    const lines = planReorder(
      rows.map((r) => ({ ...r, offers: offers.get(r.product) ?? [] })),
      {
        windowDays: input.windowDays,
        coverDays: input.coverDays,
        defaultLeadDays: input.defaultLeadDays,
        supplierChoice: input.supplierChoice,
        budget: input.budget,
      },
    );
    const groups = new Map<string, ReorderGroup>();
    const unassigned: ReorderLine[] = [];
    for (const line of lines) {
      if (line.supplier === null) {
        unassigned.push(line);
        continue;
      }
      let group = groups.get(line.supplier);
      if (!group) {
        const o = offers
          .get(line.product)!
          .find((x) => x.supplier === line.supplier)!;
        group = {
          supplier: line.supplier,
          supplierName: line.supplierName ?? "",
          currency: o.currency,
          minOrder: o.minOrder,
          leadDays: o.leadDays,
          lines: [],
          total: 0,
          belowMinOrder: false,
        };
        groups.set(line.supplier, group);
      }
      group.lines.push(line);
      group.total += line.amount;
    }
    for (const g of groups.values())
      g.belowMinOrder = g.minOrder > 0 && g.total > 0 && g.total < g.minOrder;
    const ordered = [...groups.values()].sort(
      (a, b) =>
        b.total - a.total || a.supplierName.localeCompare(b.supplierName),
    );
    const plan: ReorderPlan = {
      token: randomUUID(), revision, since, defaultLeadDays:input.defaultLeadDays,
      store: store.id,
      storeName: store.name,
      generated: at,
      windowDays: input.windowDays,
      coverDays: input.coverDays,
      supplierChoice: input.supplierChoice,
      budget: input.budget ?? null,
      groups: ordered,
      unassigned,
      total: ordered.reduce((s, g) => s + g.total, 0),
      lineCount: lines.filter((l) => l.qty > 0).length,
    };
    for (const [key,entry] of this.plans) if(entry.expires<Date.now()) this.plans.delete(key);
    while(this.plans.size>=16) this.plans.delete(this.plans.keys().next().value!);
    this.plans.set(plan.token,{plan,source:frozen??{store,rows,offers,at,since,revision,windowDays:input.windowDays},writeRevision:revision,owner,expires:Date.now()+10*60_000,created:new Map()});
    return plan;
  }

  private checkedPlan(token:string,owner:string) {
    const entry = this.plans.get(token);
    if (!entry || entry.owner!==owner || entry.expires<Date.now()) throw new Error("План устарел. Пересчитайте закупку.");
    return entry;
  }
  comparePlan(input:z.output<typeof actions.purchasePlanCompare>,owner="local") {
    return this.db.readSnapshot(() => {
      const entry=this.checkedPlan(input.baseline,owner);
      if(entry.source.revision!==this.db.revision) throw new Error("Исходные данные изменились. Пересчитайте оба плана.");
      if(input.params.store!==entry.source.store.id || input.params.windowDays!==entry.source.windowDays) throw new Error("Точка или период изменились. Рассчитайте новую базу сравнения.");
      return {baseline:entry.plan,variant:this.planInside(input.params,owner,entry.source)};
    });
  }
  createPlanned(input:z.output<typeof actions.purchasePlanCreate>,owner="local") {
    const entry=this.checkedPlan(input.token,owner);
    const fingerprint=JSON.stringify({supplier:input.supplier,lines:[...input.lines].sort((a,b)=>a.product.localeCompare(b.product))});
    const done=entry.created.get(input.request);
    if(done) {
      if(done.fingerprint!==fingerprint) throw new Error("Ключ повтора относится к другому заказу");
      return this.detail(done.id);
    }
    const supplierDone=Array.from(entry.created.values()).find(v=>v.supplier===input.supplier);
    if(supplierDone) {
      if(supplierDone.fingerprint!==fingerprint)throw new Error("Для поставщика уже создан черновик этого плана. Проверьте журнал.");
      return this.detail(supplierDone.id);
    }
    const group=entry.plan.groups.find(g=>g.supplier===input.supplier);
    if(!group) throw new Error("Поставщик отсутствует в плане");
    if(new Set(input.lines.map(l=>l.product)).size!==input.lines.length) throw new Error("Товар повторяется в заказе");
    for(const line of input.lines) {
      const expected=group.lines.find(l=>l.product===line.product);
      if(!expected || line.qty>expected.qty || (line.price!==undefined && line.price!==expected.price)) throw new Error("Количество или цена отличаются от допустимого плана. Пересчитайте закупку.");
      if(line.qty<expected.moq || (expected.pack>0 && line.qty%expected.pack!==0))throw new Error("Количество не соответствует упаковке или минимальной партии плана");
    }
    const detail=this.save({id:input.request,supplier:input.supplier,store:entry.plan.store,note:"",lines:input.lines},()=> {
      if(entry.expires<Date.now())throw new Error("План устарел. Пересчитайте закупку.");
      if(entry.writeRevision!==this.db.revision) throw new Error("Исходные данные изменились. План устарел, пересчитайте закупку перед созданием заказа.");
      if(this.db.one("SELECT id FROM purchase_orders WHERE id=?",input.request)) throw new Error("Идентификатор заказа уже используется. Проверьте журнал.");
    });
    entry.created.set(input.request,{fingerprint,id:detail.order.id,supplier:input.supplier});
    // Drafts do not affect EXPECTED_SQL. Further groups may use this same snapshot,
    // provided the only intervening writes were our own checked draft creation.
    entry.writeRevision=this.db.revision;
    return detail;
  }

  /**
   * Черновики заказов по плану закупки: по одному на поставщика. Поставщику, у которого в этой точке
   * уже есть черновик или утверждённый заказ, новый не создаётся (его правят вручную). Выполняется
   * одним куском в очереди worker; заказы никому не отправляются.
   */
  createDrafts(
    plan: ReorderPlan,
    note: string,
    onlySupplier?: string,
  ): { created: string[]; skipped: number } {
    const created: string[] = [];
    let skipped = 0;
    for (const group of plan.groups) {
      if (onlySupplier && group.supplier !== onlySupplier) continue;
      const lines = group.lines
        .filter((l) => l.qty > 0)
        .map((l) => ({ product: l.product, qty: l.qty, price: l.price }));
      if (!lines.length) continue;
      const open = this.db.one<{ number: string }>(
        "SELECT number FROM purchase_orders WHERE supplier=? AND store=? AND status IN ('draft','approved') LIMIT 1",
        group.supplier,
        plan.store,
      );
      if (open) {
        skipped++;
        continue;
      }
      created.push(
        this.save({
          supplier: group.supplier,
          store: plan.store,
          note: note.slice(0, 300),
          lines,
        }).order.number,
      );
    }
    return { created, skipped };
  }

  // ---------- заказы ----------
  list(filter: {
    status: string;
    supplier?: string;
    store?: string;
    number?: string;
    limit: number;
  }): PurchaseOrderRow[] {
    const statuses =
      filter.status === "all"
        ? null
        : filter.status === "open"
          ? openPurchaseStatuses
          : [filter.status];
    return this.db.all<PurchaseOrderRow>(
      `${ORDER_SELECT}
       WHERE (? IS NULL OR po.supplier=?) AND (? IS NULL OR po.store=?)
         AND (? IS NULL OR po.status IN (SELECT value FROM json_each(?)))
         AND (? IS NULL OR storeflow_fold(po.number) LIKE ? ESCAPE '\\')
       ORDER BY po.created DESC,po.number DESC LIMIT ?`,
        filter.supplier ?? null,
        filter.supplier ?? null,
        filter.store ?? null,
        filter.store ?? null,
        statuses ? 1 : null,
        JSON.stringify(statuses ?? []),
        filter.number || null,
        likePattern(filter.number ?? ""),
        filter.limit,
    );
  }
  order(id: string): PurchaseOrderRow {
    const row = this.db.one<PurchaseOrderRow>(
      `${ORDER_SELECT} WHERE po.id=?`,
      id,
    );
    if (!row) throw new Error("Заказ не найден");
    return row;
  }
  detail(id: string): PurchaseDetail {
    const order = this.order(id);
    const lines = this.db.all<PurchaseLineRow>(
      `SELECT l.id,l.product,p.sku,p.name,p.unit,COALESCE(ps.code,'') code,l.qty,l.price,l.received,(l.price*l.qty+500)/1000 amount FROM purchase_lines l JOIN products p ON p.id=l.product LEFT JOIN product_suppliers ps ON ps.product=l.product AND ps.supplier=? WHERE l.purchase=? ORDER BY storeflow_sortkey(p.name),p.name,storeflow_sortkey(p.sku),p.sku,l.id`,
      order.supplier,
      id,
    );
    const receipts = this.db.all<PurchaseReceiptRow>(
      `SELECT r.id,r.invoice,r.created,d.total FROM purchase_receipts r JOIN documents d ON d.id=r.id WHERE r.purchase=? ORDER BY r.created`,
      id,
    );
    const supplier = this.db.one<{ minOrder: number }>(
      "SELECT minOrder FROM suppliers WHERE id=?",
      order.supplier,
    )!;
    const warnings: PurchaseDetail["warnings"] = [];
    if (supplier.minOrder > 0 && order.total < supplier.minOrder)
      warnings.push("belowMinOrder");
    if (
      (order.status === "sent" || order.status === "partial") &&
      order.expected &&
      order.expected < localDay()
    )
      warnings.push("overdue");
    return { order, lines, receipts, warnings, minOrder: supplier.minOrder };
  }
  save(input: SaveInput, beforeWrite?:()=>void): PurchaseDetail {
    return this.db.transaction(() => {
      beforeWrite?.();
      const supplier = this.db.one<Supplier>(
        "SELECT * FROM suppliers WHERE id=?",
        input.supplier,
      );
      if (!supplier) throw new Error("Поставщик не найден");
      if (!supplier.active)
        throw new Error("Поставщик неактивен: " + supplier.name);
      this.ledger.checkStore(input.store);
      if (
        new Set(input.lines.map((l) => l.product)).size !== input.lines.length
      )
        throw new Error("Объедините повторяющиеся товары в одну позицию");
      const now = new Date().toISOString();
      let id = input.id;
      const existing = id
        ? this.db.one<{ status: PurchaseStatus }>(
            "SELECT status FROM purchase_orders WHERE id=?",
            id,
          )
        : undefined;
      if (existing && existing.status !== "draft")
        throw new Error("Редактировать можно только черновик заказа");
      if (existing) {
        this.db.run(
          "UPDATE purchase_orders SET supplier=?,store=?,note=?,expected=?,updated=? WHERE id=?",
          input.supplier,
          input.store,
          input.note,
          input.expected ?? null,
          now,
          id!,
        );
        this.db.run("DELETE FROM purchase_lines WHERE purchase=?", id!);
      } else {
        id = id ?? randomUUID();
        this.db.run(
          "INSERT INTO purchase_orders(id,number,supplier,store,status,note,expected,created,updated) VALUES(?,?,?,?,'draft',?,?,?,?)",
          id,
          this.ledger.nextNumber("PO", "PO"),
          input.supplier,
          input.store,
          input.note,
          input.expected ?? null,
          now,
          now,
        );
      }
      for (const l of input.lines) {
        const product = this.ledger.product(l.product);
        if (!product.active)
          throw new Error("Товар архивирован: " + product.name);
        if (product.unit === "pcs" && l.qty % 1000 !== 0)
          throw new Error(
            "Штучный товар требует целого количества: " + product.name,
          );
        const listed = this.db.one<{ price: number }>(
          "SELECT price FROM product_suppliers WHERE product=? AND supplier=?",
          l.product,
          input.supplier,
        )?.price;
        this.db.run(
          "INSERT INTO purchase_lines(id,purchase,product,qty,price,received) VALUES(?,?,?,?,?,0)",
          randomUUID(),
          id!,
          l.product,
          l.qty,
          l.price ?? (listed || product.cost),
        );
      }
      this.ledger.audit(existing ? "purchase.update" : "purchase.create", id!, {
        supplier: input.supplier,
        store: input.store,
        lines: input.lines.length,
      });
      return this.detail(id!);
    });
  }
  /** Общий переход статуса: проверяет исходное состояние и фиксирует время. */
  private move(
    id: string,
    from: PurchaseStatus[],
    to: PurchaseStatus,
    action: string,
    extra: Record<string, string | null> = {},
    details: unknown = {},
  ): PurchaseDetail {
    return this.db.transaction(() => {
      const order = this.order(id);
      if (!from.includes(order.status))
        throw new Error(
          `Действие недоступно для заказа в статусе «${order.status}»`,
        );
      const now = new Date().toISOString();
      const columns = Object.keys(extra);
      this.db.run(
        `UPDATE purchase_orders SET status=?,updated=?${columns.map((c) => `,${c}=?`).join("")} WHERE id=?`,
        to,
        now,
        ...columns.map((c) => extra[c]),
        id,
      );
      this.ledger.audit(action, id, details);
      return this.detail(id);
    });
  }
  approve(id: string): PurchaseDetail {
    const order = this.order(id);
    if (order.status === "draft" && !order.lines)
      throw new Error("В заказе нет позиций");
    return this.move(id, ["draft"], "approved", "purchase.approve", {
      approved: new Date().toISOString(),
    });
  }
  reopen(id: string): PurchaseDetail {
    return this.move(id, ["approved"], "draft", "purchase.reopen", {
      approved: null,
    });
  }
  send(id: string): PurchaseDetail {
    return this.move(id, ["approved"], "sent", "purchase.send", {
      sent: new Date().toISOString(),
    });
  }
  cancel(id: string, reason: string): PurchaseDetail {
    const order = this.order(id);
    if (order.receivedValue > 0 || this.receivedAny(id))
      throw new Error("По заказу уже есть приёмка: закройте его вместо отмены");
    return this.move(
      id,
      ["draft", "approved", "sent"],
      "cancelled",
      "purchase.cancel",
      {
        closed: new Date().toISOString(),
        note: reason
          ? [order.note, `Отмена: ${reason}`].filter(Boolean).join("\n")
          : order.note,
      },
      { reason },
    );
  }
  close(id: string, note: string): PurchaseDetail {
    const order = this.order(id);
    return this.move(
      id,
      ["partial"],
      "closed",
      "purchase.close",
      {
        closed: new Date().toISOString(),
        note: note
          ? [order.note, `Закрыт с недопоставкой: ${note}`]
              .filter(Boolean)
              .join("\n")
          : order.note,
      },
      { note },
    );
  }
  delete(id: string) {
    return this.db.transaction(() => {
      const order = this.order(id);
      if (order.status !== "draft")
        throw new Error("Удалить можно только черновик заказа");
      this.db.run("DELETE FROM purchase_lines WHERE purchase=?", id);
      this.db.run("DELETE FROM purchase_orders WHERE id=?", id);
      this.ledger.audit("purchase.delete", id, { number: order.number });
      return null;
    });
  }
  private receivedAny(id: string): boolean {
    return !!this.db.one(
      "SELECT 1 x FROM purchase_lines WHERE purchase=? AND received>0 LIMIT 1",
      id,
    );
  }

  // ---------- приёмка ----------
  receive(input: ReceiveInput): PurchaseDetail {
    return this.db.transaction(() => {
      const order = this.order(input.id);
      const lines = this.db.all<{
        id: string;
        product: string;
        qty: number;
        price: number;
        received: number;
        name: string;
      }>(
        "SELECT l.id,l.product,l.qty,l.price,l.received,p.name FROM purchase_lines l JOIN products p ON p.id=l.product WHERE l.purchase=?",
        order.id,
      );
      const byProduct = new Map(lines.map((l) => [l.product, l]));
      if (
        new Set(input.lines.map((l) => l.product)).size !== input.lines.length
      )
        throw new Error("Объедините повторяющиеся товары в одну позицию");
      for (const l of input.lines)
        if (!byProduct.has(l.product))
          throw new Error("Товар отсутствует в заказе");
      const post = actions.post.parse({
        id: input.receipt,
        kind: "receipt",
        store: order.store,
        created: input.created,
        note:
          `Поступление по заказу ${order.number}` +
          (input.invoice ? `, накладная ${input.invoice}` : ""),
        lines: input.lines.map((l) => ({
          product: l.product,
          qty: l.qty,
          price: l.price ?? byProduct.get(l.product)!.price,
        })),
      });
      // Повтор той же приёмки: проводка сверяет содержимое, счётчики не меняются.
      const done = this.db.one<{ purchase: string }>(
        "SELECT purchase FROM purchase_receipts WHERE id=?",
        input.receipt,
      );
      if (done) {
        if (done.purchase !== order.id)
          throw new Error("Идентификатор приёмки уже использован");
        this.ledger.postInside(post);
        return this.detail(order.id);
      }
      if (!["approved", "sent", "partial"].includes(order.status))
        throw new Error(
          order.status === "draft"
            ? "Утвердите заказ перед приёмкой"
            : "Заказ закрыт: приёмка невозможна",
        );
      for (const l of input.lines) {
        const line = byProduct.get(l.product)!;
        if (line.received + l.qty > line.qty)
          throw new Error(
            `Принимается больше заказанного: ${line.name} (заказано ${line.qty / 1000}, уже принято ${line.received / 1000}, сейчас ${l.qty / 1000})`,
          );
      }
      const doc = this.ledger.postInside(post);
      this.db.run(
        "INSERT INTO purchase_receipts(id,purchase,invoice,created) VALUES(?,?,?,?)",
        input.receipt,
        order.id,
        input.invoice,
        doc.created,
      );
      for (const l of input.lines)
        this.db.run(
          "UPDATE purchase_lines SET received=received+? WHERE id=?",
          l.qty,
          byProduct.get(l.product)!.id,
        );
      const left = this.db.one<{ n: number }>(
        "SELECT COUNT(*) n FROM purchase_lines WHERE purchase=? AND received<qty",
        order.id,
      )!.n;
      const now = new Date().toISOString();
      this.db.run(
        "UPDATE purchase_orders SET status=?,updated=?,closed=? WHERE id=?",
        left ? "partial" : "received",
        now,
        left ? null : now,
        order.id,
      );
      this.ledger.audit("purchase.receive", order.id, {
        receipt: input.receipt,
        invoice: input.invoice,
        lines: input.lines.length,
        complete: !left,
      });
      return this.detail(order.id);
    });
  }

  // ---------- экспорт ----------
  exportTable(id: string): { headers: string[]; rows: (string | number)[][] } {
    const d = this.detail(id);
    const rows: (string | number)[][] = d.lines.map((l) => [
      d.order.number,
      d.order.supplierName,
      d.order.storeName,
      l.sku,
      l.code,
      l.name,
      l.unit,
      l.qty / 1000,
      l.price / 100,
      l.amount / 100,
      l.received / 1000,
    ]);
    rows.push([
      d.order.number,
      d.order.supplierName,
      d.order.storeName,
      "",
      "",
      "Итого",
      "",
      "",
      "",
      d.order.total / 100,
      "",
    ]);
    return {
      headers: [
        "Заказ",
        "Поставщик",
        "Точка",
        "Артикул",
        "Код поставщика",
        "Название",
        "Единица",
        "Количество",
        "Цена",
        "Сумма",
        "Принято",
      ],
      rows,
    };
  }

  // ---------- сверка с накладной ----------
  reconcile(
    id: string,
    sheet: ExcelSheet,
    mapping: { sku: string; quantity: string; price: string },
  ): Reconciliation {
    const d = this.detail(id);
    const col = (name: string, required: boolean) => {
      if (!name) {
        if (required) throw new Error("Укажите столбцы артикула и количества");
        return -1;
      }
      const i = sheet.headers.indexOf(name);
      if (i < 0) throw new Error("Столбец не найден: " + name);
      return i;
    };
    const skuCol = col(mapping.sku, true);
    const qtyCol = col(mapping.quantity, true);
    const priceCol = col(mapping.price, false);
    type Entry = { qty: number; price: number | null; rows: number[] };
    const invoice = new Map<string, Entry>();
    const errors: Reconciliation["errors"] = [];
    sheet.rows.forEach((row, i) => {
      const rowNo = sheet.rowNumbers?.[i] ?? i + (sheet.headerRow ?? 1) + 1;
      const sku = (row[skuCol] ?? "").trim();
      const rawQty = (row[qtyCol] ?? "").trim();
      if (!sku && !rawQty) return; // пустая строка
      try {
        if (!sku) throw new Error("Пустой артикул");
        const qty = rawQty ? scaled(rawQty, 3) : 0;
        const rawPrice = priceCol >= 0 ? (row[priceCol] ?? "").trim() : "";
        const price = rawPrice ? scaled(rawPrice, 2) : null;
        const entry = invoice.get(sku) ?? { qty: 0, price: null, rows: [] };
        entry.qty += qty;
        if (entry.price === null) entry.price = price;
        entry.rows.push(rowNo);
        invoice.set(sku, entry);
      } catch (e) {
        errors.push({
          row: rowNo,
          message: e instanceof Error ? e.message : "Ошибка строки",
        });
      }
    });
    const lower = new Map(
      [...invoice.keys()].map((k) => [k.toLowerCase(), k] as const),
    );
    const used = new Set<string>();
    const rows: ReconcileRow[] = [];
    let orderTotal = 0;
    let invoiceTotal = 0;
    for (const l of d.lines) {
      const key = invoice.has(l.sku) ? l.sku : lower.get(l.sku.toLowerCase());
      const entry = key !== undefined ? invoice.get(key) : undefined;
      if (key !== undefined) used.add(key);
      const status: ReconcileStatus[] = [];
      if (!entry) status.push("notInInvoice");
      else {
        if (entry.qty < l.qty) status.push("qtyLess");
        if (entry.qty > l.qty) status.push("qtyMore");
        if (entry.price !== null && entry.price !== l.price)
          status.push("priceDiff");
      }
      orderTotal += l.amount;
      if (entry)
        invoiceTotal += mulDiv(entry.price ?? l.price, entry.qty, 1000);
      rows.push({
        sku: l.sku,
        name: l.name,
        status: status.length ? status : ["ok"],
        ordered: l.qty,
        received: l.received,
        invoiceQty: entry?.qty ?? 0,
        orderPrice: l.price,
        invoicePrice: entry?.price ?? null,
        invoiceRows: entry?.rows ?? [],
      });
    }
    for (const [sku, entry] of invoice) {
      if (used.has(sku)) continue;
      const product = this.db.one<{ name: string }>(
        "SELECT name FROM products WHERE sku=?",
        sku,
      );
      invoiceTotal += mulDiv(entry.price ?? 0, entry.qty, 1000);
      rows.push({
        sku,
        name: product?.name ?? "",
        status: [product ? "notInOrder" : "unknownSku"],
        ordered: 0,
        received: 0,
        invoiceQty: entry.qty,
        orderPrice: 0,
        invoicePrice: entry.price,
        invoiceRows: entry.rows,
      });
    }
    const ok = rows.filter((r) => r.status[0] === "ok").length;
    return {
      order: d.order.number,
      supplierName: d.order.supplierName,
      rows,
      errors,
      summary: {
        orderTotal,
        invoiceTotal,
        difference: invoiceTotal - orderTotal,
        ok,
        problems: rows.length - ok,
      },
    };
  }

  // ---------- сравнение цен ----------
  compare(search: string, limit: number): PriceCompareRow[] {
    const query = foldQuery(search);
    const pattern = likePattern(query);
    type Offer = PriceCompareRow["offers"][number];
    type Product = Pick<PriceCompareRow, "product" | "sku" | "name" | "unit" | "cost">;
    return this.db.readSnapshot(() => {
      // Для ранжирования достаточно диапазона цен. Полные предложения
      // читаются после ограничения выдачи и в том же снимке SQLite.
      const products = this.db.all<Product & { low: number; high: number }>(
        `SELECT p.id product,p.sku,p.name,p.unit,p.cost,MIN(ps.price) low,MAX(ps.price) high
         FROM products p
         CROSS JOIN product_suppliers ps ON ps.product=p.id
         JOIN suppliers s ON s.id=ps.supplier
         WHERE p.active=1 AND ps.price>0 AND s.active=1
           AND (?='' OR storeflow_fold(p.name) LIKE ? ESCAPE '\\' OR storeflow_fold(p.sku) LIKE ? ESCAPE '\\')
         GROUP BY p.rowid ORDER BY p.rowid`,
        query,
        pattern,
        pattern,
      );
      const ranked = products.map(({ low, high, ...product }) => ({
        ...product,
        bestPrice: low,
        spreadPercent: Math.round(((high - low) / low) * 1000) / 10,
      }));
      ranked.sort((a, b) => b.spreadPercent - a.spreadPercent || a.name.localeCompare(b.name));
      const rows: PriceCompareRow[] = ranked.slice(0, limit).map((product) => ({
        ...product,
        offers: [],
        bestSupplier: null,
      }));
      if (!rows.length) return rows;
      const byId = new Map(rows.map((row) => [row.product, row]));
      const offers = this.db.iterate<Omit<Offer, "primary"> & { product: string; isPrimary: number | null }>(
        `SELECT ps.product,ps.supplier,s.name supplierName,ps.price,ps.code,ps.moq,
                COALESCE(NULLIF(ps.leadDays,0),s.leadDays) leadDays,s.currency,
                p.supplier=ps.supplier isPrimary
         FROM json_each(?) ids
         CROSS JOIN product_suppliers ps ON ps.product=ids.value
         JOIN products p ON p.id=ps.product
         JOIN suppliers s ON s.id=ps.supplier
         WHERE ps.price>0 AND s.active=1
         ORDER BY ids.key,ps.price,ps.rowid`,
        JSON.stringify([...byId.keys()]),
      );
      for (const { product, isPrimary, ...offer } of offers) {
        byId.get(product)!.offers.push({ ...offer, primary: isPrimary === 1 });
      }
      for (const row of rows) row.bestSupplier = row.offers[0].supplier;
      return rows;
    });
  }
}
