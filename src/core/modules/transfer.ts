import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { recoverFileCommit, saveFileCommit } from "../table/file-transaction.js";
import { humanizeFileError } from "../errors.js";
import type { Handlers } from "./types.js";
import type { Service } from "../service.js";
import {
  REPLACE_CONFIRM_WORD,
  REPLACE_CONFIRM_WORDS,
  transferDefSchema,
  type TransferDef,
  type TransferFileInfo,
  type TransferOutput,
  type TransferPlan,
  type TransferResult,
  type TransferRunRecord,
  type TransferSession,
} from "../../shared/transfer.js";
import {
  runTransfer,
  type SourceHandle,
  type TargetHandle,
} from "../table/transfer.js";
import {
  catalogFields,
  suggestColumnPairs,
  suggestMapping,
} from "../table/matching.js";

const processStart = new Date().toISOString();
const recoveryPath = (svc: Service, id: string) => path.join(svc.directory, "transfer-recovery", `${id}.json`);
const canRecover = (svc: Service, id: string) => svc.localTransfers.has(id) && existsSync(recoveryPath(svc, id));
const hooksOf = (svc: Service) => ({
  cancelled: () => svc.excel.cancelled,
  progress: (phase: string, done: number, total: number) =>
    svc.excel.progress(phase, done, total),
});

type Refs = {
  session: string;
  sources: { id: string; sheet?: string; columns?: SourceHandle["columns"] }[];
  target?: { id: string; sheet?: string };
};
function handles(svc: Service, input: Refs) {
  const sources: SourceHandle[] = input.sources.map((s) => {
    const f = svc.transfers.file(input.session, s.id);
    return {
      id: f.id,
      name: f.name,
      path: f.path,
      sheet: s.sheet ?? f.info.sheets[0]?.name,
      read: f.read,
      columns: s.columns,
    };
  });
  let target: TargetHandle | undefined;
  if (input.target) {
    const f = svc.transfers.file(input.session, input.target.id);
    target = {
      name: f.name,
      path: f.path,
      sheet: input.target.sheet ?? f.info.sheets[0]?.name,
      read: f.read,
    };
  }
  return { sources, target };
}
async function hashOf(file: string): Promise<string> {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(file)) h.update(chunk as Buffer);
  return h.digest("hex");
}
type RunRow = {
  id: string;
  created: string;
  finished: string | null;
  mode: TransferRunRecord["mode"];
  template: string | null;
  status: TransferRunRecord["status"];
  summary: string;
  sources: string;
  outputs: string;
  backup: string | null;
  log: string;
  error: string | null;
};
function record(row: RunRow): TransferRunRecord {
  return {
    id: row.id,
    created: row.created,
    mode: row.mode,
    template: row.template,
    status: row.status,
    summary: JSON.parse(row.summary),
    sources: JSON.parse(row.sources),
    outputs: JSON.parse(row.outputs),
  };
}
const reportHeaders = {
  errors: ["Файл", "Строка", "Сообщение"],
  skipped: ["Файл", "Строка", "Причина"],
  diff: [
    "Тип",
    "Файл",
    "Строка",
    "Строка цели",
    "Ключ",
    "Столбец",
    "Было",
    "Стало",
    "Примечание",
  ],
};

export const transferHandlers: Handlers = {
  transferOpen: async (svc, input, ctx): Promise<TransferSession | null> => {
    if (!ctx.files?.length) return null;
    const session = svc.transfers.open(input.session);
    const files: TransferFileInfo[] = [];
    for (const p of ctx.files)
      files.push((await svc.transfers.add(session, p, hooksOf(svc))).info);
    return { session: session.id, files };
  },
  transferReopen: async (svc, input) => {
    const file = await svc.transfers.reread(input.session, input.id, {
      encoding: input.encoding,
      delimiter: input.delimiter,
    });
    return file.info;
  },
  transferClose: (svc, input) => {
    svc.transfers.close(input.session);
    return null;
  },
  transferSuggest: (svc, input) => {
    const file = svc.transfers.file(input.session, input.sourceId);
    const sheet =
      file.info.sheets.find((s) => s.name === input.sheet) ??
      file.info.sheets[0];
    if (input.toTarget) {
      const target = svc.transfers.file(input.session, input.toTarget.id);
      const tsheet =
        target.info.sheets.find((s) => s.name === input.toTarget!.sheet) ??
        target.info.sheets[0];
      return suggestColumnPairs(sheet.headers, sheet.sample, tsheet.headers);
    }
    return suggestMapping(sheet.headers, sheet.sample, catalogFields);
  },
  transferPlan: async (svc, input): Promise<TransferPlan> => {
    const { sources, target } = handles(svc, input);
    const result = await runTransfer({
      def: input.def,
      sources,
      target,
      dryRun: true,
      hooks: hooksOf(svc),
    });
    return result.plan;
  },
  transferRun: async (svc, input, ctx) => {
    if (!ctx.file) return null;
    if (
      input.def.mode === "replace" &&
      !REPLACE_CONFIRM_WORDS.includes(
        (input.confirm ?? "").trim().toUpperCase(),
      )
    )
      throw new Error(
        `Режим «Заменить» необратимо подменяет данные результата: введите слово ${REPLACE_CONFIRM_WORD} (или REPLACE) для подтверждения`,
      );
    const { sources, target } = handles(svc, input);
    const id = randomUUID();
    const now = new Date().toISOString();
    svc.db.run(
      "INSERT INTO transfer_runs(id,created,finished,mode,template,status,summary,sources,outputs,backup,log,error) VALUES(?,?,NULL,?,?,'running','{}',?,'[]',NULL,'{}',NULL)",
      id,
      now,
      input.def.mode,
      input.template ?? null,
      JSON.stringify(sources.map((s) => s.name)),
    );
    svc.localTransfers.add(id);
    try {
      const result = await runTransfer({
        def: input.def,
        sources,
        target,
        dryRun: false,
        hooks: hooksOf(svc),
        output: {
          file: ctx.file,
          backupDir: path.join(svc.directory, "backups", "files"),
          write: svc.excel.writeDefaults,
          recoveryFile: recoveryPath(svc, id),
          prepared: (outputs, backup) => svc.db.run(
            "UPDATE transfer_runs SET outputs=?,backup=? WHERE id=?",
            JSON.stringify(outputs), backup ? JSON.stringify(backup) : null, id,
          ),
        },
      });
      const p = result.plan;
      const summary = {
        sourceRows: p.sourceRows,
        inserted: p.inserted,
        updated: p.updated,
        skipped: p.skipped,
        errors: p.errors,
      };
      svc.db.run(
        "UPDATE transfer_runs SET finished=?,status='done',summary=?,outputs=?,backup=?,log=? WHERE id=?",
        new Date().toISOString(),
        JSON.stringify(summary),
        JSON.stringify(result.outputs),
        result.backup ? JSON.stringify(result.backup) : null,
        JSON.stringify(p),
        id,
      );
      svc.ledger.audit("transfer.run", id, {
        mode: input.def.mode,
        template: input.template ?? null,
        ...summary,
        outputs: result.outputs.map((o) => path.basename(o.file)),
      });
      return { ...result, runId: id };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      svc.db.run(
        "UPDATE transfer_runs SET finished=?,status=?,error=? WHERE id=?",
        new Date().toISOString(),
        /отменена/i.test(message) ? "cancelled" : "failed",
        humanizeFileError(message) ?? message,
        id,
      );
      throw e;
    }
  },
  transferRuns: (svc, input): TransferRunRecord[] => {
    // Запуск, начатый до старта этого процесса и не завершённый, — прерванный (закрыли приложение).
    svc.db.run(
      "UPDATE transfer_runs SET status='failed',finished=?,error='Прервано: приложение было закрыто во время переноса' WHERE status='running' AND created<?",
      new Date().toISOString(),
      processStart,
    );
    return svc.db
      .all<RunRow>(
        "SELECT * FROM transfer_runs ORDER BY created DESC LIMIT ?",
        input.limit,
      )
      .map(row => ({ ...record(row), recoveryPending: row.status !== "done" && canRecover(svc, row.id) }));
  },
  transferRunLog: (svc, input) => {
    const row = svc.db.one<RunRow>(
      "SELECT * FROM transfer_runs WHERE id=?",
      input.id,
    );
    if (!row) throw new Error("Запуск не найден");
    return {
      record: record(row),
      plan: JSON.parse(row.log) as TransferPlan | Record<string, never>,
      backup: row.backup ? JSON.parse(row.backup) : null,
      error: row.error,
    };
  },
  transferRollback: async (svc, input) => {
    const row = svc.db.one<RunRow>(
      "SELECT * FROM transfer_runs WHERE id=?",
      input.id,
    );
    if (!row) throw new Error("Запуск не найден");
    // Журнал из восстановленной базы — данные, а не разрешение копировать и удалять файлы.
    if (!svc.localTransfers.has(row.id))
      throw new Error(
        "Этот перенос выполнен не на этом компьютере: откат недоступен",
      );
    if (canRecover(svc, row.id)) {
      const result = await recoverFileCommit(recoveryPath(svc, row.id));
      svc.db.run("UPDATE transfer_runs SET status='rolledBack',finished=? WHERE id=?", new Date().toISOString(), row.id);
      svc.ledger.audit("transfer.recover", row.id, result);
      return result;
    }
    if (row.status !== "done")
      throw new Error("Откатить можно только завершённый перенос или перенос с журналом восстановления");
    const outputs = JSON.parse(row.outputs) as TransferOutput[];
    const backup = row.backup
      ? (JSON.parse(row.backup) as TransferResult["backup"])
      : null;
    const backups = backup ? [backup, ...(backup.others ?? [])] : [];
    // Сначала проверяем ВСЕ файлы: откат не должен затереть то, что пользователь изменил после переноса.
    for (const o of outputs) {
      const exists = await fs.stat(o.file).then(
        () => true,
        () => false,
      );
      if (!exists) continue; // уже удалён — откатывать нечего
      if ((await hashOf(o.file)) !== o.hash)
        throw new Error(
          `Файл «${path.basename(o.file)}» изменён после переноса: откат остановлен, ничего не удалено и не восстановлено`,
        );
    }
    for (const saved of backups) if (
      !(await fs.stat(saved.copy).then(
        () => true,
        () => false,
      ))
    )
      throw new Error("Резервная копия оригинала не найдена: откат невозможен");
    // Старые локальные переносы ещё не имеют внешнего manifest. Создаём его до первой
    // компенсации, чтобы сбой второго восстановления допускал безопасную повторную попытку.
    await saveFileCommit(recoveryPath(svc, row.id), await Promise.all(outputs.map(async o => {
      const saved = backups.find(item => path.resolve(item.original).toLowerCase() === path.resolve(o.file).toLowerCase());
      return { file: o.file, hash: o.hash, staged: `${o.file}.${randomUUID()}.rollback-unused`,
        original: saved ? { copy: saved.copy, hash: await hashOf(saved.copy) } : null };
    })));
    const { restored, removed } = await recoverFileCommit(recoveryPath(svc, row.id));
    svc.db.run(
      "UPDATE transfer_runs SET status='rolledBack',finished=? WHERE id=?",
      new Date().toISOString(),
      input.id,
    );
    svc.ledger.audit("transfer.rollback", input.id, {
      restored: restored.length,
      removed: removed.length,
    });
    return { restored, removed };
  },
  transferReport: async (svc, input, ctx) => {
    if (!ctx.file) return null;
    const row = svc.db.one<RunRow>(
      "SELECT * FROM transfer_runs WHERE id=?",
      input.id,
    );
    if (!row) throw new Error("Запуск не найден");
    const plan = JSON.parse(row.log) as Partial<TransferPlan>;
    let rows: (string | number)[][] = [];
    if (input.kind === "errors")
      rows = (plan.errorRows ?? []).map((r) => [r.source, r.row, r.message]);
    else if (input.kind === "skipped")
      rows = (plan.skippedRows ?? []).map((r) => [r.source, r.row, r.message]);
    else
      rows = (plan.diffs ?? []).flatMap((d) => {
        const base = [d.kind, d.source, d.row, d.targetRow ?? "", d.key ?? ""];
        if (d.changes?.length)
          return d.changes.map((c) => [
            ...base,
            c.column,
            c.before,
            c.after,
            d.note ?? "",
          ]);
        if (d.values)
          return Object.entries(d.values).map(([k, v]) => [
            ...base,
            k,
            "",
            v,
            d.note ?? "",
          ]);
        return [[...base, "", "", "", d.note ?? ""]];
      });
    await svc.excel.write(ctx.file, reportHeaders[input.kind], rows);
    return ctx.file;
  },
  transferTemplates: (svc) =>
    svc.db
      .all<{ name: string; def: string; updated: string }>(
        "SELECT name,def,updated FROM transfer_templates ORDER BY storeflow_sortkey(name),name",
      )
      .flatMap((t) => {
        const parsed = transferDefSchema.safeParse(JSON.parse(t.def));
        return parsed.success
          ? [
              {
                name: t.name,
                def: parsed.data as TransferDef,
                updated: t.updated,
              },
            ]
          : [];
      }),
  transferTemplateSave: (svc, input) => {
    const now = new Date().toISOString();
    svc.db.run(
      "INSERT INTO transfer_templates(name,def,created,updated) VALUES(?,?,?,?) ON CONFLICT(name) DO UPDATE SET def=excluded.def,updated=excluded.updated",
      input.name,
      JSON.stringify(input.def),
      now,
      now,
    );
    svc.ledger.audit("transfer.template", input.name, { mode: input.def.mode });
    return null;
  },
  transferTemplateDelete: (svc, input) => {
    svc.db.run("DELETE FROM transfer_templates WHERE name=?", input.name);
    return null;
  },
};
