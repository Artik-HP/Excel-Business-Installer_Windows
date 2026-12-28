import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { brand } from "../../shared/brand.js";
import {
  tradeDraftSchema,
  type TradeDraft,
  type TradeSessionComparison,
  type TradeTable,
} from "../../shared/trading.js";
import {
  TRADE_LIMITS,
  configureTrade,
  makeTable,
  openTradeFiles,
  type TradeSession,
} from "./workbook.js";
import { replaceFile } from "../atomic-file.js";

export const SESSION_LIMITS = {
  manifest: 1024 * 1024,
  state: 64 * 1024 * 1024,
  file: 160 * 1024 * 1024,
};
const magic = Buffer.from("SFTRADE1");
const checksum = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const invalid = () =>
  new Error("Файл сеанса повреждён или имеет неподдерживаемый формат");
const excessive = () => new Error("Превышен безопасный размер сеанса");
const uuid = z.string().uuid();
const integer = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const sourceSchema = z
  .object({
    name: z
      .string()
      .min(1)
      .max(255)
      .refine(
        (v) =>
          !/[\\/\x00]/.test(v) &&
          [".xlsx", ".xls", ".xlsb", ".csv", ".tsv"].includes(
            path.extname(v).toLowerCase(),
          ),
      ),
    bytes: integer.max(TRADE_LIMITS.bytes),
    hash: digest,
    originalPath: z
      .string()
      .max(4096)
      .refine((v) => !v.includes("\0"))
      .optional(),
    identity: z
      .object({
        dev: z.string().regex(/^\d{1,30}$/),
        ino: z.string().regex(/^\d{1,30}$/),
      })
      .optional(),
  })
  .strict();
const manifestSchema = z
  .object({
    version: z.literal(1),
    creator: z.string().min(1).max(100),
    savedAt: z.string().datetime(),
    revision: integer,
    state: z
      .object({ bytes: integer.min(1).max(SESSION_LIMITS.state), hash: digest })
      .strict(),
    sources: z.array(sourceSchema).min(1).max(TRADE_LIMITS.files),
    tables: z
      .array(
        z
          .object({
            id: uuid,
            source: integer.max(TRADE_LIMITS.files - 1),
            sheet: z.string().min(1).max(300),
            headerRow: z.number().int().min(1).max(100),
            grouped: z.boolean(),
          })
          .strict(),
      )
      .min(1)
      .max(1000),
  })
  .strict();
const dateSchema = z.record(
  z.string().regex(/^[1-9]\d*:\d+$/),
  z
    .object({ text: z.string().max(10000), format: z.string().max(1000) })
    .strict(),
);
const tableSchema = z
  .object({
    id: uuid,
    file: z.string().max(255),
    sheet: z.string().max(300),
    headers: z
      .array(z.string().min(1).max(10000))
      .min(1)
      .max(TRADE_LIMITS.columns),
    rows: z.array(z.unknown()).max(TRADE_LIMITS.rows),
    rowNumbers: z
      .array(z.number().int().min(1).max(TRADE_LIMITS.rows))
      .max(TRADE_LIMITS.rows),
    formulaCells: z.array(z.string().max(40)).max(TRADE_LIMITS.cells),
    warnings: z.array(z.string().max(10000)).max(1000),
    dateCells: dateSchema.optional(),
    excludedRows: integer.max(TRADE_LIMITS.rows).optional(),
  })
  .strict();
const snapshotSchema = z
  .object({
    tables: z.array(tableSchema).min(1).max(1000),
    hidden: z
      .array(
        z.tuple([
          uuid,
          z.array(z.string().max(10000)).max(TRADE_LIMITS.columns),
        ]),
      )
      .max(1000),
  })
  .strict();
const stateSchema = z
  .object({
    draft: tradeDraftSchema,
    current: snapshotSchema,
    undo: z.array(snapshotSchema).max(5),
  })
  .strict();
type Snapshot = { tables: TradeTable[]; hidden: Map<string, Set<string>> };

/** Count encoded JSON before allocating the output string; shared undo rows count each time. */
function boundedJSON(value: unknown, limit: number): Buffer {
  let bytes = 0;
  function visit(v: unknown, depth: number) {
    if (depth > 50) throw excessive();
    if (v === undefined) return;
    if (v === null || typeof v !== "object")
      bytes += Buffer.byteLength(JSON.stringify(v));
    else if (Array.isArray(v)) {
      bytes += 2 + Math.max(0, v.length - 1);
      for (const child of v) {
        visit(child ?? null, depth + 1);
        if (bytes > limit) throw excessive();
      }
    } else {
      const entries = Object.entries(v).filter(
        ([, child]) => child !== undefined,
      );
      bytes += 2 + Math.max(0, entries.length - 1);
      for (const [key, child] of entries) {
        bytes += Buffer.byteLength(JSON.stringify(key)) + 1;
        visit(child, depth + 1);
        if (bytes > limit) throw excessive();
      }
    }
    if (bytes > limit) throw excessive();
  }
  visit(value, 0);
  return Buffer.from(JSON.stringify(value));
}
const snapshot = (s: Snapshot) => ({
  tables: s.tables,
  hidden: [...s.hidden].map(([id, names]) => [id, [...names]]),
});

function validateSnapshot(
  input: z.infer<typeof snapshotSchema>,
  session: TradeSession,
): Snapshot {
  if (input.tables.length !== session.raw.size) throw invalid();
  const seen = new Set<string>();
  let cells = 0;
  const tables = input.tables.map((value): TradeTable => {
    const raw = session.raw.get(value.id);
    if (!raw || seen.has(value.id)) throw invalid();
    seen.add(value.id);
    const initial = makeTable(value.id, raw),
      allowedRows = new Set(initial.rowNumbers);
    const initialRows = new Map(
      initial.rowNumbers.map((row, i) => [row, initial.rows[i]]),
    );
    if (
      value.file !== initial.file ||
      value.sheet !== initial.sheet ||
      new Set(value.headers).size !== value.headers.length ||
      value.rows.length !== value.rowNumbers.length ||
      initial.rows.length - value.rows.length !== (value.excludedRows ?? 0)
    )
      throw invalid();
    cells += value.rows.length * value.headers.length;
    if (cells > TRADE_LIMITS.cells) throw excessive();
    let previous = 0;
    for (const row of value.rowNumbers) {
      if (row <= previous || !allowedRows.has(row)) throw invalid();
      previous = row;
    }
    for (let i = 0; i < value.rows.length; i++) {
      const row = value.rows[i];
      if (!Array.isArray(row) || row.length > value.headers.length)
        throw invalid();
      for (const cell of row) {
        if (
          cell !== null &&
          typeof cell !== "boolean" &&
          !(typeof cell === "string" && cell.length <= 10000) &&
          !(typeof cell === "number" && Number.isFinite(cell))
        )
          throw invalid();
      }
    }
    const kept = new Set(value.rowNumbers);
    const formulas = initial.formulaCells.filter((a) =>
      kept.has(Number(a.split(":")[0])),
    );
    if (JSON.stringify(formulas) !== JSON.stringify(value.formulaCells))
      throw invalid();
    const rowIndex = new Map(value.rowNumbers.map((row, i) => [row, i]));
    for (const address of formulas) {
      const [row, c] = address.split(":").map(Number);
      // Use the source adapter's canonical value (grouped identifiers may be trimmed).
      if (
        c >= value.headers.length ||
        (value.rows[rowIndex.get(row)!] as unknown[])[c] !==
          initialRows.get(row)?.[c]
      )
        throw invalid();
    }
    const allowedDates = new Set(
      Object.entries(raw.dateCells ?? {}).map(([key, v]) =>
        JSON.stringify([Number(key.split(":")[0]), v.text, v.format]),
      ),
    );
    for (const [address, provenance] of Object.entries(value.dateCells ?? {})) {
      const [row, c] = address.split(":").map(Number);
      if (
        c >= value.headers.length ||
        !allowedDates.has(
          JSON.stringify([row, provenance.text, provenance.format]),
        )
      )
        throw invalid();
    }
    const warnings = [...initial.warnings];
    if (value.excludedRows)
      warnings.push(
        `Исключённые строки: ${value.file} / ${value.sheet}: ${value.excludedRows}. Расчёты относятся только к оставшимся строкам; полный исходный баланс не восстанавливается автоматически.`,
      );
    return { ...value, rows: value.rows as TradeTable["rows"], warnings };
  });
  const hidden = new Map<string, Set<string>>();
  for (const [id, names] of input.hidden) {
    const table = tables.find((t) => t.id === id);
    if (
      !table ||
      hidden.has(id) ||
      names.some((n) => !table.headers.includes(n)) ||
      new Set(names).size !== names.length
    )
      throw invalid();
    hidden.set(id, new Set(names));
  }
  return { tables, hidden };
}

function validateDraft(draft: TradeDraft, s: TradeSession) {
  if (
    !s.raw.has(draft.table) ||
    new Set(draft.selected).size !== draft.selected.length ||
    draft.selected.some((id) => !s.raw.has(id))
  )
    throw invalid();
}

export function prepareTradeSession(
  s: TradeSession,
  draft: TradeDraft,
) {
  const prepared = tradeDraftSchema.parse(draft);
  validateDraft(prepared, s);
  const payload = {
    draft: prepared,
    current: snapshot(s),
    undo: s.undo.map(snapshot),
  };
  const state = boundedJSON(payload, SESSION_LIMITS.state);
  // Never report success for a snapshot the reader would reject. Validate before touching disk.
  const checked = stateSchema.safeParse(payload);
  if (!checked.success) throw invalid();
  validateSnapshot(checked.data.current, s);
  for (const undo of checked.data.undo) validateSnapshot(undo, s);
  const sources = [...new Set([...s.raw.values()].map((raw) => raw.source))];
  const savedAt = new Date().toISOString();
  const metadata = manifestSchema.parse({
    version: 1,
    creator: brand.version,
    savedAt,
    revision: s.revision,
    state: { bytes: state.length, hash: checksum(state) },
    sources: sources.map((source) => ({
      name: source.name ?? path.basename(source.path),
      bytes: source.buffer.length,
      hash: checksum(source.buffer),
      originalPath: source.originalPath ?? source.path,
      identity: source.identity,
    })),
    tables: [...s.raw].map(([id, raw]) => ({
      id,
      source: sources.indexOf(raw.source),
      sheet: raw.sheet,
      headerRow: raw.headerRow,
      grouped: raw.grouped,
    })),
  });
  if (sources.reduce((n, v) => n + v.buffer.length, 0) > TRADE_LIMITS.bytes * 3)
    throw excessive();
  const manifest = boundedJSON(metadata, SESSION_LIMITS.manifest);
  if (
    12 +
      manifest.length +
      state.length +
      sources.reduce((n, v) => n + v.buffer.length, 0) >
    SESSION_LIMITS.file
  )
    throw excessive();
  const header = Buffer.alloc(12);
  magic.copy(header);
  header.writeUInt32LE(manifest.length, 8);
  const parts = [header, manifest, state, ...sources.map((v) => v.buffer)];
  return { parts, bytes: parts.reduce((n, b) => n + b.length, 0), savedAt };
}

export async function writePreparedTradeSession(
  prepared: ReturnType<typeof prepareTradeSession>,
  output: string,
) {
  if (path.extname(output).toLowerCase() !== ".sftsession")
    throw new Error("Для сеанса выберите SFTSESSION");
  const temporary = `${output}.${randomUUID()}.tmp`;
  let created = false;
  try {
    const file = await fs.open(temporary, "wx", 0o600);
    created = true;
    try {
      for (const part of prepared.parts)
        await file.writeFile(part);
      await file.sync();
    } finally {
      await file.close();
    }
    await replaceFile(temporary, output);
  } finally {
    if (created) await fs.rm(temporary, { force: true });
  }
  return { name: path.basename(output), savedAt: prepared.savedAt };
}

export async function writeTradeSession(s: TradeSession, draft: TradeDraft, output: string) {
  if (path.extname(output).toLowerCase() !== ".sftsession")
    throw new Error("Для сеанса выберите SFTSESSION");
  return writePreparedTradeSession(prepareTradeSession(s, draft), output);
}

/** Read only the selected container; untrusted source paths never reach filesystem APIs. */
export async function readTradeSession(
  input: string,
): Promise<{ session: TradeSession; draft: TradeDraft }> {
  const file = await fs.open(input, "r");
  let temporary: string | undefined;
  let position = 0;
  async function readPart(size: number) {
    const buffer = Buffer.alloc(size);
    let read = 0;
    while (read < size) {
      const result = await file.read(
        buffer,
        read,
        size - read,
        position + read,
      );
      if (!result.bytesRead) throw invalid();
      read += result.bytesRead;
    }
    position += size;
    return buffer;
  }
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size < 13) throw invalid();
    if (stat.size > SESSION_LIMITS.file) throw excessive();
    const header = await readPart(12);
    if (!header.subarray(0, 8).equals(magic)) throw invalid();
    const length = header.readUInt32LE(8);
    if (!length || length > SESSION_LIMITS.manifest || length + 12 > stat.size)
      throw invalid();
    const manifest = manifestSchema.parse(
      JSON.parse((await readPart(length)).toString("utf8")),
    );
    const total = manifest.sources.reduce((n, v) => n + v.bytes, 0);
    if (
      total > TRADE_LIMITS.bytes * 3 ||
      12 + length + manifest.state.bytes + total !== stat.size
    )
      throw invalid();
    const stateBytes = await readPart(manifest.state.bytes);
    if (checksum(stateBytes) !== manifest.state.hash) throw invalid();
    const state = stateSchema.parse(JSON.parse(stateBytes.toString("utf8")));
    temporary = await fs.mkdtemp(path.join(os.tmpdir(), "storeflow-session-"));
    const files: string[] = [];
    for (let i = 0; i < manifest.sources.length; i++) {
      const source = manifest.sources[i],
        bytes = await readPart(source.bytes);
      if (checksum(bytes) !== source.hash) throw invalid();
      // Metadata names never become filesystem targets, including Windows device names.
      const target = path.join(
        temporary,
        `${i}${path.extname(source.name).toLowerCase()}`,
      );
      await fs.writeFile(target, bytes, { flag: "wx", mode: 0o600 });
      // openTradeFiles also resolves realpath. Keep provenance comparisons in the
      // same namespace when TEMP uses an 8.3 name or a Windows junction.
      files.push(await fs.realpath(target));
    }
    if ((await file.stat()).size !== stat.size) throw invalid();
    const session = await openTradeFiles(files);
    if (session.tables.length !== manifest.tables.length) throw invalid();
    for (const raw of session.raw.values()) {
      const index = files.indexOf(raw.source.path),
        source = manifest.sources[index];
      if (!source) throw invalid();
      if ([".csv", ".tsv"].includes(path.extname(source.name).toLowerCase())) {
        if (
          raw.sheet !== path.basename(files[index], path.extname(files[index]))
        )
          throw invalid();
        raw.sheet = path.basename(source.name, path.extname(source.name));
      }
    }
    const ids = new Set<string>(),
      references = new Set<string>();
    const rawById: TradeSession["raw"] = new Map();
    for (const descriptor of manifest.tables) {
      const source = manifest.sources[descriptor.source];
      const ref = `${descriptor.source}:${descriptor.sheet}`;
      if (!source || ids.has(descriptor.id) || references.has(ref))
        throw invalid();
      ids.add(descriptor.id);
      references.add(ref);
      const entry = [...session.raw].find(
        ([, raw]) =>
          raw.source.path === files[descriptor.source] &&
          raw.sheet === descriptor.sheet,
      );
      if (!entry) throw invalid();
      configureTrade(
        session,
        entry[0],
        descriptor.headerRow,
        descriptor.grouped,
      );
      const raw = session.raw.get(entry[0])!;
      rawById.set(descriptor.id, raw);
    }
    session.raw = rawById;
    for (const raw of session.raw.values()) {
      if (raw.source.detached) continue; // Multiple sheets share one Source object.
      const source = manifest.sources[files.indexOf(raw.source.path)];
      if (!source) throw invalid();
      raw.source.path = source.name;
      raw.source.name = source.name;
      raw.source.detached = true;
      raw.source.originalPath = source.originalPath;
      raw.source.identity = source.identity;
    }
    const current = validateSnapshot(state.current, session);
    session.tables = current.tables;
    session.hidden = current.hidden;
    session.undo = state.undo.map((v) => validateSnapshot(v, session));
    session.revision = manifest.revision;
    session.document = { path: input, savedAt: manifest.savedAt };
    validateDraft(state.draft, session);
    return { session, draft: state.draft };
  } catch (error) {
    if (error instanceof z.ZodError || error instanceof SyntaxError)
      throw invalid();
    throw error;
  } finally {
    await file.close();
    if (temporary) await fs.rm(temporary, { recursive: true, force: true });
  }
}

export async function compareTradeSession(
  current: TradeSession, draft: TradeDraft, file: string,
): Promise<TradeSessionComparison> {
  validateDraft(draft, current);
  const saved = await readTradeSession(file);
  const keyOf = (table: TradeTable) => JSON.stringify([table.file, table.sheet]);
  const group = (tables: TradeTable[]) => {
    const groups = new Map<string, TradeTable[]>();
    for (const table of tables) {
      const key = keyOf(table);
      const list = groups.get(key);
      if (list) list.push(table);
      else groups.set(key, [table]);
    }
    return groups;
  };
  const before = group(saved.session.tables);
  const after = group(current.tables);
  const tables: TradeSessionComparison["tables"] = [];
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const previous = before.get(key) ?? [];
    const next = after.get(key) ?? [];
    const { file, sheet } = (next[0] ?? previous[0]);
    if (previous.length > 1 || next.length > 1) {
      tables.push({ file, sheet, status: "ambiguous" });
      continue;
    }
    const left = previous[0], right = next[0];
    if (!left || !right) {
      tables.push({ file, sheet, status: left ? "removed" : "added", savedRows: left?.rows.length, currentRows: right?.rows.length });
      continue;
    }
    const oldRaw = saved.session.raw.get(left.id)!, newRaw = current.raw.get(right.id)!;
    const headersChanged = !isDeepStrictEqual(left.headers, right.headers);
    const sourceChanged = oldRaw.source.hash !== newRaw.source.hash;
    let changedRows = Math.abs(left.rows.length - right.rows.length);
    for (let row = 0; row < Math.min(left.rows.length, right.rows.length); row++) {
      if (!isDeepStrictEqual(left.rows[row], right.rows[row])) changedRows++;
    }
    const changed = headersChanged || sourceChanged || changedRows > 0 ||
      oldRaw.headerRow !== newRaw.headerRow || oldRaw.grouped !== newRaw.grouped ||
      !isDeepStrictEqual(saved.session.hidden.get(left.id) ?? new Set(), current.hidden.get(right.id) ?? new Set()) ||
      !isDeepStrictEqual(left.dateCells, right.dateCells) || !isDeepStrictEqual(left.formulaCells, right.formulaCells) ||
      !isDeepStrictEqual(left.rowNumbers, right.rowNumbers) || (left.excludedRows ?? 0) !== (right.excludedRows ?? 0);
    tables.push({
      file, sheet, status: changed ? "changed" : "same",
      savedRows: left.rows.length, currentRows: right.rows.length, changedRows, headersChanged, sourceChanged,
    });
  }
  const settings = (value: TradeDraft, session: TradeSession) => {
    const keys = new Map(session.tables.map((table) => [table.id, keyOf(table)]));
    return { ...value, table: keys.get(value.table), selected: value.selected.map((id) => keys.get(id)) };
  };
  return {
    document: { name: path.basename(file), savedAt: saved.session.document!.savedAt },
    settingsChanged: !isDeepStrictEqual(settings(saved.draft, saved.session), settings(draft, current)),
    tables,
  };
}
