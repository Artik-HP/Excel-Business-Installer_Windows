import { createHash } from "node:crypto";
import {
  smartTableMappingSchema,
  type SmartMoveSchema,
  type SmartMoveTableSuggestion,
  type SmartTableMapping,
} from "../../shared/smart-move.js";
import { headerSignature, suggestRoles } from "../../shared/smart-synonyms.js";
import type { Service } from "../service.js";

// Сохранённые схемы файлов: сопоставление столбцов запоминается по набору заголовков, поэтому
// такой же файл в следующий раз открывается уже настроенным.

export const signatureOf = (headers: string[]) =>
  createHash("sha256").update(headerSignature(headers)).digest("hex");

type Row = { name: string; signature: string; mapping: string; created: string; updated: string };
const toSchema = (r: Row): SmartMoveSchema => ({
  name: r.name,
  signature: r.signature,
  mapping: JSON.parse(r.mapping),
  created: r.created,
  updated: r.updated,
});

export function listSchemas(svc: Service): SmartMoveSchema[] {
  return svc.db.all<Row>("SELECT * FROM smart_move_schemas ORDER BY name").map(toSchema);
}
export function saveSchema(
  svc: Service,
  name: string,
  headers: string[],
  mapping: SmartTableMapping,
): SmartMoveSchema[] {
  const parsed = smartTableMappingSchema.parse(mapping);
  for (const [role, column] of Object.entries(parsed))
    if (role !== "storeFrom" && typeof column === "string" && !headers.includes(column))
      throw new Error(`В файле нет столбца «${column}»: схему нельзя сохранить`);
  return svc.db.transaction(() => {
    const exists = svc.db.one("SELECT 1 FROM smart_move_schemas WHERE name=?", name);
    if (!exists && svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM smart_move_schemas")!.n >= 200)
      throw new Error("Достигнут предел 200 схем файлов: удалите ненужные");
    const at = new Date().toISOString();
    svc.db.run(
      "INSERT INTO smart_move_schemas(name,signature,mapping,created,updated) VALUES(?,?,?,?,?) ON CONFLICT(name) DO UPDATE SET signature=excluded.signature,mapping=excluded.mapping,updated=excluded.updated",
      name,
      signatureOf(headers),
      JSON.stringify(parsed),
      at,
      at,
    );
    svc.ledger.audit("smartmove.schema.save", name, {});
    return listSchemas(svc);
  });
}
export function deleteSchema(svc: Service, name: string): SmartMoveSchema[] {
  return svc.db.transaction(() => {
    svc.db.run("DELETE FROM smart_move_schemas WHERE name=?", name);
    svc.ledger.audit("smartmove.schema.delete", name, {});
    return listSchemas(svc);
  });
}

/** Подсказка сопоставления: сохранённая схема с той же подписью заголовков, иначе однозначные синонимы. */
export function suggestMapping(svc: Service, headers: string[]): SmartMoveTableSuggestion {
  const saved = svc.db.one<Row>(
    "SELECT * FROM smart_move_schemas WHERE signature=? ORDER BY updated DESC LIMIT 1",
    signatureOf(headers),
  );
  if (saved)
    return { headers, mapping: JSON.parse(saved.mapping), source: "schema", schema: saved.name };
  const roles = suggestRoles(headers);
  const mapping: Partial<SmartTableMapping> = { ...roles, storeFrom: roles.store ? "column" : "sheet" };
  return { headers, mapping, source: "synonyms", schema: null };
}
