import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { sameTransferHeaders } from "../../shared/transfer.js";
import type {
  ColumnMap,
  PlanDiff,
  PlanIssue,
  TransferDef,
  TransferOutput,
  TransferPlan,
  TransferResult,
} from "../../shared/transfer.js";
import type { CleanOp } from "../../shared/clean.js";
import { applyClean, type Table } from "./clean.js";
import { Decimal } from "./decimal.js";
import { formatDate, parseDate } from "./dates.js";
import { compile, ExprError, type Compiled } from "./expr.js";
import {
  createTableWriter,
  openRowStream,
  type ReadOptions,
  type TableWriter,
  type WriteOptions,
} from "./formats.js";
import { compileRule, type RowPredicate } from "./rules.js";
import { normalizeKey, fold } from "./similarity.js";
import { LIMITS } from "./sheet.js";
import { fileHash, saveFileCommit, recoverFileCommit, type FileCommit } from "./file-transaction.js";
import { replaceFile } from "../atomic-file.js";

// Движок переноса. Исходные файлы никогда не изменяются; результат пишется во временный файл и
// атомарно переименовывается. Режимы copy/move/replace работают потоком (любой размер CSV),
// keyed-режимы (merge/update/appendNew) держат целевую таблицу в памяти (до MAX_KEYED_ROWS).
export const MAX_KEYED_ROWS = 500_000;
const CHUNK = 10_000;
const MAX_DIFFS_PER_KIND = 60;
const MAX_ISSUES = 1000;

export type TransferHooks = {
  cancelled: () => boolean;
  progress: (phase: string, done: number, total: number) => void;
};
export type SourceHandle = {
  id: string;
  name: string;
  path: string;
  sheet?: string;
  read?: ReadOptions;
  columns?: ColumnMap[];
};
export type TargetHandle = {
  name: string;
  path: string;
  sheet?: string;
  read?: ReadOptions;
};
export type RunOptions = {
  def: TransferDef;
  sources: SourceHandle[];
  target?: TargetHandle;
  dryRun: boolean;
  /** Обязателен, если dryRun = false. */
  output?: {
    file: string;
    /** Каталог резервных копий перезаписываемых файлов. */
    backupDir: string;
    write?: WriteOptions;
    /** Локальный журнал публикации для восстановления после аварийного закрытия. */
    recoveryFile?: string;
    prepared?: (outputs: TransferOutput[], backup: TransferResult["backup"]) => void;
  };
  hooks: TransferHooks;
};

const STATEFUL_OPS = new Set(["dedupe", "sort", "removeEmptyColumns", "fill"]);
const blank = (s: string | undefined) => !s || !s.trim();

type Getter = (row: string[]) => string;
type CompiledMapping = { targets: string[]; getters: Getter[] };

function compileMapping(
  columns: ColumnMap[],
  headers: string[],
): CompiledMapping {
  const getters: Getter[] = [];
  const missing: string[] = [];
  for (const c of columns) {
    let get: Getter;
    if (c.source !== undefined) {
      let index = headers.indexOf(c.source);
      if (index < 0) {
        const folded = fold(c.source);
        const hits = headers
          .map((h, i) => [h, i] as const)
          .filter(([h]) => fold(h) === folded);
        if (hits.length === 1) index = hits[0][1];
      }
      if (index < 0) {
        missing.push(c.source);
        get = () => "";
      } else {
        const i = index;
        get = (row) => row[i] ?? "";
      }
    } else if (c.expression !== undefined) {
      const compiled: Compiled = compile(c.expression, headers);
      get = (row) => compiled.evaluateText(row);
    } else {
      const constant = c.constant ?? "";
      get = () => constant;
    }
    getters.push(convert(c, get));
  }
  if (missing.length)
    throw new Error(
      `В источнике нет столбцов: ${missing.map((m) => `«${m}»`).join(", ")}`,
    );
  return { targets: columns.map((c) => c.target), getters };
}
/** Преобразование типа значения столбца результата. Ошибка преобразования — ExprError. */
function convert(c: ColumnMap, get: Getter): Getter {
  if (c.type === "number")
    return (row) => {
      const v = get(row);
      if (blank(v)) return "";
      // Символы валюты и единицы отбрасываются, но число должно быть одно: «100-120», «12 шт 45,00» — не число.
      const d = Decimal.parseLoose(v);
      if (!d)
        throw new ExprError(`«${c.target}»: «${v.slice(0, 40)}» — не число`);
      return c.decimals === undefined ? d.toString() : d.toFixed(c.decimals);
    };
  if (c.type === "date")
    return (row) => {
      const v = get(row);
      if (blank(v)) return "";
      const d = parseDate(v);
      if (!d)
        throw new ExprError(`«${c.target}»: «${v.slice(0, 40)}» — не дата`);
      return formatDate(d, c.dateFormat ?? "YYYY-MM-DD");
    };
  return get;
}
const keyOf = (values: string[]) =>
  values.map((v) => normalizeKey(v)).join("\u0001");
const safeName = (value: string) =>
  value
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60) || "пусто";

async function hashFile(file: string) {
  const h = createHash("sha256");
  for await (const chunk of fs.createReadStream(file))
    h.update(chunk as Buffer);
  return h.digest("hex");
}
async function describeOutput(
  role: TransferOutput["role"],
  file: string,
  rows: number,
): Promise<TransferOutput> {
  const stat = await fsp.stat(file);
  return { role, file, rows, bytes: stat.size, hash: await hashFile(file) };
}

type TargetTable = {
  headers: string[];
  rows: string[][];
  numbers: number[];
  index: Map<string, number[]>;
};
async function loadTarget(
  handle: TargetHandle,
  keyColumns: string[],
  hooks: TransferHooks,
): Promise<TargetTable> {
  const stream = await openRowStream(handle.path, {
    ...handle.read,
    sheet: handle.sheet,
    cancelled: hooks.cancelled,
    progress: hooks.progress,
  });
  const rows: string[][] = [];
  const numbers: number[] = [];
  for await (const r of stream.rows) {
    rows.push(r.cells.slice());
    numbers.push(r.number);
    if (rows.length > MAX_KEYED_ROWS)
      throw new Error(
        `Целевая таблица больше ${MAX_KEYED_ROWS} строк: сопоставление по ключу в этом режиме недоступно`,
      );
  }
  const indexes = keyColumns.map((k) => {
    const i = stream.headers.indexOf(k);
    if (i < 0)
      throw new Error(`В целевой таблице нет ключевого столбца «${k}»`);
    return i;
  });
  const index = new Map<string, number[]>();
  rows.forEach((row, i) => {
    const key = keyOf(indexes.map((c) => row[c] ?? ""));
    if (!key.replaceAll("\u0001", "")) return;
    const list = index.get(key);
    if (list) list.push(i);
    else index.set(key, [i]);
  });
  return { headers: stream.headers, rows, numbers, index };
}

class Recorder {
  diffs: PlanDiff[] = [];
  private perKind = new Map<string, number>();
  errorRows: PlanIssue[] = [];
  skippedRows: PlanIssue[] = [];
  addDiff(diff: PlanDiff) {
    const n = this.perKind.get(diff.kind) ?? 0;
    if (n < MAX_DIFFS_PER_KIND) {
      this.diffs.push(diff);
      this.perKind.set(diff.kind, n + 1);
    }
  }
  error(source: string, row: number, message: string) {
    if (this.errorRows.length < MAX_ISSUES)
      this.errorRows.push({ row, source, message });
  }
  skip(source: string, row: number, message: string) {
    if (this.skippedRows.length < MAX_ISSUES)
      this.skippedRows.push({ row, source, message });
  }
}

/** Разбивает строки потока на пачки. */
async function* chunked(
  rows: AsyncGenerator<{ cells: string[]; number: number }>,
  size: number,
) {
  let batch: { cells: string[]; number: number }[] = [];
  for await (const row of rows) {
    batch.push(row);
    if (batch.length >= size) {
      yield batch;
      batch = [];
    }
  }
  if (batch.length) yield batch;
}

export async function runTransfer(
  options: RunOptions,
): Promise<TransferResult> {
  const started = Date.now();
  const { def, hooks } = options;
  const keyed =
    def.mode === "merge" || def.mode === "update" || def.mode === "appendNew";
  if (keyed && !options.target)
    throw new Error(
      "Для этого режима нужна целевая таблица: выберите файл, который нужно дополнить или обновить",
    );
  if (keyed && !def.key.length)
    throw new Error(
      "Укажите ключевые столбцы: по ним строки источника сопоставляются со строками целевой таблицы",
    );
  if (def.mode === "move" && options.sources.length !== 1)
    throw new Error("Режим «Переместить» работает с одним файлом-источником");
  if (def.splitBy && def.mode !== "copy" && def.mode !== "replace")
    throw new Error(
      "Разделение по значениям доступно в режимах «Копировать» и «Заменить»",
    );
  if (!options.dryRun && !options.output)
    throw new Error("Не выбран файл результата");
  if (def.splitBy && !def.columns.some((c) => c.target === def.splitBy))
    throw new Error(
      `Столбец «${def.splitBy}» для разделения не входит в результат`,
    );
  // Исходные файлы и целевая таблица защищены от перезаписи (кроме явного обновления цели с резервной копией).
  const resolvedOut = options.output
    ? path.resolve(options.output.file).toLowerCase()
    : "";
  for (const s of options.sources)
    if (resolvedOut && path.resolve(s.path).toLowerCase() === resolvedOut)
      throw new Error(
        "Файл результата совпадает с источником: сохраните в новый файл, исходные данные не изменяются",
      );

  const rec = new Recorder();
  const plan: TransferPlan = {
    mode: def.mode,
    dryRun: options.dryRun,
    sourceRows: 0,
    selected: 0,
    inserted: 0,
    updated: 0,
    unchanged: 0,
    conflicts: 0,
    skipped: 0,
    errors: 0,
    columns: [],
    diffs: [],
    errorRows: [],
    skippedRows: [],
    warnings: [],
    remainder: 0,
  };
  const cleanOps = def.preClean as CleanOp[];
  const stateful = cleanOps.some((o) => STATEFUL_OPS.has(o.op));

  // ----- целевая таблица для keyed-режимов и для условий «есть/нет во второй таблице» -----
  const targetTable = options.target
    ? await loadTarget(
        options.target,
        keyed ? def.key.map((k) => k.target) : [],
        hooks,
      )
    : undefined;
  if (def.expectedHeaders && (def.expectedHeaders.target || targetTable) &&
      (!def.expectedHeaders.target || !targetTable || !sameTransferHeaders(def.expectedHeaders.target, targetTable.headers))) {
    throw new Error("Заголовки целевой таблицы изменились: перепроверьте карту столбцов");
  }
  const others = targetTable
    ? { target: { headers: targetTable.headers, rows: targetTable.rows } }
    : undefined;

  // ----- результат -----
  const outputHeaders = (() => {
    const base = def.columns.map((c) => c.target);
    if (!keyed)
      return def.provenanceColumn ? [...base, def.provenanceColumn] : base;
    const extra = base.filter((h) => !targetTable!.headers.includes(h));
    return [
      ...targetTable!.headers,
      ...extra,
      ...(def.provenanceColumn &&
      !targetTable!.headers.includes(def.provenanceColumn)
        ? [def.provenanceColumn]
        : []),
    ];
  })();
  plan.columns = outputHeaders;
  const splitIndex = def.splitBy ? outputHeaders.indexOf(def.splitBy) : -1;

  const writers = new Map<
    string,
    { writer: TableWriter; file: string; staged: string; rows: number }
  >();
  let backup: TransferResult["backup"] = null;
  let remainderWriter: {
    writer: TableWriter;
    file: string;
    staged: string;
    rows: number;
  } | null = null;
  const outputsDone: TransferOutput[] = [];
  const stagePath = (file: string) => path.join(path.dirname(file), `.${randomUUID()}.staged${path.extname(file)}`);
  // Столбцы типа «число» хранятся текстом («125.50»), но по смыслу числа: десятичный знак настройки применяется и к ним.
  const numberColumns = def.columns
    .filter((c) => c.type === "number")
    .map((c) => outputHeaders.indexOf(c.target))
    .filter((i) => i >= 0);
  const writeOptions = (file: string, numeric = true) => ({ ...options.output?.write,
    ...(numeric && numberColumns.length ? { decimalColumns: numberColumns } : {}),
    tableName: options.output?.write?.tableName ?? path.basename(file, path.extname(file)) });
  const recoveryFile = options.output?.recoveryFile ?? (options.output ? path.join(options.output.backupDir, `${randomUUID()}.recovery.json`) : undefined);
  let commitSaved = false;
  const abortAll = async () => {
    for (const w of writers.values()) await w.writer.abort().catch(() => {});
    await remainderWriter?.writer.abort().catch(() => {});
  };
  const outFile = options.output?.file;
  const outExt = outFile ? path.extname(outFile) : "";
  const pathKey = (file: string) => path.resolve(file).toLowerCase();
  const sourcePaths = new Set(options.sources.map((s) => pathKey(s.path)));
  // Real paths also protect a source opened through a junction or symbolic link.
  for (const source of options.sources) sourcePaths.add(pathKey(await fsp.realpath(source.path)));
  const outputPaths = new Set<string>();
  const protectOutput = async (file: string) => {
    const actual = await fsp.realpath(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return file;
    });
    if (sourcePaths.has(pathKey(file)) || sourcePaths.has(pathKey(actual)))
      throw new Error("Нельзя перезаписать исходную таблицу; выберите другой файл результата");
    if (fs.existsSync(file)) {
      await fsp.mkdir(options.output!.backupDir, { recursive: true });
      const copy = path.join(options.output!.backupDir, `${randomUUID()}-${path.basename(file)}`);
      await fsp.copyFile(file, copy, fs.constants.COPYFILE_EXCL);
      if (backup) (backup.others ??= []).push({ original: file, copy });
      else backup = { original: file, copy };
    }
  };
  const writerFor = async (value: string) => {
    const key = splitIndex >= 0 ? value : "";
    let w = writers.get(key);
    if (!w) {
      if (writers.size >= 200)
        throw new Error(
          "Слишком много значений для разделения (больше 200 файлов)",
        );
      let file =
        splitIndex >= 0
          ? path.join(
              path.dirname(outFile!),
              `${path.basename(outFile!, outExt)} - ${safeName(value)}${outExt}`,
            )
          : outFile!;
      const base = file.slice(0, file.length - outExt.length);
      let suffix = 2;
      while (outputPaths.has(pathKey(file))) file = `${base} (${suffix++})${outExt}`;
      await protectOutput(file);
      outputPaths.add(pathKey(file));
      const staged = stagePath(file);
      w = {
        staged,
        writer: await createTableWriter(
          // Техническое имя сохраняет расширение, чтобы писатель выбрал нужный формат.
          // Сам файл результата будет опубликован только после подготовки всех писателей.
          staged,
          outputHeaders,
          writeOptions(file),
        ),
        file,
        rows: 0,
      };
      writers.set(key, w);
    }
    return w;
  };

  const appended: { row: string[]; source: string }[] = [];
  const modified = new Map<number, string[]>();
  const newKeys = new Set<string>();
  const sourceNames = new Set<string>();

  try {
    for (const source of options.sources) {
      sourceNames.add(source.name);
      const stream = await openRowStream(source.path, {
        ...source.read,
        sheet: source.sheet,
        cancelled: hooks.cancelled,
        progress: hooks.progress,
      });
      if (def.expectedHeaders && !def.expectedHeaders.sources.some((headers) => sameTransferHeaders(headers, stream.headers))) {
        throw new Error("Заголовки источника изменились: перепроверьте карту столбцов");
      }
      for (const w of stream.warnings)
        if (!plan.warnings.includes(w)) plan.warnings.push(w);
      // Заголовки после очистки (строк не нужно: заголовки зависят только от структуры операций).
      let headers = stream.headers;
      if (cleanOps.length && !stateful)
        headers = applyClean({ headers, rows: [] }, def.preClean as CleanOp[])
          .table.headers;
      const columns = source.columns ?? def.columns;
      // Для stateful-очистки заголовки определяются после обработки всей таблицы.
      let mapping = null as CompiledMapping | null;
      let predicate = null as RowPredicate | null;
      const prepare = (hdrs: string[]) => {
        mapping = compileMapping(columns, hdrs);
        predicate = def.filter
          ? compileRule(def.filter, hdrs, { others })
          : null;
      };
      if (!stateful) prepare(headers);
      const keySources = def.key.map((k) => k.source);
      let keyGetters: number[] = [];

      // remainder (move): в режиме move исходные строки, не попавшие в результат, сохраняются в отдельный файл
      if (
        def.mode === "move" &&
        !options.dryRun &&
        outFile &&
        !remainderWriter
      ) {
        const remFile = path.join(
          path.dirname(outFile),
          `${path.basename(outFile, outExt)} - остаток${path.extname(source.path) || outExt}`,
        );
        await protectOutput(remFile);
        outputPaths.add(pathKey(remFile));
        const staged = stagePath(remFile);
        remainderWriter = {
          staged,
          writer: await createTableWriter(
            staged,
            stream.headers,
            writeOptions(remFile, false),
          ),
          file: remFile,
          rows: 0,
        };
      }

      let processed = 0;
      const source$ = stateful
        ? loadAll(stream.rows, LIMITS.maxRows)
        : chunked(stream.rows, CHUNK);
      for await (const batch of source$) {
        if (hooks.cancelled()) throw new Error("Операция отменена");
        const raw = batch.map((r) => r.cells);
        let work: Table = {
          headers: stream.headers,
          rows: raw,
          rowNumbers: batch.map((r) => r.number),
        };
        if (cleanOps.length) {
          work = applyClean(work, cleanOps, { others }).table;
          if (stateful && !mapping) {
            headers = work.headers;
            prepare(headers);
          }
        }
        if (!mapping) prepare(work.headers);
        if (keyed && !keyGetters.length)
          keyGetters = keySources.map((k) => {
            const i = work.headers.indexOf(k);
            if (i < 0)
              throw new Error(`В источнике нет ключевого столбца «${k}»`);
            return i;
          });
        const transferred = new Set<number>();
        for (let i = 0; i < work.rows.length; i++) {
          const row = work.rows[i];
          const number = work.rowNumbers![i];
          plan.sourceRows++;
          if (predicate && !predicate(row)) {
            plan.skipped++;
            rec.skip(source.name, number, "не подошла по условию отбора");
            continue;
          }
          plan.selected++;
          // сопоставление столбцов
          let mapped: string[];
          try {
            mapped = mapping!.getters.map((g) => g(row));
          } catch (e) {
            if (!(e instanceof ExprError)) throw e;
            if (def.onRowError === "fail")
              throw new Error(
                `Строка ${number} («${source.name}»): ${e.message}`,
              );
            plan.errors++;
            rec.error(source.name, number, e.message);
            rec.addDiff({
              kind: "error",
              source: source.name,
              row: number,
              note: e.message,
            });
            continue;
          }
          if (!keyed) {
            // copy / move / replace: строка просто попадает в результат
            const out = def.provenanceColumn
              ? [...mapped, source.name]
              : mapped;
            plan.inserted++;
            transferred.add(number);
            if (plan.inserted <= 200)
              rec.addDiff({
                kind: "insert",
                source: source.name,
                row: number,
                values: Object.fromEntries(
                  mapping!.targets.map((t, k) => [t, mapped[k]]),
                ),
              });
            if (!options.dryRun) {
              const w = await writerFor(
                splitIndex >= 0 ? (out[splitIndex] ?? "") : "",
              );
              await w.writer.write(out);
              w.rows++;
            }
            continue;
          }
          // keyed: поиск строки цели по ключу
          const keyValues = keyGetters.map((c) => row[c] ?? "");
          const key = keyOf(keyValues);
          const keyText = keyValues.join(" / ");
          if (!key.replaceAll("\u0001", "")) {
            plan.skipped++;
            rec.skip(source.name, number, "пустой ключ");
            rec.addDiff({
              kind: "skip",
              source: source.name,
              row: number,
              note: "пустой ключ",
            });
            continue;
          }
          const found = targetTable!.index.get(key);
          if (found && found.length > 1) {
            plan.errors++;
            const message = `Ключ «${keyText}» повторяется в целевой таблице (строки ${found
              .slice(0, 5)
              .map((f) => targetTable!.numbers[f])
              .join(", ")})`;
            rec.error(source.name, number, message);
            rec.addDiff({
              kind: "error",
              source: source.name,
              row: number,
              key: keyText,
              note: message,
            });
            continue;
          }
          if (!found) {
            if (def.mode === "update") {
              plan.skipped++;
              rec.skip(
                source.name,
                number,
                `ключа «${keyText}» нет в целевой таблице`,
              );
              rec.addDiff({
                kind: "skip",
                source: source.name,
                row: number,
                key: keyText,
                note: "нет в целевой таблице",
              });
              continue;
            }
            if (newKeys.has(key)) {
              plan.skipped++;
              rec.skip(
                source.name,
                number,
                `ключ «${keyText}» уже добавлен из другой строки источника`,
              );
              continue;
            }
            newKeys.add(key);
            const row2 = outputHeaders.map(() => "");
            mapping!.targets.forEach(
              (t, k) => (row2[outputHeaders.indexOf(t)] = mapped[k]),
            );
            if (def.provenanceColumn)
              row2[outputHeaders.indexOf(def.provenanceColumn)] = source.name;
            appended.push({ row: row2, source: source.name });
            plan.inserted++;
            transferred.add(number);
            rec.addDiff({
              kind: "insert",
              source: source.name,
              row: number,
              key: keyText,
              values: Object.fromEntries(
                mapping!.targets.map((t, k) => [t, mapped[k]]),
              ),
            });
            continue;
          }
          if (def.mode === "appendNew") {
            plan.skipped++;
            rec.skip(
              source.name,
              number,
              `ключ «${keyText}» уже есть в целевой таблице`,
            );
            continue;
          }
          // update / merge существующей строки
          const targetIndex = found[0];
          const current =
            modified.get(targetIndex) ?? targetTable!.rows[targetIndex];
          const next = current.slice();
          while (next.length < outputHeaders.length) next.push("");
          const changes: { column: string; before: string; after: string }[] =
            [];
          let conflictsHere = 0;
          let skipRow = false;
          mapping!.targets.forEach((t, k) => {
            const col = outputHeaders.indexOf(t);
            const isKey = def.key.some((kk) => kk.target === t);
            if (isKey) return;
            if (
              def.mode === "update" &&
              def.updateFields &&
              !def.updateFields.includes(t)
            )
              return;
            const before = next[col] ?? "";
            const after = mapped[k];
            if (blank(after) && def.skipEmptySource) return;
            if (before === after) return;
            if (!blank(before) && !blank(after)) {
              // конфликт: обе стороны заполнены разными значениями
              conflictsHere++;
              if (def.conflict === "keepTarget") return;
              if (def.conflict === "skipRow") {
                skipRow = true;
                return;
              }
              if (def.conflict === "fail")
                throw new Error(
                  `Конфликт в строке ${number}: «${t}» = «${before}» в цели и «${after}» в источнике`,
                );
            }
            changes.push({ column: t, before, after });
            next[col] = after;
          });
          if (conflictsHere) plan.conflicts++;
          if (skipRow) {
            plan.skipped++;
            rec.skip(
              source.name,
              number,
              "конфликт значений: строка пропущена",
            );
            rec.addDiff({
              kind: "conflict",
              source: source.name,
              row: number,
              targetRow: targetTable!.numbers[targetIndex],
              key: keyText,
              note: "строка пропущена",
            });
            continue;
          }
          transferred.add(number);
          if (!changes.length) {
            plan.unchanged++;
            if (conflictsHere)
              rec.addDiff({
                kind: "conflict",
                source: source.name,
                row: number,
                targetRow: targetTable!.numbers[targetIndex],
                key: keyText,
                note: "оставлено значение цели",
              });
            continue;
          }
          if (def.provenanceColumn) {
            const p = outputHeaders.indexOf(def.provenanceColumn);
            const existing = next[p] ?? "";
            next[p] =
              existing && !existing.split(" + ").includes(source.name)
                ? `${existing} + ${source.name}`
                : existing || source.name;
          }
          modified.set(targetIndex, next);
          plan.updated++;
          rec.addDiff({
            kind: conflictsHere ? "conflict" : "update",
            source: source.name,
            row: number,
            targetRow: targetTable!.numbers[targetIndex],
            key: keyText,
            changes,
          });
        }
        processed += batch.length;
        hooks.progress("transfer", processed, 0);
        // остаток для move: строки источника, не попавшие в результат
        if (remainderWriter && !options.dryRun) {
          for (let i = 0; i < batch.length; i++) {
            if (!transferred.has(batch[i].number)) {
              await remainderWriter.writer.write(batch[i].cells);
              remainderWriter.rows++;
            }
          }
        }
        if (def.mode === "move")
          plan.remainder += batch.length - transferred.size;
      }
    }

    // ----- запись результата keyed-режимов -----
    if (keyed && !options.dryRun) {
      const w = await writerFor("");
      let written = 0;
      for (let i = 0; i < targetTable!.rows.length; i++) {
        const row = modified.get(i) ?? targetTable!.rows[i];
        const padded = outputHeaders.map((_, c) => row[c] ?? "");
        await w.writer.write(padded);
        w.rows++;
        if (++written % 5000 === 0)
          hooks.progress("write", written, targetTable!.rows.length);
        if (hooks.cancelled()) throw new Error("Операция отменена");
      }
      for (const a of appended) {
        await w.writer.write(a.row);
        w.rows++;
      }
    }
    if (hooks.cancelled()) throw new Error("Операция отменена");

    if (def.mode === "replace" && targetTable && !options.dryRun)
      plan.warnings.push(
        "Режим «Заменить»: прежнее содержимое целевой таблицы в результат не попало.",
      );
    if (!options.dryRun) {
      if (!writers.size) {
        // нечего записывать: всё равно создаём файл с заголовками, чтобы результат был предсказуем
        await writerFor("");
      }
      const all = [...writers.values()].map(w => ({ ...w, role: (splitIndex >= 0 ? "split" : "output") as TransferOutput["role"] }));
      if (remainderWriter) all.push({ ...remainderWriter, role: "remainder" });
      const commits: FileCommit[] = [];
      for (const w of all) {
        await w.writer.close();
        const described = await describeOutput(w.role, w.staged, w.rows);
        outputsDone.push({ ...described, file: w.file });
        const savedBackup = backup as TransferResult["backup"];
        const copies = savedBackup ? [savedBackup, ...(savedBackup.others ?? [])] : [];
        const saved = copies.find(b => pathKey(b.original) === pathKey(w.file));
        commits.push({ file: w.file, staged: w.staged, hash: described.hash,
          original: saved ? { copy: saved.copy, hash: await fileHash(saved.copy) } : null });
      }
      if (hooks.cancelled()) throw new Error("Операция отменена");
      await saveFileCommit(recoveryFile!, commits);
      commitSaved = true;
      options.output!.prepared?.(outputsDone, backup);
      for (const entry of commits) {
        if (hooks.cancelled()) throw new Error("Операция отменена");
        await replaceFile(entry.staged, entry.file);
      }
      if (!options.output!.recoveryFile) await fsp.rm(recoveryFile!);
      commitSaved = false;
    }
  } catch (e) {
    await abortAll();
    if (commitSaved) {
      try { await recoverFileCommit(recoveryFile!); }
      catch (recoveryError) {
        throw new Error(`${e instanceof Error ? e.message : String(e)}. Требуется восстановление переноса: ${recoveryError instanceof Error ? recoveryError.message : String(recoveryError)}`, { cause: e });
      }
    } else {
      for (const w of writers.values()) await fsp.rm(w.staged, { force: true });
      if (remainderWriter) await fsp.rm(remainderWriter.staged, { force: true });
    }
    throw e;
  }
  plan.diffs = rec.diffs;
  plan.errorRows = rec.errorRows;
  plan.skippedRows = rec.skippedRows;
  void sourceNames;
  return {
    plan,
    outputs: outputsDone,
    backup,
    runId: null,
    seconds: (Date.now() - started) / 1000,
  };
}

/** Загружает весь источник одной пачкой (для операций очистки, которым нужна вся таблица). */
async function* loadAll(
  rows: AsyncGenerator<{ cells: string[]; number: number }>,
  limit: number,
) {
  const all: { cells: string[]; number: number }[] = [];
  for await (const row of rows) {
    all.push(row);
    if (all.length > limit)
      throw new Error(
        `Для этой очистки файл не должен превышать ${limit} строк: уберите «дубликаты/сортировку/заполнение» или разделите файл`,
      );
  }
  yield all;
}
