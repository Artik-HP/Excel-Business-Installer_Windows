import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "../src/core/database";
import { localHost, type Host } from "../src/core/host";
import { Service } from "../src/core/service";
import { actions } from "../src/shared/contracts";
import {
  workflowDef,
  workflowFile,
  type NotificationRow,
  type WorkflowRow,
  type WorkflowDef,
} from "../src/shared/workflow";

const dirs: string[] = [];
const services: Service[] = [];
afterEach(() => {
  for (const s of services.splice(0)) {
    s.workflow.dispose();
    try {
      s.db.close();
    } catch {
      /* already closed */
    }
  }
  for (const d of dirs.splice(0))
    fs.rmSync(d, { recursive: true, force: true });
});
const tmp = (prefix: string) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(d);
  return d;
};
const at = (day: number, hour: number, minute = 0, second = 0) =>
  new Date(2026, 9, day, hour, minute, second);
const SECOND = 1000;
const MINUTE = 60 * SECOND;

type Input = Parameters<typeof workflowDef.parse>[0];
const step = (kind: string, params: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  kind,
  ...params,
});
const notify = (message = "Готово") => step("notify", { message });
const define = (over: Record<string, unknown> = {}): WorkflowDef =>
  workflowDef.parse({
    name: "Тест",
    enabled: false,
    trigger: { kind: "manual" },
    steps: [notify()],
    ...over,
  } as Input);

/** Новая база с точкой, поставщиком и чаем; для уже существующей (после «перезапуска») данные берутся из неё. */
function setup(directory = tmp("sf-wf-"), seed = true) {
  const svc = new Service(directory);
  services.push(svc);
  const engine = svc.workflow;
  let now = at(14, 10);
  engine.clock = () => now;
  engine.stableMs = 0;
  const l = svc.ledger;
  const first = <T extends { id: string }>(table: string) =>
    svc.db.one<T>(`SELECT * FROM ${table} LIMIT 1`)!;
  const store = seed
    ? l.saveStore({ name: "Центр", address: "", contact: "", active: true })
    : first<ReturnType<typeof l.saveStore>>("stores");
  const alpha = seed
    ? l.saveSupplier({ name: "Альфа", contact: "", leadDays: 3 })
    : first<ReturnType<typeof l.saveSupplier>>("suppliers");
  const tea = seed
    ? l.saveProduct({
        sku: "T-1",
        name: "Чай",
        cost: 1000,
        price: 2000,
        supplier: alpha.id,
      })
    : first<ReturnType<typeof l.saveProduct>>("products");
  return {
    svc,
    engine,
    l,
    store,
    alpha,
    tea,
    directory,
    now: () => now,
    set: (d: Date) => (now = d),
    advance: (ms: number) => (now = new Date(now.getTime() + ms)),
    folder: (name = "out") => {
      const dir = path.join(tmp("sf-folder-"), name);
      fs.mkdirSync(dir, { recursive: true });
      return { dir, row: engine.registerFolder(dir) };
    },
  };
}
type Ctx = ReturnType<typeof setup>;
/** Запускает такт и ждёт, пока выполнятся все запуски, которым пора. */
async function tick(c: Ctx, ms = 0) {
  if (ms) c.advance(ms);
  c.engine.tick();
  await c.engine.settle();
}
/** Сохраняет сценарий и сразу выполняет его вручную до конца (или до подтверждения). */
async function runNow(c: Ctx, def: WorkflowDef) {
  const wf = c.engine.save(undefined, def);
  const summary = c.engine.run(wf.id);
  await c.engine.settle();
  return { wf, detail: c.engine.detail(summary.id) };
}
const notices = (c: Ctx) =>
  c.engine.notifications({ unreadOnly: false, limit: 50 });
/** Сценарий с шагом, который идёт через общую очередь worker (резервная копия), и уведомлением в конце. */
function queued(c: Ctx, name: string, text: string) {
  const { row } = c.folder(name);
  return c.engine.save(
    undefined,
    define({ name, steps: [step("backup", { folder: row.id }), notify(text)] }),
  );
}
/** Запись запуска в нужном состоянии — для проверки очереди и перезапуска. */
function insertRun(
  c: Ctx,
  wf: WorkflowRow,
  status: string,
  context = "{}",
  created = c.now(),
) {
  const id = randomUUID();
  c.svc.db.run(
    "INSERT INTO workflow_runs(id,workflow,name,trigger_kind,created,status,step,attempt,def,context,approved,log,error) VALUES(?,?,?,?,?,?,0,0,?,?,'[]','[]','')",
    id,
    wf.id,
    wf.name,
    "manual",
    created.toISOString(),
    status,
    JSON.stringify(wf.def),
    context,
  );
  return id;
}
const lowStock = (c: Ctx) => {
  // два товара: один с запасом, другой без
  c.l.post({
    id: randomUUID(),
    kind: "receipt",
    store: c.store.id,
    lines: [{ product: c.tea.id, qty: 10000 }],
  });
};

describe("Workflow definition", () => {
  const valid = {
    name: "Ежедневный отчёт",
    trigger: { kind: "daily", time: "09:30" },
    steps: [notify()],
  };
  it("fills defaults and keeps a valid definition", () => {
    const def = workflowDef.parse(valid);
    expect(def.enabled).toBe(false);
    expect(def.trigger).toEqual({
      kind: "daily",
      time: "09:30",
      weekdays: [0, 1, 2, 3, 4, 5, 6],
    });
    expect(def.steps[0]).toMatchObject({
      retries: 0,
      retryDelaySec: 60,
      level: "info",
    });
  });

  it("rejects unsafe or inconsistent definitions", () => {
    const bad = (over: Record<string, unknown>) =>
      expect(() => workflowDef.parse({ ...valid, ...over } as Input)).toThrow();
    bad({ steps: [] });
    bad({ steps: Array.from({ length: 31 }, () => notify()) });
    bad({ name: "   " });
    bad({ trigger: { kind: "interval", minutes: 4 } });
    bad({ trigger: { kind: "daily", time: "25:00" } });
    bad({ trigger: { kind: "daily", time: "9:30" } });
    bad({ trigger: { kind: "folder", folder: null, pattern: "../*.xlsx" } });
    bad({ trigger: { kind: "folder", folder: null, pattern: "a/b" } });
    bad({ trigger: { kind: "shell", command: "calc" } });
    bad({ steps: [step("command", { line: "del *" })] });
    // одинаковые идентификаторы шагов
    const one = notify();
    bad({ steps: [one, one] });
    // шаблон имени файла не может содержать путь
    const folder = randomUUID();
    bad({
      steps: [
        step("export", {
          what: { kind: "report", report: "stock" },
          format: "xlsx",
          folder,
          name: "../../evil",
        }),
      ],
    });
    bad({
      steps: [
        step("export", {
          what: { kind: "report", report: "stock" },
          format: "xlsx",
          folder,
          name: "a\\b",
        }),
      ],
    });
    // csv — только для стандартных отчётов
    bad({
      steps: [
        step("export", { what: { kind: "management" }, format: "csv", folder }),
      ],
    });
    // прайс: нужен запуск по файлу, анализ перед применением, анализ один
    const analyze = step("priceListAnalyze", { supplier: randomUUID() });
    bad({ steps: [analyze] });
    const folderTrigger = { kind: "folder", folder, pattern: "*.csv" };
    bad({ trigger: folderTrigger, steps: [step("priceListApply")] });
    bad({
      trigger: folderTrigger,
      steps: [analyze, step("priceListAnalyze", { supplier: randomUUID() })],
    });
    expect(() =>
      workflowDef.parse({
        ...valid,
        trigger: folderTrigger,
        steps: [analyze, step("priceListApply")],
      } as Input),
    ).not.toThrow();
  });

  it("names the broken rule by a code that the window can translate", () => {
    const codes = (input: Record<string, unknown>) => {
      const r = workflowDef.safeParse({ ...valid, ...input } as Input);
      if (r.success) return [];
      return r.error.issues.map(
        (i) => (i as { params?: { code?: string } }).params?.code,
      );
    };
    expect(codes({ steps: [step("priceListApply")] })).toEqual(["needAnalyze"]);
    const one = notify();
    expect(codes({ steps: [one, one] })).toEqual(["dupId"]);
    expect(
      codes({ enabled: true, steps: [step("backup", { folder: null })] }),
    ).toEqual(["folder"]);
    expect(
      codes({ steps: [step("priceListAnalyze", { supplier: randomUUID() })] }),
    ).toEqual(["needFolderTrigger"]);
    const folder = randomUUID();
    expect(
      codes({
        steps: [
          step("export", {
            what: { kind: "management" },
            format: "csv",
            folder,
          }),
        ],
      }),
    ).toEqual(["csv"]);
  });

  it("does not allow enabling a workflow with a folder that is not chosen", () => {
    const withFolder = (enabled: boolean, folder: string | null) =>
      workflowDef.parse({
        name: "x",
        enabled,
        trigger: { kind: "manual" },
        steps: [step("backup", { folder })],
      } as Input);
    expect(() => withFolder(true, null)).toThrow(/Выберите папку/);
    expect(() => withFolder(false, null)).not.toThrow();
    expect(() => withFolder(true, randomUUID())).not.toThrow();
    expect(() =>
      workflowDef.parse({
        name: "x",
        enabled: true,
        trigger: { kind: "folder", folder: null, pattern: "*" },
        steps: [notify()],
      } as Input),
    ).toThrow(/Выберите папку/);
  });

  it("is part of the action whitelist", () => {
    expect(Object.keys(actions)).toEqual(
      expect.arrayContaining([
        "workflowSave",
        "workflowApprove",
        "workflowFolderPick",
        "notifications",
        "automationStatus",
      ]),
    );
    // подтверждение требует явного согласия в самой схеме действия
    expect(() => actions.workflowApprove.parse({ id: randomUUID() })).toThrow();
    expect(() =>
      actions.workflowApprove.parse({ id: randomUUID(), confirm: true }),
    ).not.toThrow();
  });
});

describe("Saving workflows", () => {
  it("saves, lists and toggles a workflow", () => {
    const c = setup();
    const saved = c.engine.save(undefined, define({ name: "Мой сценарий" }));
    expect(saved).toMatchObject({
      name: "Мой сценарий",
      enabled: false,
      lastRun: null,
    });
    expect(c.engine.list().map((w) => w.name)).toEqual(["Мой сценарий"]);
    const on = c.engine.toggle(saved.id, true);
    expect(on.enabled).toBe(true);
    expect(on.def.enabled).toBe(true);
    expect(c.engine.toggle(saved.id, false).enabled).toBe(false);
    const renamed = c.engine.save(saved.id, define({ name: "Другое имя" }));
    expect(renamed.id).toBe(saved.id);
    expect(c.engine.list()).toHaveLength(1);
    expect(() => c.engine.get(randomUUID())).toThrow(/не найден/);
  });

  it("refuses references to folders, stores and suppliers that do not exist", () => {
    const c = setup();
    expect(() =>
      c.engine.save(
        undefined,
        define({ steps: [step("backup", { folder: randomUUID() })] }),
      ),
    ).toThrow(/папка не найдена/);
    expect(() =>
      c.engine.save(
        undefined,
        define({ steps: [step("purchaseDrafts", { store: randomUUID() })] }),
      ),
    ).toThrow(/точку/);
    const { row } = c.folder();
    expect(() =>
      c.engine.save(
        undefined,
        define({
          trigger: { kind: "folder", folder: row.id, pattern: "*.csv" },
          steps: [step("priceListAnalyze", { supplier: randomUUID() })],
        }),
      ),
    ).toThrow(/поставщика/);
  });

  it("enabling checks the whole workflow, so a missing folder blocks it", () => {
    const c = setup();
    const wf = c.engine.save(
      undefined,
      define({ steps: [step("backup", { folder: null })] }),
    );
    expect(() => c.engine.toggle(wf.id, true)).toThrow(/Выберите папку/);
    expect(c.engine.get(wf.id).enabled).toBe(false);
  });

  it("registers a folder once and refuses a file", () => {
    const c = setup();
    const { dir, row } = c.folder("Отчёты");
    expect(c.engine.registerFolder(dir).id).toBe(row.id);
    expect(c.engine.folders()).toHaveLength(1);
    expect(row.label).toBe("Отчёты");
    const file = path.join(dir, "a.txt");
    fs.writeFileSync(file, "x");
    expect(() => c.engine.registerFolder(file)).toThrow(/папку/);
    expect(() => c.engine.registerFolder(path.join(dir, "нет"))).toThrow();
  });

  it("deleting a workflow cancels its waiting runs but keeps the history", async () => {
    const c = setup();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    c.svc.host = { ...localHost, exec: (fn) => gate.then(fn) };
    const wf = queued(c, "Тест", "t");
    const first = c.engine.run(wf.id);
    const waiting = insertRun(c, wf, "queued");
    const approval = insertRun(c, wf, "awaiting");
    expect(c.engine.runs({ status: "active", limit: 10 })).toHaveLength(3);
    c.engine.delete(wf.id);
    expect(c.engine.detail(waiting).status).toBe("cancelled");
    expect(c.engine.detail(approval).status).toBe("cancelled");
    release();
    await c.engine.settle();
    expect(c.engine.list()).toHaveLength(0);
    // начатый запуск доходит до конца, история остаётся
    expect(c.engine.detail(first.id)).toMatchObject({
      name: "Тест",
      status: "done",
    });
  });
});

describe("Running steps", () => {
  it("runs a notification step with substitutions and logs it", async () => {
    const c = setup();
    const { wf, detail } = await runNow(
      c,
      define({
        name: "Утро",
        steps: [notify("Сценарий {workflow} за {date}, лишнее: {unknown}")],
      }),
    );
    expect(detail.status).toBe("done");
    expect(detail.log.map((e) => [e.kind, e.status])).toEqual([
      ["notify", "ok"],
    ]);
    expect(detail.finished).toBeTruthy();
    const [n] = notices(c);
    expect(n).toMatchObject({
      level: "info",
      title: "Утро",
      body: "Сценарий Утро за 2026-10-14, лишнее: {unknown}",
      read: false,
    });
    expect(c.engine.list()[0].lastRun).toMatchObject({
      id: detail.id,
      status: "done",
    });
    expect(wf.name).toBe("Утро");
  });

  it("writes report files without overwriting earlier ones", async () => {
    const c = setup();
    lowStock(c);
    const { dir, row } = c.folder();
    const def = define({
      steps: [
        step("export", {
          what: { kind: "report", report: "stock" },
          format: "xlsx",
          folder: row.id,
          name: "остатки-{date}",
        }),
        step("export", {
          what: { kind: "report", report: "stock" },
          format: "csv",
          folder: row.id,
          name: "остатки-{date}",
        }),
        step("export", {
          what: { kind: "management" },
          format: "xlsx",
          folder: row.id,
          name: "{what}-{date}-{time}",
          days: 7,
        }),
        step("export", {
          what: { kind: "priceList", priceKind: "retail" },
          format: "xlsx",
          folder: row.id,
          name: "{what}",
        }),
      ],
    });
    const wf = c.engine.save(undefined, def);
    for (let i = 0; i < 2; i++) {
      c.engine.run(wf.id);
      await c.engine.settle();
    }
    expect(fs.readdirSync(dir).sort()).toEqual(
      [
        "management-2026-10-14-1000.xlsx",
        "management-2026-10-14-1000 (2).xlsx",
        "pricelist.xlsx",
        "pricelist (2).xlsx",
        "остатки-2026-10-14.csv",
        "остатки-2026-10-14 (2).csv",
        "остатки-2026-10-14.xlsx",
        "остатки-2026-10-14 (2).xlsx",
      ].sort(),
    );
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(path.join(dir, "остатки-2026-10-14.xlsx"));
    const values: unknown[] = [];
    book.worksheets[0].eachRow((r) => values.push(...(r.values as unknown[])));
    expect(values).toContain("T-1");
    expect(
      fs.readFileSync(path.join(dir, "остатки-2026-10-14.csv"), "utf8"),
    ).toContain("T-1");
    const last = c.engine.runs({ limit: 1 })[0];
    expect(c.engine.detail(last.id).log.map((e) => e.status)).toEqual([
      "ok",
      "ok",
      "ok",
      "ok",
    ]);
  });

  it("prints PDF files through the host and fails clearly without one", async () => {
    const c = setup();
    const { dir, row } = c.folder();
    const def = define({
      steps: [
        step("export", {
          what: { kind: "management" },
          format: "pdf",
          folder: row.id,
          name: "отчёт",
        }),
      ],
    });
    const without = await runNow(c, def);
    expect(without.detail.status).toBe("failed");
    expect(without.detail.error).toMatch(/PDF сейчас недоступна/);
    expect(fs.readdirSync(dir)).toEqual([]);
    const pages: string[] = [];
    const host: Host = {
      ...localHost,
      pdf: async (html, file) => {
        pages.push(html);
        fs.writeFileSync(file, "%PDF-test");
      },
    };
    c.svc.host = host;
    c.engine.run(without.wf.id);
    await c.engine.settle();
    expect(fs.readdirSync(dir)).toEqual(["отчёт.pdf"]);
    expect(pages[0]).toContain("<!doctype html>");
    expect(pages[0]).toContain("Отчёт руководству");
  });

  it("copies the database into a new file", async () => {
    const c = setup();
    const { dir, row } = c.folder();
    const { detail } = await runNow(
      c,
      define({ steps: [step("backup", { folder: row.id })] }),
    );
    expect(detail.status).toBe("done");
    // копия — один файл: рядом не остаётся «-wal» и «-shm»
    const files = fs.readdirSync(dir);
    expect(files).toHaveLength(1);
    const [file] = files;
    expect(file).toMatch(/^StoreFlow-backup-2026-10-14-100000\.sqlite$/);
    expect(() => Database.verify(path.join(dir, file))).not.toThrow();
    expect(detail.log[0].message).toContain(file);
    // и после восстановления из такой копии база открывается и работает как обычно
    const restored = new Database(path.join(dir, file));
    expect(
      restored.one<{ n: number }>("SELECT COUNT(*) n FROM products")!.n,
    ).toBe(1);
    restored.db.close();
  });

  it("stops quietly when a condition is not met and goes on when it is", async () => {
    const c = setup();
    lowStock(c); // чай в наличии, запаса хватает
    const def = define({
      steps: [
        step("condition", { metric: "lowStockCount", op: ">", value: 0 }),
        notify("Есть низкие остатки: {lowStockCount}"),
      ],
    });
    const stopped = await runNow(c, def);
    expect(stopped.detail.status).toBe("skipped");
    expect(stopped.detail.log.map((e) => e.status)).toEqual(["skipped"]);
    expect(stopped.detail.log[0].message).toContain("Условие не выполнено");
    expect(notices(c)).toHaveLength(0);
    // появился товар без остатка → условие выполнено
    c.l.saveProduct({ sku: "C-1", name: "Кофе", cost: 100, price: 200 });
    c.engine.run(stopped.wf.id);
    await c.engine.settle();
    const next = c.engine.runs({ limit: 1 })[0];
    expect(next.status).toBe("done");
    expect(c.engine.detail(next.id).log.map((e) => e.status)).toEqual([
      "ok",
      "ok",
    ]);
    expect(notices(c)).toHaveLength(1);
  });

  it("creates order drafts from the plan once and does not repeat them", async () => {
    const c = setup();
    // Purchasing uses the system clock, independently of the scheduler clock.
    // Keep its rolling-window fixture relative to that clock after 2026-10-23.
    const purchaseNow = Date.now();
    const ago = (days: number) =>
      new Date(purchaseNow - days * 86_400_000).toISOString();
    c.l.post({
      id: randomUUID(),
      kind: "receipt",
      store: c.store.id,
      created: ago(25),
      lines: [{ product: c.tea.id, qty: 40000 }],
    });
    for (const [days, qty] of [
      [20, 20000],
      [10, 10000],
      [3, 8000],
    ])
      c.l.post({
        id: randomUUID(),
        kind: "sale",
        store: c.store.id,
        created: ago(days),
        lines: [{ product: c.tea.id, qty }],
      });
    const def = define({
      name: "Закупка",
      steps: [
        step("purchaseDrafts", { store: c.store.id }),
        step("condition", { metric: "draftCount", op: ">", value: 0 }),
        notify("Черновики: {draftNumbers}"),
      ],
    });
    const first = await runNow(c, def);
    expect(first.detail.status).toBe("done");
    const orders = c.svc.db.all<{
      number: string;
      status: string;
      note: string;
    }>("SELECT number,status,note FROM purchase_orders");
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({
      status: "draft",
      note: "Создано сценарием «Закупка»",
    });
    expect(notices(c)[0].body).toBe(`Черновики: ${orders[0].number}`);
    // повторный запуск: у поставщика уже есть черновик — нового нет, условие останавливает сценарий
    c.engine.run(first.wf.id);
    await c.engine.settle();
    const second = c.engine.detail(c.engine.runs({ limit: 1 })[0].id);
    expect(second.status).toBe("skipped");
    expect(second.log[0].message).toContain("Пропущено поставщиков: 1");
    expect(c.svc.db.all("SELECT id FROM purchase_orders")).toHaveLength(1);
  });
});

describe("Retries and failures", () => {
  /** Папка, которой потом не стало: шаг падает, пока её не вернут. */
  function brokenBackup(c: Ctx, retries: number) {
    const { dir, row } = c.folder();
    fs.rmSync(dir, { recursive: true });
    const wf = c.engine.save(
      undefined,
      define({
        steps: [step("backup", { folder: row.id, retries, retryDelaySec: 30 })],
      }),
    );
    return { dir, wf };
  }

  it("repeats a failing step after the delay and then succeeds", async () => {
    const c = setup();
    const { dir, wf } = brokenBackup(c, 2);
    const run = c.engine.run(wf.id);
    await c.engine.settle();
    let d = c.engine.detail(run.id);
    expect(d.status).toBe("queued");
    expect(d.log.map((e) => e.status)).toEqual(["retry"]);
    expect(d.log[0].message).toContain("Папка недоступна");
    expect(d.log[0].message).toContain("Повтор 1 из 2 через 30 с");
    // раньше срока ничего не происходит
    await tick(c, 29 * SECOND);
    expect(c.engine.detail(run.id).status).toBe("queued");
    // папку вернули — второй заход проходит
    fs.mkdirSync(dir, { recursive: true });
    await tick(c, 2 * SECOND);
    d = c.engine.detail(run.id);
    expect(d.status).toBe("done");
    expect(d.log.map((e) => e.status)).toEqual(["retry", "ok"]);
    expect(d.log[1].attempt).toBe(1);
    expect(fs.readdirSync(dir)).toHaveLength(1);
    expect(notices(c)).toHaveLength(0);
  });

  it("fails after the last attempt and tells the user", async () => {
    const c = setup();
    const { wf } = brokenBackup(c, 1);
    const run = c.engine.run(wf.id);
    await c.engine.settle();
    await tick(c, 31 * SECOND);
    const d = c.engine.detail(run.id);
    expect(d.status).toBe("failed");
    expect(d.log.map((e) => e.status)).toEqual(["retry", "failed"]);
    expect(d.error).toContain("Папка недоступна");
    expect(d.finished).toBeTruthy();
    expect(notices(c)[0]).toMatchObject({
      level: "error",
      title: "Сценарий «Тест» не выполнен",
    });
    expect(notices(c)[0].run).toBe(run.id);
  });

  it("fails at once without retries and does not block the next run", async () => {
    const c = setup();
    const { wf } = brokenBackup(c, 0);
    const bad = c.engine.run(wf.id);
    await c.engine.settle();
    expect(c.engine.detail(bad.id).status).toBe("failed");
    const ok = await runNow(c, define({ name: "Следующий" }));
    expect(ok.detail.status).toBe("done");
  });

  it("is not blocked by a run that waits for its retry", async () => {
    const c = setup();
    const { wf } = brokenBackup(c, 3);
    const waiting = c.engine.run(wf.id);
    await c.engine.settle();
    const other = await runNow(c, define({ name: "Другой" }));
    expect(other.detail.status).toBe("done");
    expect(c.engine.detail(waiting.id).status).toBe("queued");
  });
});

describe("Queue", () => {
  it("runs one workflow at a time in the order they were queued", async () => {
    const c = setup();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    c.svc.host = { ...localHost, exec: (fn) => gate.then(fn) };
    const a = queued(c, "A", "a");
    const b = queued(c, "B", "b");
    const ra = c.engine.run(a.id);
    c.advance(1000);
    const rb = c.engine.run(b.id);
    expect(c.engine.status().active).toBe(true);
    const states = () =>
      c.engine.runs({ limit: 10 }).map((r) => [r.name, r.status]);
    expect(states()).toEqual([
      ["B", "queued"],
      ["A", "running"],
    ]);
    // пока идёт первый, вручную тот же сценарий не запустить
    expect(() => c.engine.run(a.id)).toThrow(/уже выполняется/);
    release();
    await c.engine.settle();
    expect(states()).toEqual([
      ["B", "done"],
      ["A", "done"],
    ]);
    const order = notices(c)
      .map((n) => n.body)
      .reverse();
    expect(order).toEqual(["a", "b"]);
    expect(
      c.engine.detail(ra.id).started! <= c.engine.detail(rb.id).started!,
    ).toBe(true);
    expect(c.engine.status().active).toBe(false);
  });

  it("cancels a queued run but not a running one", async () => {
    const c = setup();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    c.svc.host = { ...localHost, exec: (fn) => gate.then(fn) };
    const a = queued(c, "A", "a");
    const b = queued(c, "B", "b");
    const ra = c.engine.run(a.id);
    const rb = c.engine.run(b.id);
    expect(() => c.engine.cancel(ra.id)).toThrow(/выполняется/);
    expect(c.engine.cancel(rb.id).status).toBe("cancelled");
    expect(c.engine.detail(rb.id).log.at(-1)?.status).toBe("cancelled");
    release();
    await c.engine.settle();
    expect(c.engine.detail(ra.id).status).toBe("done");
    expect(c.engine.detail(rb.id).status).toBe("cancelled");
    expect(() => c.engine.cancel(ra.id)).toThrow(/уже завершён/);
  });

  it("filters runs by status and limits the list", async () => {
    const c = setup();
    const wf = c.engine.save(undefined, define());
    for (let i = 0; i < 3; i++) {
      c.advance(1000);
      c.engine.run(wf.id);
      await c.engine.settle();
    }
    expect(c.engine.runs({ limit: 2 })).toHaveLength(2);
    expect(c.engine.runs({ status: "done", limit: 10 })).toHaveLength(3);
    expect(c.engine.runs({ status: "failed", limit: 10 })).toHaveLength(0);
    expect(c.engine.runs({ status: "active", limit: 10 })).toHaveLength(0);
    expect(
      c.engine.runs({ limit: 10 })[0].created >=
        c.engine.runs({ limit: 10 })[2].created,
    ).toBe(true);
  });
});

describe("Schedule triggers", () => {
  it("shows schedule status for disabled, due and not yet due workflows", () => {
    const { engine, set } = setup();
    const disabled = engine.save(undefined, define({ name: "Disabled" }));
    const daily = engine.save(undefined, define({ name: "Daily", enabled: true, trigger: { kind: "daily", time: "12:30", weekdays: [3] } }));
    const interval = engine.save(undefined, define({ name: "Interval", enabled: true, trigger: { kind: "interval", minutes: 30 } }));
    const schedules = Object.fromEntries(engine.list().map((row) => [row.id, row.schedule]));
    expect(schedules[disabled.id]).toEqual({ state: "disabled" });
    expect(schedules[daily.id]).toEqual({ state: "scheduled", at: at(14, 12, 30).toISOString() });
    expect(schedules[interval.id]).toEqual({ state: "scheduled", at: at(14, 10, 30).toISOString() });
    set(at(14, 10, 30));
    expect(engine.list().find((row) => row.id === interval.id)?.schedule).toEqual({ state: "due", at: at(14, 10, 30).toISOString() });
  });
  it("runs a daily workflow at its time and not again the same day", async () => {
    const c = setup();
    const wf = c.engine.save(
      undefined,
      define({ enabled: true, trigger: { kind: "daily", time: "11:00" } }),
    );
    // включён в 10:00 — сегодняшнее время ещё впереди
    await tick(c, 30 * MINUTE);
    expect(c.engine.runs({ limit: 10 })).toHaveLength(0);
    await tick(c, 31 * MINUTE); // 11:01
    expect(c.engine.runs({ limit: 10 })).toHaveLength(1);
    expect(c.engine.runs({ limit: 10 })[0]).toMatchObject({
      trigger: "daily",
      status: "done",
    });
    await tick(c, 5 * MINUTE);
    expect(c.engine.runs({ limit: 10 })).toHaveLength(1);
    // на следующий день до 11:00 — рано, потом — запуск
    c.set(at(15, 10, 59));
    await tick(c);
    expect(c.engine.runs({ limit: 10 })).toHaveLength(1);
    await tick(c, 2 * MINUTE);
    expect(c.engine.runs({ limit: 10 })).toHaveLength(2);
    expect(c.engine.get(wf.id).lastFired).toBe(at(15, 11, 1).toISOString());
  });

  it("does not catch up for the time that passed before it was enabled, but does after a pause", async () => {
    const c = setup();
    // включили в 10:00 при расписании 09:00 — сегодня не запускаем
    const wf = c.engine.save(
      undefined,
      define({ enabled: true, trigger: { kind: "daily", time: "09:00" } }),
    );
    await tick(c, 5 * MINUTE);
    expect(c.engine.runs({ limit: 10 })).toHaveLength(0);
    // программа простояла до 09:40 следующего дня: один запуск
    c.set(at(15, 9, 40));
    await tick(c);
    expect(c.engine.runs({ limit: 10 })).toHaveLength(1);
    // не работала три дня — всё равно один запуск за сегодняшнее время
    c.set(at(19, 9, 40));
    await tick(c);
    expect(c.engine.runs({ limit: 10 })).toHaveLength(2);
    expect(wf.id).toBeTruthy();
  });

  it("honours the weekdays", async () => {
    const c = setup();
    // 14.10.2026 — среда
    c.engine.save(
      undefined,
      define({
        enabled: true,
        trigger: { kind: "daily", time: "09:00", weekdays: [1] },
      }),
    );
    c.set(at(15, 12));
    await tick(c);
    expect(c.engine.runs({ limit: 10 })).toHaveLength(0);
    c.set(at(19, 12)); // понедельник
    await tick(c);
    expect(c.engine.runs({ limit: 10 })).toHaveLength(1);
  });

  it("repeats an interval workflow every N minutes", async () => {
    const c = setup();
    c.engine.save(
      undefined,
      define({ enabled: true, trigger: { kind: "interval", minutes: 30 } }),
    );
    await tick(c, 29 * MINUTE);
    expect(c.engine.runs({ limit: 10 })).toHaveLength(0);
    await tick(c, 2 * MINUTE);
    expect(c.engine.runs({ limit: 10 })).toHaveLength(1);
    await tick(c, 20 * MINUTE);
    expect(c.engine.runs({ limit: 10 })).toHaveLength(1);
    await tick(c, 11 * MINUTE);
    expect(c.engine.runs({ limit: 10 })).toHaveLength(2);
  });

  it("does not start a scheduled run while the previous one is still waiting", async () => {
    const c = setup();
    const { dir, row } = c.folder();
    fs.rmSync(dir, { recursive: true });
    c.engine.save(
      undefined,
      define({
        enabled: true,
        trigger: { kind: "interval", minutes: 10 },
        steps: [
          step("backup", { folder: row.id, retries: 5, retryDelaySec: 3600 }),
        ],
      }),
    );
    await tick(c, 11 * MINUTE);
    expect(c.engine.runs({ limit: 10 })).toHaveLength(1);
    expect(c.engine.runs({ limit: 10 })[0].status).toBe("queued");
    await tick(c, 15 * MINUTE);
    await tick(c, 15 * MINUTE);
    expect(c.engine.runs({ limit: 10 })).toHaveLength(1);
  });

  it("does not run disabled workflows and keeps manual ones for the user only", async () => {
    const c = setup();
    c.engine.save(
      undefined,
      define({ enabled: false, trigger: { kind: "interval", minutes: 5 } }),
    );
    c.engine.save(undefined, define({ name: "Ручной", enabled: true }));
    await tick(c, 60 * MINUTE);
    expect(c.engine.runs({ limit: 10 })).toHaveLength(0);
  });

  it("restarts the count when the schedule is changed", async () => {
    const c = setup();
    const wf = c.engine.save(
      undefined,
      define({ enabled: true, trigger: { kind: "interval", minutes: 60 } }),
    );
    c.advance(50 * MINUTE);
    c.engine.save(
      wf.id,
      define({ enabled: true, trigger: { kind: "interval", minutes: 30 } }),
    );
    await tick(c, 20 * MINUTE); // 70 минут от первого включения, но 20 от изменения
    expect(c.engine.runs({ limit: 10 })).toHaveLength(0);
    await tick(c, 11 * MINUTE);
    expect(c.engine.runs({ limit: 10 })).toHaveLength(1);
  });
});

describe("Folder trigger", () => {
  const watch = (
    c: Ctx,
    pattern = "*.csv",
    steps = [notify("Файл {fileName}")],
  ) => {
    const { dir, row } = c.folder("входящие");
    const wf = c.engine.save(
      undefined,
      define({
        name: "Папка",
        enabled: true,
        trigger: { kind: "folder", folder: row.id, pattern },
        steps,
      }),
    );
    return { dir, wf };
  };
  const drop = (dir: string, name: string, content = "x") =>
    fs.writeFileSync(path.join(dir, name), content);

  it("ignores files that were already there and starts for new matching files once", async () => {
    const c = setup();
    const { dir } = c.folder("входящие");
    drop(dir, "старый.csv");
    c.engine.save(
      undefined,
      define({
        enabled: true,
        trigger: {
          kind: "folder",
          folder: c.engine.folders()[0].id,
          pattern: "*.csv",
        },
        steps: [notify("Файл {fileName}")],
      }),
    );
    await tick(c, SECOND); // первый такт запоминает то, что лежало
    expect(c.engine.runs({ limit: 10 })).toHaveLength(0);
    drop(dir, "новый.csv");
    drop(dir, "картинка.png");
    await tick(c, SECOND);
    const runs = c.engine.runs({ limit: 10 });
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      trigger: "folder",
      file: "новый.csv",
      status: "done",
    });
    expect(notices(c)[0].body).toBe("Файл новый.csv");
    await tick(c, SECOND);
    expect(c.engine.runs({ limit: 10 })).toHaveLength(1);
  });

  it("does not lose a file that appears right after the workflow is enabled", async () => {
    // Снимок «что уже лежало» берётся при сохранении, а не на ближайшем такте.
    const c = setup();
    const { dir } = watch(c);
    drop(dir, "сразу.csv"); // раньше первого такта
    await tick(c, SECOND);
    const runs = c.engine.runs({ limit: 10 });
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ file: "сразу.csv", status: "done" });
  });

  it("takes the snapshot of existing files on the first poll when the folder was unavailable", async () => {
    const c = setup();
    const { dir, row } = c.folder("сетевая");
    fs.rmSync(dir, { recursive: true });
    c.engine.save(
      undefined,
      define({
        enabled: true,
        trigger: { kind: "folder", folder: row.id, pattern: "*.csv" },
        steps: [notify("Файл {fileName}")],
      }),
    );
    fs.mkdirSync(dir);
    drop(dir, "лежал.csv"); // появился вместе с папкой: до первого успешного опроса
    await tick(c, SECOND);
    expect(c.engine.runs({ limit: 10 })).toHaveLength(0);
    drop(dir, "новый.csv");
    await tick(c, SECOND);
    expect(c.engine.runs({ limit: 10 }).map((r) => r.file)).toEqual([
      "новый.csv",
    ]);
  });

  it("does not lose a new file while the run queue is full: it starts once there is room", async () => {
    const c = setup();
    const { dir, wf } = watch(c);
    await tick(c, SECOND);
    // очередь забита (200 запусков ждут повтора, он бывает не позже чем через час): новый файл некуда поставить
    for (let i = 0; i < 200; i++) insertRun(c, wf, "queued");
    c.svc.db.run(
      "UPDATE workflow_runs SET run_after=? WHERE status='queued'",
      at(14, 10, 50).toISOString(),
    );
    drop(dir, "ждёт.csv");
    await tick(c, SECOND);
    await tick(c, SECOND);
    expect(c.engine.runs({ limit: 500 }).filter((r) => r.file === "ждёт.csv")).toHaveLength(0);
    // место освободилось: файл должен запуститься, а не считаться уже обработанным
    c.svc.db.run("DELETE FROM workflow_runs WHERE status='queued'");
    await tick(c, SECOND);
    const runs = c.engine.runs({ limit: 10 }).filter((r) => r.file === "ждёт.csv");
    expect(runs).toHaveLength(1);
    expect(runs[0].status).toBe("done");
    await tick(c, SECOND);
    expect(c.engine.runs({ limit: 10 }).filter((r) => r.file === "ждёт.csv")).toHaveLength(1);
  });
  it("starts again when a file is replaced by a different one with the same name", async () => {
    const c = setup();
    const { dir } = watch(c);
    await tick(c, SECOND);
    drop(dir, "прайс.csv", "v1");
    await tick(c, SECOND);
    expect(c.engine.runs({ limit: 10 })).toHaveLength(1);
    drop(dir, "прайс.csv", "version two is longer");
    await tick(c, SECOND);
    expect(c.engine.runs({ limit: 10 })).toHaveLength(2);
  });

  it("waits until the file stops changing", async () => {
    const c = setup();
    c.engine.stableMs = 10 * SECOND;
    const { dir } = watch(c);
    await tick(c, SECOND);
    drop(dir, "большой.csv", "часть");
    await tick(c, SECOND); // замечен
    expect(c.engine.runs({ limit: 10 })).toHaveLength(0);
    // файл ещё копируется: размер изменился — отсчёт начинается заново
    drop(dir, "большой.csv", "часть и ещё часть");
    await tick(c, 9 * SECOND);
    expect(c.engine.runs({ limit: 10 })).toHaveLength(0);
    await tick(c, 9 * SECOND);
    expect(c.engine.runs({ limit: 10 })).toHaveLength(0);
    await tick(c, 2 * SECOND);
    expect(c.engine.runs({ limit: 10 })).toHaveLength(1);
  });

  it("takes at most twenty new files at a time and warns", async () => {
    const c = setup();
    const { dir } = watch(c);
    await tick(c, SECOND);
    for (let i = 0; i < 25; i++)
      drop(dir, `f${String(i).padStart(2, "0")}.csv`);
    await tick(c, SECOND);
    expect(c.engine.runs({ limit: 100 })).toHaveLength(20);
    expect(
      notices(c).some((n) => n.title === "Слишком много новых файлов"),
    ).toBe(true);
    await tick(c, SECOND);
    expect(c.engine.runs({ limit: 100 })).toHaveLength(25);
  });

  it("warns once about an unavailable folder", async () => {
    const c = setup();
    const { dir } = watch(c);
    fs.rmSync(dir, { recursive: true });
    await tick(c, SECOND);
    await tick(c, SECOND);
    const warnings = () =>
      notices(c).filter((n) => n.title === "Папка недоступна");
    expect(warnings()).toHaveLength(1);
    await tick(c, 7 * 60 * MINUTE);
    expect(warnings()).toHaveLength(2);
  });

  it("passes only plain files and ignores sub folders", async () => {
    const c = setup();
    const { dir } = watch(c, "*");
    await tick(c, SECOND);
    fs.mkdirSync(path.join(dir, "вложенная.csv"));
    drop(dir, "файл.csv");
    await tick(c, SECOND);
    expect(c.engine.runs({ limit: 10 }).map((r) => r.file)).toEqual([
      "файл.csv",
    ]);
  });
});

describe("Price list from a folder with approval", () => {
  function shop() {
    const c = setup();
    const { dir, row } = c.folder("прайсы");
    c.svc.db.run(
      "INSERT INTO pricelist_profiles(supplier,mapping,options,updated) VALUES(?,?,?,?)",
      c.alpha.id,
      JSON.stringify(
        actions.pricelistAnalyze.shape.mapping.parse({
          code: "Код",
          name: "Название",
          price: "Цена",
        }),
      ),
      JSON.stringify(actions.pricelistAnalyze.shape.options.parse({})),
      c.now().toISOString(),
    );
    c.l.saveProductSupplier({
      product: c.tea.id,
      supplier: c.alpha.id,
      code: "A-TEA",
      price: 1000,
      moq: 0,
      pack: 0,
      leadDays: 0,
      note: "",
      primary: true,
    });
    const wf = c.engine.save(
      undefined,
      define({
        name: "Прайс Альфы",
        enabled: true,
        trigger: { kind: "folder", folder: row.id, pattern: "*.csv" },
        steps: [
          step("priceListAnalyze", { supplier: c.alpha.id }),
          step("condition", { metric: "changes", op: ">", value: 0 }),
          step("priceListApply"),
          notify("Применено цен: {appliedPrices}"),
        ],
      }),
    );
    const price = () =>
      c.svc.db.one<{ price: number }>(
        "SELECT price FROM product_suppliers WHERE product=? AND supplier=?",
        c.tea.id,
        c.alpha.id,
      )!.price;
    return { c, dir, wf, price };
  }
  const csv = (dir: string, name: string, price: string) =>
    fs.writeFileSync(
      path.join(dir, name),
      `Код;Название;Цена\nA-TEA;Чай;${price}\n`,
      "utf8",
    );

  it("analyses a new file, waits for approval and applies the prices after it", async () => {
    const { c, dir, wf, price } = shop();
    await tick(c, SECOND);
    csv(dir, "прайс.csv", "11,00");
    await tick(c, SECOND);
    const run = c.engine.runs({ limit: 1 })[0];
    expect(run.status).toBe("awaiting");
    expect(run.approval?.title).toBe("Применить прайс-лист поставщика");
    expect(run.approval?.lines).toEqual(
      expect.arrayContaining([
        "Поставщик: Альфа",
        "Файл: прайс.csv",
        "Изменений цен: 1",
      ]),
    );
    expect(c.engine.status()).toMatchObject({ pending: 1, active: false });
    expect(notices(c)[0]).toMatchObject({
      level: "warn",
      title: "Сценарий «Прайс Альфы» ждёт подтверждения",
    });
    // до подтверждения цены не тронуты
    expect(price()).toBe(1000);
    const detail = c.engine.detail(run.id);
    expect(detail.log.map((e) => e.status)).toEqual(["ok", "ok", "awaiting"]);
    c.engine.approve(run.id);
    await c.engine.settle();
    expect(price()).toBe(1100);
    const done = c.engine.detail(run.id);
    expect(done.status).toBe("done");
    expect(done.log.map((e) => e.status)).toEqual([
      "ok",
      "ok",
      "awaiting",
      "approved",
      "ok",
      "ok",
    ]);
    expect(notices(c)[0].body).toBe("Применено цен: 1");
    expect(c.engine.status().pending).toBe(0);
    expect(c.svc.db.all("SELECT id FROM pricelist_runs")).toHaveLength(1);
    expect(wf.id).toBeTruthy();
  });

  it("does nothing when the price list brings no changes", async () => {
    const { c, dir, price } = shop();
    await tick(c, SECOND);
    csv(dir, "тот же.csv", "10,00");
    await tick(c, SECOND);
    const run = c.engine.runs({ limit: 1 })[0];
    expect(run.status).toBe("skipped");
    expect(price()).toBe(1000);
    expect(c.engine.status().pending).toBe(0);
  });

  it("rejecting leaves the prices as they were and closes the run", async () => {
    const { c, dir, price } = shop();
    await tick(c, SECOND);
    csv(dir, "прайс.csv", "12,00");
    await tick(c, SECOND);
    const run = c.engine.runs({ limit: 1 })[0];
    expect(c.engine.reject(run.id).status).toBe("cancelled");
    expect(price()).toBe(1000);
    expect(c.engine.detail(run.id).log.at(-1)).toMatchObject({
      status: "rejected",
      message: "Отклонено пользователем",
    });
    expect(() => c.engine.approve(run.id)).toThrow(/не ждёт/);
    expect(() => c.engine.reject(run.id)).toThrow(/не ждёт/);
    expect(c.svc.db.all("SELECT id FROM pricelist_runs")).toHaveLength(0);
  });

  it("does not hold up other runs while it waits for approval", async () => {
    const { c, dir } = shop();
    await tick(c, SECOND);
    csv(dir, "a.csv", "11,00");
    await tick(c, SECOND);
    expect(c.engine.runs({ status: "awaiting", limit: 10 })).toHaveLength(1);
    const other = await runNow(c, define({ name: "Другой" }));
    expect(other.detail.status).toBe("done");
  });

  it("cancels a waiting run when its approval is not given for a week", async () => {
    const { c, dir } = shop();
    await tick(c, SECOND);
    csv(dir, "прайс.csv", "11,00");
    await tick(c, SECOND);
    await tick(c, 6 * 86_400_000);
    expect(c.engine.runs({ limit: 1 })[0].status).toBe("awaiting");
    await tick(c, 2 * 86_400_000);
    const run = c.engine.runs({ limit: 1 })[0];
    expect(run.status).toBe("cancelled");
    expect(c.engine.detail(run.id).log.at(-1)?.message).toBe(
      "Подтверждение не получено за 7 дн.",
    );
  });

  it("fails clearly when the supplier has no saved column mapping", async () => {
    const c = setup();
    const { dir, row } = c.folder();
    c.engine.save(
      undefined,
      define({
        enabled: true,
        trigger: { kind: "folder", folder: row.id, pattern: "*.csv" },
        steps: [step("priceListAnalyze", { supplier: c.alpha.id })],
      }),
    );
    await tick(c, SECOND);
    csv(dir, "прайс.csv", "11,00");
    await tick(c, SECOND);
    const run = c.engine.runs({ limit: 1 })[0];
    expect(run.status).toBe("failed");
    expect(run.error).toContain("сопоставления столбцов");
  });

  it("refuses to apply a price list when started by hand without a file", async () => {
    const { c, wf } = shop();
    c.engine.run(wf.id);
    await c.engine.settle();
    const run = c.engine.runs({ limit: 1 })[0];
    expect(run.status).toBe("failed");
    expect(run.error).toContain("Нет файла");
  });
});

describe("Restart", () => {
  it("marks interrupted runs as failed, keeps the queue and drops approvals that lost their session", async () => {
    const dir = tmp("sf-restart-");
    const first = setup(dir);
    const wf = first.engine.save(undefined, define({ name: "Сценарий" }));
    const insert = (status: string, context = "{}") =>
      insertRun(first, wf, status, context);
    const running = insert("running");
    const waiting = insert("queued");
    const withSession = insert(
      "awaiting",
      JSON.stringify({ priceListId: randomUUID() }),
    );
    const plain = insert("awaiting");
    first.svc.db.close();
    services.pop();
    const second = setup(dir, false);
    const state = (id: string) => second.engine.detail(id);
    expect(state(running)).toMatchObject({
      status: "failed",
      error: "Выполнение прервано закрытием программы",
    });
    expect(state(waiting).status).toBe("queued");
    expect(state(withSession).status).toBe("failed");
    expect(state(withSession).error).toContain("запустите сценарий снова");
    expect(state(plain).status).toBe("awaiting");
  });
});

describe("Demonstration database", () => {
  it("does not run workflows there and drops the old engine on a switch", async () => {
    const c = setup();
    c.engine.save(
      undefined,
      define({ enabled: true, trigger: { kind: "interval", minutes: 5 } }),
    );
    const old = c.engine;
    await c.svc.execute("demo", { enabled: true });
    expect(c.svc.workflow).not.toBe(old);
    expect(c.svc.workflow.status().demo).toBe(true);
    c.svc.workflow.clock = () => at(14, 12);
    c.svc.workflow.tick();
    await c.svc.workflow.settle();
    expect(c.svc.workflow.runs({ limit: 10 })).toHaveLength(0);
    // рабочая база по-прежнему хранит свой сценарий, демо — пустая
    expect(c.svc.workflow.list()).toHaveLength(0);
    await c.svc.execute("demo", { enabled: false });
    expect(c.svc.workflow.list().map((w) => w.name)).toEqual(["Тест"]);
    // отключённый движок ничего не запускает
    old.clock = () => at(14, 13);
    old.tick();
    await old.settle();
    expect(old.runs({ limit: 10 })).toHaveLength(0);
  });
});

describe("Transfer between computers", () => {
  it("exports without paths and imports as a disabled copy that needs folders", () => {
    const c = setup();
    const { row } = c.folder("отчёты");
    const wf = c.engine.save(
      undefined,
      define({
        name: "Экспорт",
        enabled: true,
        trigger: { kind: "folder", folder: row.id, pattern: "*.csv" },
        steps: [
          step("export", {
            what: { kind: "report", report: "stock" },
            format: "xlsx",
            folder: row.id,
          }),
          notify(),
        ],
      }),
    );
    const file = c.engine.exportFile(wf.id);
    const text = JSON.stringify(file);
    expect(text).not.toContain(row.id);
    expect(text).not.toContain(path.dirname(row.path));
    expect(file.workflow.enabled).toBe(false);
    expect(file.folderLabels.trigger).toBe("отчёты");
    expect(Object.values(file.folderLabels)).toEqual(["отчёты", "отчёты"]);
    // файл проходит собственную схему
    expect(() => workflowFile.parse(JSON.parse(text))).not.toThrow();
    const copy = c.engine.importFile(JSON.parse(text));
    expect(copy.id).not.toBe(wf.id);
    expect(copy.enabled).toBe(false);
    expect(copy.def.trigger).toMatchObject({ kind: "folder", folder: null });
    expect(copy.def.steps[0]).toMatchObject({ kind: "export", folder: null });
    expect(copy.def.steps[0].id).not.toBe(wf.def.steps[0].id);
    expect(() => c.engine.toggle(copy.id, true)).toThrow(/Выберите папку/);
  });

  it("rejects damaged files and references to another database", () => {
    const c = setup();
    expect(() => c.engine.importFile({})).toThrow();
    expect(() =>
      c.engine.importFile({ format: "other", version: 1 }),
    ).toThrow();
    expect(() =>
      c.engine.importFile({
        format: "storeflow-workflow",
        version: 1,
        workflow: {
          name: "x",
          trigger: { kind: "manual" },
          steps: [{ id: randomUUID(), kind: "rm" }],
        },
      }),
    ).toThrow();
    const foreign = {
      format: "storeflow-workflow",
      version: 1,
      workflow: define({
        steps: [step("purchaseDrafts", { store: randomUUID() })],
      }),
    };
    expect(() => c.engine.importFile(foreign)).toThrow(/точка/);
  });
});

describe("Notifications", () => {
  it("lists, counts and marks them as read", () => {
    const c = setup();
    c.engine.notify("info", "Первое", "а");
    c.advance(1000);
    c.engine.notify("warn", "Второе", "б");
    c.advance(1000);
    c.engine.notify("error", "Третье", "в");
    const all = (unreadOnly = false): NotificationRow[] =>
      c.engine.notifications({ unreadOnly, limit: 50 });
    expect(all().map((n) => n.title)).toEqual(["Третье", "Второе", "Первое"]);
    expect(c.engine.status().unread).toBe(3);
    c.engine.markRead([all()[0].id]);
    expect(c.engine.status().unread).toBe(2);
    expect(all(true).map((n) => n.title)).toEqual(["Второе", "Первое"]);
    c.engine.markRead();
    expect(c.engine.status().unread).toBe(0);
    expect(all(true)).toHaveLength(0);
    expect(
      c.engine.notifications({ unreadOnly: false, limit: 2 }),
    ).toHaveLength(2);
  });

  it("tells the window about runs and notifications", async () => {
    const c = setup();
    const events: string[] = [];
    c.svc.host = {
      ...localHost,
      event: (e) =>
        events.push(
          e.type === "notify" ? `notify:${e.level}:${e.title}` : e.type,
        ),
    };
    await runNow(c, define({ name: "Событие", steps: [notify("Привет")] }));
    expect(events).toContain("automation");
    expect(events).toContain("notify:info:Событие");
  });
});

describe("External services", () => {
  const sendStep = (over: Record<string, unknown> = {}) =>
    step("send", {
      channel: "telegram",
      message: "Файл {fileName}, сценарий {workflow}",
      ...over,
    });

  it("sends the message through the host with the workflow name as the title", async () => {
    const c = setup();
    const sent: unknown[] = [];
    c.svc.host = {
      ...localHost,
      send: async (channel, message) => {
        sent.push({ channel, message });
        return { ok: true, message: "ок" };
      },
    };
    const { detail } = await runNow(
      c,
      define({
        name: "Отправка",
        steps: [sendStep({ level: "warn" }), sendStep({ channel: "webhook" })],
      }),
    );
    expect(detail.status).toBe("done");
    expect(sent).toEqual([
      {
        channel: "telegram",
        message: {
          level: "warn",
          title: "Отправка",
          body: "Файл {fileName}, сценарий Отправка",
        },
      },
      {
        channel: "webhook",
        message: {
          level: "info",
          title: "Отправка",
          body: "Файл {fileName}, сценарий Отправка",
        },
      },
    ]);
    expect(detail.log[0].message).toBe(
      "Отправлено во внешний сервис: Telegram",
    );
    expect(detail.log[1].message).toBe(
      "Отправлено во внешний сервис: Webhook",
    );
  });

  it("fails the step with the reason from the service and retries it", async () => {
    const c = setup();
    let calls = 0;
    c.svc.host = {
      ...localHost,
      send: async () => {
        calls++;
        return calls < 2
          ? { ok: false, message: "Сервер отклонил токен или доступ" }
          : { ok: true, message: "ок" };
      },
    };
    const wf = c.engine.save(
      undefined,
      define({ steps: [sendStep({ retries: 1, retryDelaySec: 5 })] }),
    );
    const run = c.engine.run(wf.id);
    await c.engine.settle();
    expect(c.engine.detail(run.id).status).toBe("queued");
    expect(c.engine.detail(run.id).log[0].message).toContain(
      "Сервер отклонил токен или доступ",
    );
    await tick(c, 6 * SECOND);
    expect(c.engine.detail(run.id).status).toBe("done");
    expect(calls).toBe(2);
    // без повторов ошибка завершает запуск и сообщает о себе
    c.svc.host = {
      ...localHost,
      send: async () => ({ ok: false, message: "Токен бота не задан" }),
    };
    const failed = await runNow(c, define({ name: "Без повторов", steps: [sendStep()] }));
    expect(failed.detail.status).toBe("failed");
    expect(failed.detail.error).toBe("Токен бота не задан");
  });

  it("explains when sending is not available at all", async () => {
    const c = setup();
    const { detail } = await runNow(c, define({ steps: [sendStep()] }));
    expect(detail.status).toBe("failed");
    expect(detail.error).toBe("Отправка во внешние сервисы сейчас недоступна");
  });

  it("copies every notification to the mirror, once and with the same text", async () => {
    const c = setup();
    const copies: unknown[] = [];
    c.svc.host = { ...localHost, mirror: (m) => copies.push(m) };
    await runNow(c, define({ name: "Копия", steps: [notify("Привет")] }));
    expect(copies).toEqual([
      { level: "info", title: "Копия", body: "Привет" },
    ]);
    // ошибка сценария тоже становится уведомлением и тоже копируется
    copies.length = 0;
    await runNow(
      c,
      define({ name: "Сломан", steps: [sendStep()] }),
    );
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({
      level: "error",
      title: "Сценарий «Сломан» не выполнен",
    });
  });

  it("validates the step definition", () => {
    const parse = (over: Record<string, unknown>) =>
      workflowDef.safeParse({
        name: "Т",
        enabled: false,
        trigger: { kind: "manual" },
        steps: [{ id: randomUUID(), kind: "send", message: "м", channel: "telegram", ...over }],
      });
    expect(parse({}).success).toBe(true);
    expect(parse({ channel: "email" }).success).toBe(false);
    expect(parse({ message: "" }).success).toBe(false);
    expect(parse({ message: "я".repeat(1001) }).success).toBe(false);
    expect(parse({ level: "debug" }).success).toBe(false);
  });
});

describe("Cleaning old records", () => {
  it("removes old finished runs beyond the newest two hundred", async () => {
    const c = setup();
    const wf = c.engine.save(undefined, define());
    const old = new Date(2026, 5, 1).toISOString();
    for (let i = 0; i < 210; i++)
      c.svc.db.run(
        "INSERT INTO workflow_runs(id,workflow,name,trigger_kind,created,finished,status,step,attempt,def,context,approved,log,error) VALUES(?,?,?,?,?,?,?,0,0,?,'{}','[]','[]','')",
        randomUUID(),
        wf.id,
        "Старый",
        "manual",
        new Date(2026, 5, 1, 0, 0, i).toISOString(),
        old,
        "done",
        JSON.stringify(wf.def),
      );
    c.set(at(14, 12));
    await tick(c);
    expect(
      c.svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM workflow_runs")!.n,
    ).toBe(200);
    // свежие запуски не трогаются
    const fresh = await runNow(c, define({ name: "Свежий" }));
    c.set(at(14, 14));
    await tick(c);
    expect(c.engine.detail(fresh.detail.id).status).toBe("done");
  });
});

describe("Migration", () => {
  it("creates the automation tables on a fresh database", () => {
    const c = setup();
    const names = c.svc.db
      .all<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('workflows','workflow_runs','workflow_folders','workflow_files','notifications')",
      )
      .map((r) => r.name)
      .sort();
    expect(names).toEqual([
      "notifications",
      "workflow_files",
      "workflow_folders",
      "workflow_runs",
      "workflows",
    ]);
    expect(() =>
      c.svc.db.run(
        "INSERT INTO workflow_runs(id,workflow,name,trigger_kind,created,status,def) VALUES('x','x','x','shell','x','queued','{}')",
      ),
    ).toThrow();
    expect(() =>
      c.svc.db.run(
        "INSERT INTO workflow_runs(id,workflow,name,trigger_kind,created,status,def) VALUES('y','x','x','manual','x','paused','{}')",
      ),
    ).toThrow();
  });
});
