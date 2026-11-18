import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Service } from "../src/core/service";
import { readTableFile } from "../src/core/table/formats";
import {
  transferDefSchema,
  type TransferDefInput,
  type TransferFileInfo,
  type TransferPlan,
  type TransferResult,
  type TransferRunRecord,
  type TransferSession,
} from "../src/shared/transfer";
import type { Suggestion } from "../src/core/table/matching";

const dirs: string[] = [];
const services: Service[] = [];
afterEach(() => {
  for (const s of services.splice(0)) s.db.close();
  for (const d of dirs.splice(0))
    fs.rmSync(d, { recursive: true, force: true });
});
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-tm-"));
  dirs.push(dir);
  const svc = new Service(path.join(dir, "data"));
  services.push(svc);
  return { svc, dir };
}
const write = (dir: string, name: string, text: string) => {
  const p = path.join(dir, name);
  fs.writeFileSync(p, text);
  return p;
};
const exec = <T>(
  svc: Service,
  action: never,
  input: unknown,
  ctx: { file?: string; files?: string[] } = {},
) => svc.execute(action, input, ctx.file, undefined, ctx.files) as Promise<T>;
const E = <T>(
  svc: Service,
  action: string,
  input: unknown,
  ctx: { file?: string; files?: string[] } = {},
) => exec<T>(svc, action as never, input, ctx);

const supplierCsv =
  "Код;Наименование;Закупка;Кол-во\n007;Чай чёрный;10,50;3\n008;Кофе;20;0\n009;Сок;7,25;12\n";
const storeCsv =
  "Артикул;Товар;Себестоимость;Остаток\n007;Чай чёрный;9,00;5\n100;Другое;1;1\n";
const mapping = [
  { source: "Код", target: "Артикул" },
  { source: "Наименование", target: "Товар" },
  { source: "Закупка", target: "Себестоимость" },
  { source: "Кол-во", target: "Остаток" },
];
const defOf = (d: TransferDefInput) => transferDefSchema.parse(d);

async function open(
  svc: Service,
  role: "source" | "target",
  files: string[],
  session?: string,
) {
  return E<TransferSession>(svc, "transferOpen", { role, session }, { files });
}

describe("Session and mapping suggestions", () => {
  it("opens several files, describes sheets/headers/sample and reuses one session", async () => {
    const { svc, dir } = setup();
    const a = write(dir, "supplier.csv", supplierCsv);
    const b = write(dir, "store.csv", storeCsv);
    const s1 = await open(svc, "source", [a]);
    expect(s1.files[0]).toMatchObject({
      name: "supplier.csv",
      format: "csv",
      delimiter: ";",
    });
    expect(s1.files[0].sheets[0]).toMatchObject({
      headers: ["Код", "Наименование", "Закупка", "Кол-во"],
      count: 3,
    });
    expect(s1.files[0].sheets[0].sample[0]).toEqual([
      "007",
      "Чай чёрный",
      "10,50",
      "3",
    ]);
    const s2 = await open(svc, "target", [b], s1.session);
    expect(s2.session).toBe(s1.session);
    // opening the same path twice does not duplicate it
    const again = await open(svc, "source", [a], s1.session);
    expect(again.files[0].id).toBe(s1.files[0].id);
    expect(await E(svc, "transferOpen", { role: "source" }, {})).toBeNull(); // dialog cancelled
  });
  it("suggests the mapping between the supplier and the store table with confidence", async () => {
    const { svc, dir } = setup();
    const s = await open(svc, "source", [
      write(dir, "supplier.csv", supplierCsv),
    ]);
    const t = await open(
      svc,
      "target",
      [write(dir, "store.csv", storeCsv)],
      s.session,
    );
    const suggestions = await E<Suggestion[]>(svc, "transferSuggest", {
      session: s.session,
      sourceId: s.files[0].id,
      toTarget: { id: t.files[0].id },
    });
    expect(
      Object.fromEntries(suggestions.map((x) => [x.target, x.source])),
    ).toEqual({
      Артикул: "Код",
      Товар: "Наименование",
      Себестоимость: "Закупка",
      Остаток: "Кол-во",
    });
    const catalog = await E<Suggestion[]>(svc, "transferSuggest", {
      session: s.session,
      sourceId: s.files[0].id,
      toCatalog: true,
    });
    expect(catalog.find((x) => x.target === "sku")!.source).toBe("Код");
    expect(catalog.find((x) => x.target === "cost")!.source).toBe("Закупка");
  });
  it("re-reads a file with another encoding and rejects unknown sessions", async () => {
    const { svc, dir } = setup();
    const s = await open(svc, "source", [write(dir, "a.csv", "A;B\n1;2\n")]);
    const info = await E<TransferFileInfo>(svc, "transferReopen", {
      session: s.session,
      id: s.files[0].id,
      encoding: "windows-1251",
      delimiter: ";",
    });
    expect(info.encoding).toBe("windows-1251");
    await E(svc, "transferClose", { session: s.session });
    await expect(
      E(svc, "transferReopen", {
        session: s.session,
        id: s.files[0].id,
        encoding: "auto",
        delimiter: "auto",
      }),
    ).rejects.toThrow("Сеанс переноса закрыт");
  });
});

describe("Plan, run, journal", () => {
  it("dry run changes nothing; run writes the result, journals it and audits it", async () => {
    const { svc, dir } = setup();
    const s = await open(svc, "source", [
      write(dir, "supplier.csv", supplierCsv),
    ]);
    const t = await open(
      svc,
      "target",
      [write(dir, "store.csv", storeCsv)],
      s.session,
    );
    const base = {
      session: s.session,
      sources: [{ id: s.files[0].id }],
      target: { id: t.files[0].id },
      def: defOf({
        mode: "update",
        columns: mapping,
        key: [{ source: "Код", target: "Артикул" }],
      }),
    };
    const plan = await E<TransferPlan>(svc, "transferPlan", base);
    expect(plan).toMatchObject({ dryRun: true, updated: 1, skipped: 2 });
    expect(fs.readdirSync(dir).sort()).toEqual([
      "data",
      "store.csv",
      "supplier.csv",
    ]);
    const out = path.join(dir, "result.csv");
    const result = await E<TransferResult>(
      svc,
      "transferRun",
      { ...base, template: "Сверка цен" },
      { file: out },
    );
    expect(result.runId).toBeTruthy();
    expect(result.plan.dryRun).toBe(false);
    const sheet = (await readTableFile(out)).sheets[0];
    expect(sheet.rows[0]).toEqual(["007", "Чай чёрный", "10,50", "3"]);
    const runs = await E<TransferRunRecord[]>(svc, "transferRuns", {
      limit: 10,
    });
    expect(runs[0]).toMatchObject({
      id: result.runId,
      mode: "update",
      status: "done",
      template: "Сверка цен",
    });
    expect(runs[0].summary).toMatchObject({ updated: 1, skipped: 2 });
    expect(runs[0].outputs[0].hash).toMatch(/^[0-9a-f]{64}$/);
    expect(
      svc.db.one("SELECT id FROM audit WHERE action='transfer.run'"),
    ).toBeDefined();
    const log = await E<{ plan: TransferPlan }>(svc, "transferRunLog", {
      id: result.runId,
    });
    expect(
      log.plan.diffs.some((d) => d.kind === "conflict" && d.key === "007"),
    ).toBe(true);
    expect(await E(svc, "transferRun", base, {})).toBeNull(); // save dialog cancelled
  });
  it("journals failures and cancellations, and cleans up stale 'running' entries", async () => {
    const { svc, dir } = setup();
    const s = await open(svc, "source", [write(dir, "a.csv", "K;V\n1;oops\n")]);
    const def = defOf({
      mode: "copy",
      onRowError: "fail",
      columns: [
        { source: "K", target: "K" },
        { source: "V", target: "V", type: "number" },
      ],
    });
    await expect(
      E(
        svc,
        "transferRun",
        { session: s.session, sources: [{ id: s.files[0].id }], def },
        { file: path.join(dir, "o.csv") },
      ),
    ).rejects.toThrow("Строка 2");
    const failed = await E<TransferRunRecord[]>(svc, "transferRuns", {
      limit: 5,
    });
    expect(failed[0].status).toBe("failed");
    svc.db.run(
      "INSERT INTO transfer_runs(id,created,finished,mode,template,status,summary,sources,outputs,backup,log,error) VALUES('00000000-0000-4000-8000-000000000001','2000-01-01T00:00:00.000Z',NULL,'copy',NULL,'running','{}','[]','[]',NULL,'{}',NULL)",
    );
    const list = await E<TransferRunRecord[]>(svc, "transferRuns", {
      limit: 10,
    });
    expect(
      list.find((r) => r.id === "00000000-0000-4000-8000-000000000001")!.status,
    ).toBe("failed");
    expect(fs.existsSync(path.join(dir, "o.csv"))).toBe(false);
  });
  it("replace requires the confirmation word", async () => {
    const { svc, dir } = setup();
    const s = await open(svc, "source", [
      write(dir, "supplier.csv", supplierCsv),
    ]);
    const input = {
      session: s.session,
      sources: [{ id: s.files[0].id }],
      def: defOf({ mode: "replace", columns: mapping }),
    };
    await expect(
      E(svc, "transferRun", input, { file: path.join(dir, "r.csv") }),
    ).rejects.toThrow("ЗАМЕНИТЬ");
    expect(fs.existsSync(path.join(dir, "r.csv"))).toBe(false);
    await E(
      svc,
      "transferRun",
      { ...input, confirm: "ЗАМЕНИТЬ" },
      { file: path.join(dir, "r.csv") },
    );
    expect(fs.existsSync(path.join(dir, "r.csv"))).toBe(true);
  });
});

describe("Reports, rollback, templates", () => {
  it("exports error / skipped / diff reports from the journal", async () => {
    const { svc, dir } = setup();
    const s = await open(svc, "source", [
      write(dir, "supplier.csv", supplierCsv + "010;Вода;abc;1\n"),
    ]);
    const t = await open(
      svc,
      "target",
      [write(dir, "store.csv", storeCsv)],
      s.session,
    );
    const out = path.join(dir, "result.csv");
    const result = await E<TransferResult>(
      svc,
      "transferRun",
      {
        session: s.session,
        sources: [{ id: s.files[0].id }],
        target: { id: t.files[0].id },
        def: defOf({
          mode: "update",
          columns: [
            { source: "Код", target: "Артикул" },
            { source: "Закупка", target: "Себестоимость", type: "number" },
          ],
          key: [{ source: "Код", target: "Артикул" }],
        }),
      },
      { file: out },
    );
    expect(result.plan.errors).toBe(1);
    const errors = path.join(dir, "errors.csv");
    expect(
      await E(
        svc,
        "transferReport",
        { id: result.runId, kind: "errors" },
        { file: errors },
      ),
    ).toBe(errors);
    const rows = (await readTableFile(errors)).sheets[0];
    expect(rows.headers).toEqual(["Файл", "Строка", "Сообщение"]);
    expect(rows.rows[0].slice(0, 2)).toEqual(["supplier.csv", "5"]);
    const diff = path.join(dir, "diff.csv");
    await E(
      svc,
      "transferReport",
      { id: result.runId, kind: "diff" },
      { file: diff },
    );
    const diffs = (await readTableFile(diff)).sheets[0];
    expect(
      diffs.rows.some(
        (r) =>
          r[0] === "conflict" &&
          r[5] === "Себестоимость" &&
          r[6] === "9,00" &&
          r[7] === "10.5",
      ),
    ).toBe(true);
    const skipped = path.join(dir, "skipped.csv");
    await E(
      svc,
      "transferReport",
      { id: result.runId, kind: "skipped" },
      { file: skipped },
    );
    expect(
      (await readTableFile(skipped)).sheets[0].rows.length,
    ).toBeGreaterThan(0);
  });
  it("rolls back a created file; refuses when the user changed it afterwards", async () => {
    const { svc, dir } = setup();
    const s = await open(svc, "source", [
      write(dir, "supplier.csv", supplierCsv),
    ]);
    const input = {
      session: s.session,
      sources: [{ id: s.files[0].id }],
      def: defOf({ mode: "copy", columns: mapping }),
    };
    const first = await E<TransferResult>(svc, "transferRun", input, {
      file: path.join(dir, "one.csv"),
    });
    const gone = await E<{ removed: string[] }>(svc, "transferRollback", {
      id: first.runId,
    });
    expect(gone.removed).toHaveLength(1);
    expect(fs.existsSync(path.join(dir, "one.csv"))).toBe(false);
    expect(
      svc.db.one<{ status: string }>(
        "SELECT status FROM transfer_runs WHERE id=?",
        first.runId!,
      )!.status,
    ).toBe("rolledBack");
    await expect(
      E(svc, "transferRollback", { id: first.runId }),
    ).rejects.toThrow("только завершённый");
    const second = await E<TransferResult>(svc, "transferRun", input, {
      file: path.join(dir, "two.csv"),
    });
    fs.appendFileSync(path.join(dir, "two.csv"), "edited by user\n");
    await expect(
      E(svc, "transferRollback", { id: second.runId }),
    ).rejects.toThrow("изменён после переноса");
    expect(fs.existsSync(path.join(dir, "two.csv"))).toBe(true); // nothing was deleted
  });
  it("rolls back an overwritten file by restoring the backed-up original", async () => {
    const { svc, dir } = setup();
    const out = write(dir, "result.csv", "original;content\n1;2\n");
    const s = await open(svc, "source", [
      write(dir, "supplier.csv", supplierCsv),
    ]);
    const run = await E<TransferResult>(
      svc,
      "transferRun",
      {
        session: s.session,
        sources: [{ id: s.files[0].id }],
        def: defOf({ mode: "copy", columns: mapping }),
      },
      { file: out },
    );
    expect(run.backup).not.toBeNull();
    expect(fs.readFileSync(out, "utf8")).toContain("Артикул");
    const back = await E<{ restored: string[] }>(svc, "transferRollback", {
      id: run.runId,
    });
    expect(back.restored).toHaveLength(1);
    expect(fs.readFileSync(out, "utf8")).toBe("original;content\n1;2\n");
  });
  it("saves, lists and deletes templates; broken stored templates are ignored", async () => {
    const { svc } = setup();
    const def = defOf({
      mode: "copy",
      columns: mapping,
      filter: { type: "cond", field: "Кол-во", op: "gt", value: "0" },
    });
    await E(svc, "transferTemplateSave", { name: "Прайс поставщика", def });
    let list = await E<{ name: string; def: ReturnType<typeof defOf> }[]>(
      svc,
      "transferTemplates",
      {},
    );
    expect(list).toHaveLength(1);
    expect(list[0].def.filter).toMatchObject({ field: "Кол-во", op: "gt" });
    svc.db.run(
      "INSERT INTO transfer_templates VALUES('Сломанный','{\"mode\":\"nonsense\"}','x','x')",
    );
    list = await E(svc, "transferTemplates", {});
    expect(list.map((t) => t.name)).toEqual(["Прайс поставщика"]);
    await E(svc, "transferTemplateDelete", { name: "Прайс поставщика" });
    expect((await E<unknown[]>(svc, "transferTemplates", {})).length).toBe(0);
  });
  it("validates template and plan input with the schema", async () => {
    const { svc } = setup();
    await expect(
      E(svc, "transferTemplateSave", {
        name: "x",
        def: { mode: "copy", columns: [] },
      }),
    ).rejects.toThrow();
    await expect(
      E(svc, "transferTemplateSave", {
        name: "x",
        def: {
          mode: "copy",
          columns: [{ target: "A", source: "A", constant: "1" }],
        },
      }),
    ).rejects.toThrow(/ровно одно/);
  });
});

it("checks template headers against the actual file even if it changed after opening", async () => {
  const { svc, dir } = setup();
  const source = write(dir, "source.csv", "A;B\n1;2\n");
  const session = await open(svc, "source", [source]);
  const def = defOf({ mode: "copy", columns: [{ source: "A", target: "A" }], expectedHeaders: { sources: [["A", "B"]] } });
  const input = { session: session.session, sources: [{ id: session.files[0].id }], def };
  expect(await E<TransferPlan>(svc, "transferPlan", input)).toMatchObject({ selected: 1 });
  write(dir, "source.csv", "B;A\n2;1\n");
  const output = path.join(dir, "result.csv");
  await expect(E(svc, "transferPlan", input)).rejects.toThrow(/Заголовки источника изменились/);
  await expect(E(svc, "transferRun", input, { file: output })).rejects.toThrow(/Заголовки источника изменились/);
  expect(fs.existsSync(output)).toBe(false);
  expect(await E<TransferPlan>(svc, "transferPlan", { ...input, def: { ...def, expectedHeaders: { sources: [["B", "A"]] } } })).toMatchObject({ selected: 1 });
});
