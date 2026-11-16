import { afterEach, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Service } from "../src/core/service";
import { autoMapping } from "../src/core/excel";
import { workflowDef } from "../src/shared/workflow";
import type { ExternalMessage } from "../src/shared/integrations";

// Импорт из Excel держит открытой одну транзакцию и между частями отдаёт управление (прогресс, кнопка «Отмена»).
// Такт автоматизации worker вызывает по таймеру, вне общей очереди действий, — то есть и в этих паузах.
// Записи автоматизации не должны попадать в транзакцию импорта: при отмене импорта они откатились бы вместе с ним.
let svc: Service;
let dir = "";
afterEach(() => {
  if (!dir) return;
  svc.workflow.dispose();
  svc.db.close();
  fs.rmSync(dir, { recursive: true, force: true });
  dir = "";
});

/** Очередь действий, как в worker.ts: всё, что пришло из окна, выполняется по одному. */
function workerQueue() {
  let queue: Promise<unknown> = Promise.resolve();
  return <T>(fn: () => Promise<T> | T): Promise<T> => {
    const result = queue.then(fn);
    queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
}

async function setup() {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-wf-isolation-"));
  svc = new Service(dir);
  const mirrored: ExternalMessage[] = [];
  const exec = workerQueue();
  svc.host = { exec, event: () => {}, mirror: (m) => mirrored.push(m) };
  svc.workflow.stableMs = 0;
  const watched = path.join(dir, "входящие");
  fs.mkdirSync(watched);
  const folder = svc.workflow.registerFolder(watched);
  svc.workflow.save(
    undefined,
    workflowDef.parse({
      name: "Папка",
      enabled: true,
      trigger: { kind: "folder", folder: folder.id, pattern: "*.csv" },
      steps: [{ id: randomUUID(), kind: "notify", message: "Файл {fileName}" }],
    }),
  );
  const book = path.join(dir, "каталог.xlsx");
  await svc.excel.write(
    book,
    ["SKU", "Название"],
    Array.from({ length: 600 }, (_, i) => ["C" + i, "Товар " + i]),
  );
  const preview = await svc.excel.open(book);
  const input = {
    file: book,
    token: preview.token,
    sheet: preview.sheets[0].name,
    mapping: autoMapping(preview.sheets[0].headers),
    policy: "create" as const,
    mode: "catalog" as const,
    id: randomUUID(),
  };
  return { exec, watched, mirrored, input };
}

it("a folder workflow that fires during a cancelled Excel import is not rolled back with it and does not run twice", async () => {
  const { exec, watched, mirrored, input } = await setup();
  fs.writeFileSync(path.join(watched, "новый.csv"), "x");
  svc.excel.progress = (phase, completed) => {
    if (phase !== "import") return;
    // таймер автоматизации срабатывает в паузе импорта (до неё — 250 строк уже внутри транзакции)
    if (completed === 250) setImmediate(() => svc.workflow.tick());
    if (completed === 500) svc.excel.cancelled = true;
  };
  await expect(exec(() => svc.excel.commitAsync(input))).rejects.toThrow("отменена");
  await svc.workflow.settle();
  // импорт откатился целиком
  expect(svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM products")!.n).toBe(0);
  // следующие такты таймера
  svc.workflow.tick();
  await svc.workflow.settle();
  svc.workflow.tick();
  await svc.workflow.settle();
  const runs = svc.workflow.runs({ limit: 10 }).filter((r) => r.file === "новый.csv");
  expect(runs).toHaveLength(1);
  expect(runs[0].status).toBe("done");
  // копия уведомления во внешние сервисы (Telegram) ушла один раз, а не дважды
  expect(mirrored.filter((m) => m.body === "Файл новый.csv")).toHaveLength(1);
  expect(
    svc.workflow.notifications({ unreadOnly: false, limit: 10 }).filter((n) => n.body === "Файл новый.csv"),
  ).toHaveLength(1);
});

it("a warning sent out during a cancelled import is also kept in the notification journal", async () => {
  const { exec, watched, mirrored, input } = await setup();
  fs.rmSync(watched, { recursive: true }); // папка сценария пропала: такт предупредит (не чаще раза в 6 часов)
  svc.excel.progress = (phase, completed) => {
    if (phase !== "import") return;
    if (completed === 250) setImmediate(() => svc.workflow.tick());
    if (completed === 500) svc.excel.cancelled = true;
  };
  await expect(exec(() => svc.excel.commitAsync(input))).rejects.toThrow("отменена");
  svc.workflow.tick();
  await svc.workflow.settle();
  const journal = svc.workflow.notifications({ unreadOnly: false, limit: 10 }).filter((n) => n.level === "warn");
  expect(journal.length).toBe(1);
  expect(mirrored.filter((m) => m.level === "warn")).toHaveLength(journal.length);
});

it("a run whose queued step finishes right before an import starts records its result after the import, not inside it", async () => {
  const { exec, mirrored, input } = await setup();
  const out = path.join(dir, "копии");
  fs.mkdirSync(out);
  const folder = svc.workflow.registerFolder(out);
  const wf = svc.workflow.save(
    undefined,
    workflowDef.parse({
      name: "Копия",
      enabled: false,
      trigger: { kind: "manual" },
      steps: [
        { id: randomUUID(), kind: "backup", folder: folder.id },
        { id: randomUUID(), kind: "notify", message: "Копия готова" },
      ],
    }),
  );
  svc.excel.progress = (phase, completed) => {
    if (phase === "import" && completed === 500) svc.excel.cancelled = true;
  };
  // запуск вручную ставит шаг «резервная копия» в общую очередь; импорт пользователь начинает следом
  await exec(() => svc.workflow.run(wf.id));
  await expect(exec(() => svc.excel.commitAsync(input))).rejects.toThrow("отменена");
  await svc.workflow.settle();
  const run = svc.workflow.runs({ limit: 10 }).find((r) => r.workflow === wf.id)!;
  expect(run.status).toBe("done");
  expect(svc.workflow.detail(run.id).log.map((l) => l.status)).toEqual(["ok", "ok"]);
  expect(
    svc.workflow.notifications({ unreadOnly: false, limit: 10 }).filter((n) => n.body === "Копия готова"),
  ).toHaveLength(1);
  expect(mirrored.filter((m) => m.body === "Копия готова")).toHaveLength(1);
});

it("automation writes made during a successful import are kept, and the import itself is complete", async () => {
  const { exec, watched, input } = await setup();
  fs.writeFileSync(path.join(watched, "новый.csv"), "x");
  svc.excel.progress = (phase, completed) => {
    if (phase === "import" && completed === 250) setImmediate(() => svc.workflow.tick());
  };
  await expect(exec(() => svc.excel.commitAsync(input))).resolves.toContain("600");
  await svc.workflow.settle();
  svc.workflow.tick();
  await svc.workflow.settle();
  expect(svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM products")!.n).toBe(600);
  expect(svc.workflow.runs({ limit: 10 }).filter((r) => r.file === "новый.csv")).toHaveLength(1);
});
