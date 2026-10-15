// Аудит: каждое IPC-действие получает случайные, но допустимые по схеме значения (граничные числа, длинные и
// юникодные строки, пустые и вложенные массивы, существующие и несуществующие идентификаторы).
// Ожидается успех или понятная ошибка; внутренние ошибки (TypeError, SQLite, «Cannot read…») — дефекты.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
const root = "file:///D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/src/";
const { Service } = await import(root + "core/service.ts");
const { actions } = await import(root + "shared/contracts.ts");
// Тот же перевод ошибок SQLite, что делает главный процесс перед ответом интерфейсу: фаззер проверяет текст,
// который увидит пользователь, а не сырое сообщение слоя ниже.
const { humanizeDbError } = await import(root + "core/errors.ts");

/** Нужное этому скрипту подмножество JSON Schema. */
interface Schema {
  $ref?: string;
  const?: unknown;
  enum?: unknown[];
  anyOf?: Schema[];
  oneOf?: Schema[];
  allOf?: Schema[];
  type?: string | string[];
  format?: string;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  items?: Schema;
  required?: string[];
  properties?: Record<string, Schema>;
  additionalProperties?: Schema | boolean;
  $defs?: Record<string, Schema>;
  definitions?: Record<string, Schema>;
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-fuzz-actions-"));
const svc = new Service(dir);
const store = svc.ledger.saveStore({ name: "Точка", address: "", contact: "", active: true });
const store2 = svc.ledger.saveStore({ name: "Склад", address: "", contact: "", active: true });
const supplier = svc.ledger.saveSupplier?.({ name: "Поставщик", contact: "" }) ?? null;
const product = svc.ledger.saveProduct({ sku: "FZ-1", name: "Товар", price: 1000, cost: 500 });
svc.ledger.post({ id: randomUUID(), kind: "receipt", store: store.id, lines: [{ product: product.id, qty: 5000, price: 500 }] });
const known: Record<string, string | undefined> = {
  store: store.id, target: store2.id, product: product.id, supplier: (supplier as { id?: string } | null)?.id,
};

const strings = ["", " ", "a", "Тест", "x".repeat(300), "💥🙂", "'; DROP TABLE products;--", "<script>1</script>", "0", "-1", "null", "../../x"];
function gen(schema: Schema, r: () => number, key = "", defs: Record<string, Schema> = {}): unknown {
  if (schema.$ref) return gen(defs[schema.$ref.split("/").pop()!] ?? {}, r, key, defs);
  if (schema.const !== undefined) return schema.const;
  if (schema.enum) return schema.enum[Math.floor(r() * schema.enum.length)];
  if (schema.anyOf || schema.oneOf) {
    const list = (schema.anyOf ?? schema.oneOf)!;
    return gen(list[Math.floor(r() * list.length)], r, key, defs);
  }
  if (schema.allOf) return Object.assign({}, ...schema.allOf.map((s) => gen(s, r, key, defs)));
  const type = Array.isArray(schema.type) ? schema.type[Math.floor(r() * schema.type.length)] : schema.type;
  switch (type) {
    case "null": return null;
    case "boolean": return r() < 0.5;
    case "integer":
    case "number": {
      const lo = schema.minimum ?? schema.exclusiveMinimum ?? -1000;
      const hi = schema.maximum ?? schema.exclusiveMaximum ?? 1_000_000_000;
      const picks = [lo, hi, 0, 1, 1000, Math.floor(lo + r() * (hi - lo))].filter((v) => v >= lo && v <= hi);
      const v = picks[Math.floor(r() * picks.length)] ?? lo;
      return type === "integer" ? Math.trunc(v) : v;
    }
    case "string": {
      if (known[key] && r() < 0.8) return known[key];
      if (schema.format === "uuid") return randomUUID();
      if (schema.format === "date-time") return r() < 0.5 ? new Date().toISOString() : "2026-01-01T00:00:00.000Z";
      let s = strings[Math.floor(r() * strings.length)];
      const min = schema.minLength ?? 0, max = schema.maxLength ?? 400;
      while (s.length < min) s += "a";
      return s.slice(0, max);
    }
    case "array": {
      const n = Math.min(schema.maxItems ?? 3, Math.max(schema.minItems ?? 0, Math.floor(r() * 3)));
      return Array.from({ length: n }, () => gen(schema.items ?? {}, r, key, defs));
    }
    case "object": {
      const out: Record<string, unknown> = {};
      const required: string[] = schema.required ?? [];
      for (const [k, v] of Object.entries(schema.properties ?? {}))
        if (required.includes(k) || r() < 0.6) out[k] = gen(v, r, k, defs);
      if (schema.additionalProperties && typeof schema.additionalProperties === "object" && r() < 0.5)
        out.extra = gen(schema.additionalProperties, r, "extra", defs);
      return out;
    }
    default: return {};
  }
}
const internal = /SQLITE|constraint failed|Cannot read|is not a function|is not defined|undefined|\[object|NaN|Invalid time|RangeError|Maximum call/i;
const results = { total: 0, ok: 0, controlled: 0, schemaMiss: 0, skipped: [] as string[], suspicious: [] as { action: string; input: string; error: string; type: string }[] };
const skip = new Set(["restore", "demo", "demoReset", "cancel"]);
const started = Date.now();
for (const action of Object.keys(actions)) {
  if (skip.has(action)) continue;
  let schema: Schema;
  try {
    schema = z.toJSONSchema(actions[action], { unrepresentable: "any", io: "input" }) as Schema;
  } catch {
    results.skipped.push(action);
    continue;
  }
  const defs = schema.$defs ?? schema.definitions ?? {};
  const r = rng([...action].reduce((a, c) => a * 31 + c.charCodeAt(0), 7));
  for (let i = 0; i < 120; i++) {
    const input = gen(schema, r, "", defs);
    results.total++;
    try {
      await svc.execute(action, input);
      results.ok++;
    } catch (e) {
      const err = e as Error;
      const raw = String(err?.message ?? err);
      const message: string = humanizeDbError(raw) ?? raw;
      const isZod = err?.name === "ZodError" || /\[\s*\{/.test(message.slice(0, 3));
      if (isZod) { results.schemaMiss++; continue; }
      if (/^(TypeError|RangeError|ReferenceError|SyntaxError)$/.test(err?.name) || internal.test(message)) {
        if (results.suspicious.length < 60)
          results.suspicious.push({ action, input: JSON.stringify(input).slice(0, 220), error: message.slice(0, 200), type: err?.name });
      } else results.controlled++;
    }
  }
}
svc.db.close();
fs.rmSync(dir, { recursive: true, force: true });
const grouped = new Map<string, { n: number; sample: (typeof results.suspicious)[number] }>();
for (const s of results.suspicious) {
  const k = s.action + " | " + s.error.slice(0, 80);
  const g = grouped.get(k) ?? { n: 0, sample: s };
  g.n++;
  grouped.set(k, g);
}
console.log(JSON.stringify({ seconds: Math.round((Date.now() - started) / 1000), ...results, suspicious: undefined, suspiciousGroups: [...grouped.entries()].map(([k, v]) => ({ k, n: v.n, input: v.sample.input, type: v.sample.type })) }, null, 1));
