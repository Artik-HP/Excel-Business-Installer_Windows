import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { actions } from "../../shared/contracts.js";
import {
  SMART_MOVE_MAX_DOCUMENTS,
  smartMoveSpecSchema,
  type SmartMovePlan,
  type SmartMoveRevertPreview,
  type SmartMoveRun,
  type SmartMoveSpec,
  type SmartMoveTemplate,
} from "../../shared/smart-move.js";
import type { Service } from "../service.js";
import { buildLedgerDataset, ledgerCatalog } from "./ledger-source.js";
import { planSmartMove } from "./engine.js";
import { t, type Lang } from "./strings.js";

/** Язык интерфейса, выбранный в настройках: на нём формулируются тексты плана. */
export function languageOf(svc: Service): Lang {
  const v = svc.db.one<{ value: string }>("SELECT value FROM settings WHERE key='language'")?.value;
  return v === "uk" || v === "en" ? v : "ru";
}

export { ledgerCatalog as smartMoveCatalog };

/** Детерминированный UUID: повтор того же запуска попадает в те же документы, а не создаёт новые. */
export function deriveId(base: string, key: string): string {
  const h = createHash("sha256").update(`${base}:${key}`).digest();
  h[6] = (h[6] & 0x0f) | 0x40;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

/** С такого числа маршрутов перед проведением делается проверяемая копия базы. */
export const SMART_MOVE_BACKUP_FROM = 50;
const SMART_MOVE_BACKUPS_KEPT = 10;

/** Копия перед крупным запуском; повторный запуск того же номера копию не создаёт. Возвращает путь или null. */
export async function backupBeforeRun(
  svc: Service,
  runId: string,
  spec: SmartMoveSpec,
): Promise<string | null> {
  if (svc.db.one("SELECT 1 FROM smart_move_runs WHERE id=?", runId)) return null;
  if (previewSmartMove(svc, spec).lines.length < SMART_MOVE_BACKUP_FROM) return null;
  const dir = path.join(svc.directory, "backups");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `before-smart-move-${Date.now()}-${runId.slice(0, 8)}.sqlite`);
  await svc.db.backupTo(file);
  // старые копии этого вида не копятся: остаются последние несколько
  const old = fs
    .readdirSync(dir)
    .filter((f) => /^before-smart-move-\d+-[0-9a-f]{8}\.sqlite$/.test(f))
    .sort()
    .slice(0, -SMART_MOVE_BACKUPS_KEPT);
  for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
  return file;
}

/** Только чтение: ни документов, ни движений, ни журнала. */
export function previewSmartMove(
  svc: Service,
  spec: SmartMoveSpec,
  now = new Date(),
): SmartMovePlan {
  return planSmartMove(buildLedgerDataset(svc, spec, now), spec, { lang: languageOf(svc) });
}

type RunRow = {
  id: string;
  created: string;
  origin: SmartMoveRun["origin"];
  name: string;
  hash: string;
  spec: string;
  summary: string;
  documents: string;
  receive: number;
  status: SmartMoveRun["status"];
  reverted: string | null;
  revert_documents: string;
};
const toRun = (r: RunRow): SmartMoveRun => ({
  id: r.id,
  created: r.created,
  origin: r.origin,
  name: r.name,
  status: r.status,
  reverted: r.reverted,
  summary: JSON.parse(r.summary),
  documents: JSON.parse(r.documents),
  revertDocuments: JSON.parse(r.revert_documents),
  receive: Boolean(r.receive),
  spec: JSON.parse(r.spec),
});
const loadRun = (svc: Service, id: string) => {
  const row = svc.db.one<RunRow>("SELECT * FROM smart_move_runs WHERE id=?", id);
  if (!row) throw new Error("Запуск не найден");
  return row;
};

export function postSmartMove(
  svc: Service,
  input: {
    id: string;
    spec: SmartMoveSpec;
    hash: string;
    origin: SmartMoveRun["origin"];
  },
  now = new Date(),
): SmartMoveRun {
  const spec = smartMoveSpecSchema.parse(input.spec);
  return svc.db.transaction(() => {
    const old = svc.db.one<RunRow>("SELECT * FROM smart_move_runs WHERE id=?", input.id);
    if (old) {
      // Повтор той же операции возвращает прежний результат; другие данные под тем же номером — отказ.
      if (old.hash !== input.hash || old.spec !== JSON.stringify(spec))
        throw new Error("Идентификатор операции уже использован с другими данными");
      return toRun(old);
    }
    const plan = planSmartMove(buildLedgerDataset(svc, spec, now), spec);
    if (!plan.ok) throw new Error(plan.problems.join("; "));
    if (!plan.lines.length)
      throw new Error("Нет перемещений по выбранным условиям: проверьте предпросмотр");
    if (plan.hash !== input.hash)
      throw new Error("Остатки или условия изменились: обновите предпросмотр перемещения");

    const groups = new Map<string, typeof plan.lines>();
    for (const line of plan.lines) {
      if (!line.product) throw new Error(`Товар «${line.sku}» не найден в учёте`);
      const key = JSON.stringify([line.from, line.to]);
      const list = groups.get(key) ?? [];
      list.push(line);
      groups.set(key, list);
    }
    const docs: { id: string; from: string; to: string; lines: typeof plan.lines }[] = [];
    for (const [key, lines] of [...groups].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      const [from, to] = JSON.parse(key) as [string, string];
      for (let i = 0; i < lines.length; i += 500)
        docs.push({ id: deriveId(input.id, `${key}:${i / 500}`), from, to, lines: lines.slice(i, i + 500) });
    }
    if (docs.length > SMART_MOVE_MAX_DOCUMENTS)
      throw new Error(`Нужно создать ${docs.length} документов, предел ${SMART_MOVE_MAX_DOCUMENTS}: сузьте условия`);

    const label = spec.name || "Умное перемещение";
    for (const d of docs) {
      const note = [label, spec.execution.note, `запуск ${input.id}`].filter(Boolean).join(" · ").slice(0, 2000);
      svc.ledger.postInside(
        actions.post.parse({
          id: d.id,
          kind: "transfer",
          store: d.from,
          target: d.to,
          note,
          lotPolicy: spec.execution.lotPolicy,
          lines: d.lines.map((l) => ({ product: l.product, qty: l.qty })),
        }),
      );
      if (spec.execution.receive) svc.ledger.receiveTransferInside(d.id);
    }
    const summary = {
      lines: plan.lines.length,
      quantity: plan.summary.quantity,
      products: plan.summary.movedProducts,
      documents: docs.length,
    };
    svc.db.run(
      "INSERT INTO smart_move_runs(id,created,origin,name,hash,spec,summary,documents,receive,status,reverted,revert_documents) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
      input.id,
      now.toISOString(),
      input.origin,
      spec.name,
      plan.hash,
      JSON.stringify(spec),
      JSON.stringify(summary),
      JSON.stringify(docs.map((d) => d.id)),
      spec.execution.receive ? 1 : 0,
      "posted",
      null,
      "[]",
    );
    svc.ledger.audit("smartmove.post", input.id, {
      hash: plan.hash,
      origin: input.origin,
      ...summary,
    });
    return toRun(loadRun(svc, input.id));
  });
}

export function listSmartMoveRuns(svc: Service, limit: number): SmartMoveRun[] {
  return svc.db
    .all<RunRow>(
      "SELECT * FROM smart_move_runs ORDER BY created DESC,rowid DESC LIMIT ?",
      limit,
    )
    .map(toRun);
}

/** Что произойдёт при отмене: проверка без записи. */
export function previewRevert(svc: Service, runId: string): SmartMoveRevertPreview {
  const run = toRun(loadRun(svc, runId));
  const lang = languageOf(svc);
  const problems: string[] = [];
  const warnings: string[] = [];
  if (run.status === "reverted") problems.push(t(lang, "v_already"));
  const storeName = (id: string) =>
    svc.db.one<{ name: string }>("SELECT name FROM stores WHERE id=?", id)?.name ?? id;
  const documents = run.documents.map((id) => {
    const d = svc.ledger.document(id);
    return { id, status: d.status, from: storeName(d.store), to: storeName(d.target!), doc: d };
  });
  const need = new Map<string, number>();
  const transit = new Map<string, number>();
  const rows: { key: string; sku: string; name: string; from: string; to: string; qty: number; target: string; product: string }[] = [];
  for (const d of documents)
    for (const l of svc.ledger.lines(d.id)) {
      const key = JSON.stringify([d.doc.target, l.product]);
      need.set(key, (need.get(key) ?? 0) + l.qty);
      if (d.status === "transit") transit.set(key, (transit.get(key) ?? 0) + l.qty);
      rows.push({ key, sku: l.sku, name: l.name, from: d.to, to: d.from, qty: l.qty, target: d.doc.target!, product: l.product });
    }
  const items = rows.map((r) => {
    const free =
      svc.ledger.available(r.target, r.product) + (transit.get(r.key) ?? 0);
    const held = svc.ledger.balance(r.target, r.product).qty + (transit.get(r.key) ?? 0);
    const ok = free >= (need.get(r.key) ?? 0);
    return {
      sku: r.sku,
      name: r.name,
      from: r.from,
      to: r.to,
      qty: r.qty,
      available: free,
      ok,
      // У получателя есть и другой товар: себестоимость и партии вернутся по его средним значениям.
      mixed: held > (need.get(r.key) ?? 0),
    };
  });
  for (const i of items)
    if (!i.ok)
      problems.push(
        t(lang, "v_short", { sku: i.sku, store: i.from, have: i.available / 1000, need: i.qty / 1000 }),
      );
  if (items.some((i) => i.mixed))
    warnings.push(t(lang, "v_mixed"));
  if (documents.some((d) => d.status === "transit"))
    warnings.push(t(lang, "v_transit"));
  return {
    run: runId,
    feasible: problems.length === 0,
    problems,
    warnings,
    documents: documents.map(({ id, status, from, to }) => ({ id, status, from, to })),
    items,
  };
}

/** Отмена — компенсирующие перемещения «получатель → отправитель», всё или ничего. */
export function revertSmartMove(svc: Service, runId: string, now = new Date()): SmartMoveRun {
  return svc.db.transaction(() => {
    const row = loadRun(svc, runId);
    if (row.status === "reverted") throw new Error("Эта операция уже отменена");
    const preview = previewRevert(svc, runId);
    if (!preview.feasible) throw new Error(preview.problems.join("; "));
    const run = toRun(row);
    const originals = run.documents.map((id) => svc.ledger.document(id));
    for (const d of originals) if (d.status === "transit") svc.ledger.receiveTransferInside(d.id);
    const reverts: string[] = [];
    for (const d of originals) {
      const id = deriveId(runId, `revert:${d.id}`);
      svc.ledger.postInside(
        actions.post.parse({
          id,
          kind: "transfer",
          store: d.target,
          target: d.store,
          note: `Отмена умного перемещения ${runId}`.slice(0, 2000),
          lotPolicy: run.spec.execution.lotPolicy,
          lines: svc.ledger.lines(d.id).map((l) => ({ product: l.product, qty: l.qty })),
        }),
      );
      svc.ledger.receiveTransferInside(id);
      reverts.push(id);
    }
    svc.db.run(
      "UPDATE smart_move_runs SET status='reverted',reverted=?,revert_documents=? WHERE id=?",
      now.toISOString(),
      JSON.stringify(reverts),
      runId,
    );
    svc.ledger.audit("smartmove.revert", runId, { documents: reverts });
    return toRun(loadRun(svc, runId));
  });
}

// ---------- шаблоны ----------
type TemplateRow = { name: string; spec: string; created: string; updated: string };
const toTemplate = (r: TemplateRow): SmartMoveTemplate => ({
  name: r.name,
  spec: JSON.parse(r.spec),
  created: r.created,
  updated: r.updated,
});
export function listSmartMoveTemplates(svc: Service): SmartMoveTemplate[] {
  return svc.db
    .all<TemplateRow>("SELECT * FROM smart_move_templates ORDER BY name")
    .map(toTemplate);
}
export function saveSmartMoveTemplate(svc: Service, name: string, spec: SmartMoveSpec) {
  const parsed = smartMoveSpecSchema.parse(spec);
  return svc.db.transaction(() => {
    const exists = svc.db.one("SELECT 1 FROM smart_move_templates WHERE name=?", name);
    if (!exists && svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM smart_move_templates")!.n >= 200)
      throw new Error("Достигнут предел 200 сценариев: удалите ненужные");
    const at = new Date().toISOString();
    svc.db.run(
      "INSERT INTO smart_move_templates(name,spec,created,updated) VALUES(?,?,?,?) ON CONFLICT(name) DO UPDATE SET spec=excluded.spec,updated=excluded.updated",
      name,
      JSON.stringify({ ...parsed, name: parsed.name || name }),
      at,
      at,
    );
    svc.ledger.audit("smartmove.template.save", name, {});
    return listSmartMoveTemplates(svc);
  });
}
export function deleteSmartMoveTemplate(svc: Service, name: string) {
  return svc.db.transaction(() => {
    svc.db.run("DELETE FROM smart_move_templates WHERE name=?", name);
    svc.ledger.audit("smartmove.template.delete", name, {});
    return listSmartMoveTemplates(svc);
  });
}
