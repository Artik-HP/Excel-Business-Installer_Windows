import type { z } from "zod";
import { insightsActions, type AttentionItem, type AttentionResult, type ProductStory, type QualityResult, type QualityRule } from "../shared/insights.js";
import type { Database } from "./database.js";
import type { Capability } from "../shared/permissions.js";
import { EXPECTED_SQL, INCOMING_SQL, RESERVED_SQL } from "./availability.js";
import { MOVEMENT_TIME,RECEIPT_TIME_JOIN } from "./movement-time.js";

const allowed = (caps: readonly Capability[] | undefined, cap: Capability) => !caps || caps.includes(cap);
export function requireInsight(caps: readonly Capability[] | undefined, cap: Capability) {
  if (!allowed(caps, cap)) throw new Error("Недостаточно прав для этого действия");
}
const dayOf = (date: Date) => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;

/** One read transaction, one clock, and server-side union/count/limit. No inventory writes. */
export function attention(db: Database, f: z.output<typeof insightsActions.attention>, caps?: readonly Capability[], now = new Date()): AttentionResult {
  requireInsight(caps,"read");
  return db.readSnapshot(() => {
    if (f.store && !db.one("SELECT id FROM stores WHERE id=?",f.store)) throw new Error("Точка не найдена");
    const end = new Date(now); end.setDate(end.getDate()+f.soonDays);
    const day = dayOf(now), soon = dayOf(end), store = f.store ?? null;
    const parts = [
      `SELECT 'low:'||s.id||':'||p.id id,'low' kind,CASE WHEN COALESCE(b.qty,0)-COALESCE(r.qty,0)<=0 THEN 'critical' ELSE 'warning' END severity,p.id entity,p.name,s.id store,s.name storeName,p.id product,p.sku,COALESCE(b.qty,0)-COALESCE(r.qty,0) qty,p.minimum threshold,p.unit,NULL date
       FROM stores s CROSS JOIN products p LEFT JOIN balances b ON b.store=s.id AND b.product=p.id LEFT JOIN ${RESERVED_SQL} r ON r.store=s.id AND r.product=p.id
       WHERE s.active=1 AND p.active=1 AND p.minimum>0 AND (?1 IS NULL OR s.id=?1) AND COALESCE(b.qty,0)-COALESCE(r.qty,0)<=p.minimum`,
      `SELECT 'reservation:'||r.id,'reservation','warning',r.id,p.name,r.store,s.name,r.product,p.sku,r.qty,NULL,p.unit,r.until FROM reservations r JOIN products p ON p.id=r.product JOIN stores s ON s.id=r.store WHERE r.status='active' AND r.until<?2 AND (?1 IS NULL OR r.store=?1)`,
      `SELECT 'lot:'||b.store||':'||l.id,CASE WHEN l.expiry<?2 THEN 'expired' ELSE 'soon' END,CASE WHEN l.expiry<?2 THEN 'critical' ELSE 'warning' END,l.id,p.name,b.store,s.name,l.product,p.sku,b.qty,NULL,p.unit,l.expiry FROM lots l JOIN lot_balances b ON b.lot=l.id JOIN products p ON p.id=l.product JOIN stores s ON s.id=b.store WHERE b.qty>0 AND l.expiry<=?3 AND (?1 IS NULL OR b.store=?1)`,
    ];
    const sources = ["stock","reservations","lots"];
    // Global workflow events have no trustworthy store association. Keep them global.
    if (!store && allowed(caps,"automation")) {
      parts.push(`SELECT 'automation:'||id,'automation','critical',id,name,NULL,'',NULL,'',NULL,NULL,'',created
        FROM (SELECT id,name,created,status,ROW_NUMBER() OVER(PARTITION BY workflow,COALESCE(json_extract(CASE WHEN json_valid(context) THEN context ELSE '{}' END,'$.file'),'') ORDER BY created DESC,rowid DESC) stateRank FROM workflow_runs WHERE status IN ('failed','done'))
        WHERE status='failed' AND stateRank=1
        UNION ALL SELECT 'automation:'||id,'automation','warning',id,name,NULL,'',NULL,'',NULL,NULL,'',created FROM workflow_runs WHERE status='awaiting'`);
      sources.push("automation");
    }
    if (allowed(caps,"purchasing")) {
      parts.push(`SELECT 'purchase:'||po.id,'purchase','warning',po.id,po.number,po.store,s.name,NULL,'',NULL,NULL,'',po.expected FROM purchase_orders po JOIN stores s ON s.id=po.store WHERE po.status IN ('sent','partial') AND po.expected<?2 AND (?1 IS NULL OR po.store=?1) AND EXISTS(SELECT 1 FROM purchase_lines pl WHERE pl.purchase=po.id AND pl.qty>pl.received)`);
      sources.push("purchases");
    }
    const criticalFilter = f.criticalOnly ? " AND severity='critical'" : "";
    const sql = `SELECT * FROM (${parts.join(" UNION ALL ")}) WHERE (?5 IS NULL OR id=?5)${criticalFilter}`;
    // Named parameters allow optional sources without positional binding ambiguity.
    const args = {"?1": store,"?2": day,"?3": soon,"?5": f.issue??null};
    const totals = db.db.prepare(`SELECT COUNT(*) total,COUNT(DISTINCT COALESCE(product,kind||':'||entity)||':'||COALESCE(store,'')) objects FROM (${sql})`).get(args) as {total:number;objects:number};
    const rows = db.db.prepare(`SELECT * FROM (${sql}) ORDER BY CASE severity WHEN 'critical' THEN 0 ELSE 1 END,kind,COALESCE(date,''),id LIMIT ?4`).all({...args,"?4":f.limit}) as AttentionItem[];
    return {checkedAt:now.toISOString(),revision:db.revision,store,soonDays:f.soonDays,...totals,rows,sources};
  });
}

export function productStory(db: Database, f: z.output<typeof insightsActions.productStory>, caps?: readonly Capability[], now = new Date()): ProductStory {
  requireInsight(caps,"read");
  return db.readSnapshot(() => {
    const product = db.one<ProductStory["product"]>("SELECT id,sku,name,unit FROM products WHERE id=?",f.product);
    const store = db.one<ProductStory["store"]>("SELECT id,name FROM stores WHERE id=?",f.store);
    if (!product || !store) throw new Error("Товар или точка не найдены. Обновите список и выберите существующий объект.");
    const from = f.from ?? "0000", to = f.to ?? "9999";
    const summary = db.one<Pick<ProductStory, "opening" | "openingValue" | "change" | "changeValue" | "total" | "unknownTimes">>(`
      WITH history AS (
        SELECT ${MOVEMENT_TIME} AS movedAt, m.qty, m.value,
               d.kind='transfer' AND m.store=d.target AND m.qty>0 AND receipt_time.received IS NULL AS unknownTime
        FROM movements m JOIN documents d ON d.id=m.document ${RECEIPT_TIME_JOIN}
        WHERE m.product=? AND m.store=?
      )
      SELECT COALESCE(SUM(qty) FILTER (WHERE movedAt < ?3),0) opening,
             COALESCE(SUM(value) FILTER (WHERE movedAt < ?3),0) openingValue,
             COALESCE(SUM(qty) FILTER (WHERE movedAt BETWEEN ?3 AND ?4),0) change,
             COALESCE(SUM(value) FILTER (WHERE movedAt BETWEEN ?3 AND ?4),0) changeValue,
             COUNT(*) FILTER (WHERE movedAt BETWEEN ?3 AND ?4) total,
             COUNT(*) FILTER (WHERE unknownTime) unknownTimes
      FROM history`,f.product,f.store,from,to)!;
    const current = db.one<ProductStory["current"]>(`SELECT COALESCE(b.qty,0) physical,COALESCE(b.value,0) value,COALESCE(r.qty,0) reserved,COALESCE(b.qty,0)-COALESCE(r.qty,0) available,COALESCE(i.qty,0) incoming,COALESCE(e.qty,0) expected FROM (SELECT ? product,? store) x LEFT JOIN balances b ON b.product=x.product AND b.store=x.store LEFT JOIN ${RESERVED_SQL} r ON r.product=x.product AND r.store=x.store LEFT JOIN ${INCOMING_SQL} i ON i.product=x.product AND i.store=x.store LEFT JOIN ${EXPECTED_SQL} e ON e.product=x.product AND e.store=x.store`,f.product,f.store)!;
    const movements = db.all<ProductStory["movements"][number]>(`SELECT * FROM (SELECT m.id,m.document,d.kind,d.status,d.reference,${MOVEMENT_TIME} created,m.qty,m.value,SUM(m.qty) OVER (ORDER BY ${MOVEMENT_TIME},m.id) balance FROM movements m JOIN documents d ON d.id=m.document ${RECEIPT_TIME_JOIN} WHERE m.product=? AND m.store=?) WHERE created>=? AND created<=? ORDER BY created DESC,id DESC LIMIT ?`,f.product,f.store,from,to,f.limit);
    const reservations = db.all<ProductStory["reservations"][number]>("SELECT id,qty,until FROM reservations WHERE product=? AND store=? AND status='active' ORDER BY created,id LIMIT 100",f.product,f.store);
    const reservationTotal = db.one<{n:number}>("SELECT COUNT(*) n FROM reservations WHERE product=? AND store=? AND status='active'",f.product,f.store)!.n;
    const lots = db.all<ProductStory["lots"][number]>("SELECT l.id,l.code,l.expiry,b.qty FROM lots l JOIN lot_balances b ON b.lot=l.id WHERE l.product=? AND b.store=? AND b.qty>0 ORDER BY l.expiry,l.id LIMIT 100",f.product,f.store);
    const lotTotal = db.one<{n:number}>("SELECT COUNT(*) n FROM lots l JOIN lot_balances b ON b.lot=l.id WHERE l.product=? AND b.store=? AND b.qty>0",f.product,f.store)!.n;
    const incoming = db.all<ProductStory["incoming"][number]>("SELECT d.id,SUM(l.qty) qty FROM documents d JOIN lines l ON l.document=d.id WHERE l.product=? AND d.target=? AND d.kind='transfer' AND d.status='transit' GROUP BY d.id ORDER BY d.created,d.id LIMIT 100",f.product,f.store);
    const incomingTotal = db.one<{n:number}>("SELECT COUNT(DISTINCT d.id) n FROM documents d JOIN lines l ON l.document=d.id WHERE l.product=? AND d.target=? AND d.kind='transfer' AND d.status='transit'",f.product,f.store)!.n;
    let expected: ProductStory["expected"] = null, expectedTotal:number|null = null;
    if (allowed(caps,"purchasing")) {
      expected = db.all<NonNullable<ProductStory["expected"]>[number]>("SELECT po.id,po.number,po.expected,SUM(pl.qty-pl.received) qty FROM purchase_orders po JOIN purchase_lines pl ON pl.purchase=po.id WHERE pl.product=? AND po.store=? AND po.status IN ('sent','partial') AND pl.qty>pl.received GROUP BY po.id ORDER BY po.created,po.id LIMIT 100",f.product,f.store);
      expectedTotal = db.one<{n:number}>("SELECT COUNT(DISTINCT po.id) n FROM purchase_orders po JOIN purchase_lines pl ON pl.purchase=po.id WHERE pl.product=? AND po.store=? AND po.status IN ('sent','partial') AND pl.qty>pl.received",f.product,f.store)!.n;
    }
    return {checkedAt:now.toISOString(),revision:db.revision,product,store,from:f.from??null,to:f.to??null,...summary,closing:summary.opening+summary.change,closingValue:summary.openingValue+summary.changeValue,current,movements,reservations,reservationTotal,lots,lotTotal,incoming,incomingTotal,expected,expectedTotal};
  });
}

const replenish = "p.active=1 AND (p.minimum>0 OR p.maximum>0 OR p.safety>0)";
const supplier = "EXISTS(SELECT 1 FROM suppliers s WHERE s.id=p.supplier AND s.active=1) OR EXISTS(SELECT 1 FROM product_suppliers ps JOIN suppliers s ON s.id=ps.supplier WHERE ps.product=p.id AND s.active=1)";
export const qualityRules: {id:QualityRule;scope:string;condition:string}[] = [
  {id:"supplier",scope:replenish,condition:`NOT (${supplier})`},
  {id:"offer",scope:`${replenish} AND (${supplier})`,condition:"NOT (p.cost>0 OR EXISTS(SELECT 1 FROM product_suppliers ps JOIN suppliers s ON s.id=ps.supplier WHERE ps.product=p.id AND s.active=1 AND ps.price>0))"},
  {id:"margin",scope:"p.active=1 AND p.price>0 AND COALESCE(b.qty,0)>0",condition:"p.price<1.0*b.value*1000/b.qty"},
  {id:"policy",scope:"p.active=1 AND EXISTS(SELECT 1 FROM lines l JOIN documents d ON d.id=l.document WHERE l.product=p.id AND d.kind='sale')",condition:"p.minimum=0 AND p.maximum=0 AND p.safety=0"},
];
export function catalogQuality(db:Database, limit:number, caps?:readonly Capability[]):Omit<QualityResult,"integrity"> {
  requireInsight(caps,"admin");
  return db.readSnapshot(() => {
    const joins = "FROM products p LEFT JOIN (SELECT product,SUM(qty) qty,SUM(value) value FROM balances GROUP BY product) b ON b.product=p.id";
    const rules = qualityRules.map(rule => {
      const applicable = db.one<{n:number}>(`SELECT COUNT(*) n ${joins} WHERE ${rule.scope}`)!.n;
      const where = `${rule.scope} AND (${rule.condition})`;
      const count = db.one<{n:number}>(`SELECT COUNT(*) n ${joins} WHERE ${where}`)!.n;
      const rows = db.all<QualityResult["rules"][number]["rows"][number]>(`SELECT p.id,p.sku,p.name,p.price,CASE WHEN COALESCE(b.qty,0)>0 THEN 'stock' ELSE 'catalog' END costSource,CASE WHEN COALESCE(b.qty,0)>0 THEN 1.0*b.value*1000/b.qty ELSE p.cost END cost ${joins} WHERE ${where} ORDER BY p.sku,p.id LIMIT ?`,limit);
      return {id:rule.id,count,applicable,status:count ? "warning" as const : applicable ? "clear" as const : "notApplicable" as const,rows};
    });
    return {checkedAt:new Date().toISOString(),revision:db.revision,checked:db.one<{n:number}>("SELECT COUNT(*) n FROM products")!.n,rules};
  });
}
