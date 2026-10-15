import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Service } from "../src/core/service";

// Восстановление из копии приносит сценарии, расписания и записи о папках, но не согласие
// пользователя на этом компьютере: всё выключается, а папки нужно выбрать заново.
const dirs: string[] = [];
const services: Service[] = [];
const temp = () => {
  const dir = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "sf-wf-restore-")),
  );
  dirs.push(dir);
  return dir;
};
const service = (dir: string) => {
  const svc = new Service(dir);
  services.push(svc);
  return svc;
};
afterEach(() => {
  for (const s of services.splice(0)) {
    s.workflow.dispose();
    try {
      s.db.close();
    } catch {
      /* уже закрыта */
    }
  }
  for (const d of dirs.splice(0))
    fs.rmSync(d, { recursive: true, force: true });
});
const backupJob = (folder: string, enabled: boolean) => ({
  name: "Резервная копия",
  enabled,
  trigger: { kind: "interval" as const, minutes: 5 },
  steps: [
    {
      id: randomUUID(),
      kind: "backup" as const,
      folder,
      retries: 0,
      retryDelaySec: 60,
    },
  ],
});

describe("Workflows after restoring a database copy", () => {
  it("turns workflows off, cancels queued runs and tells the user", async () => {
    const root = temp();
    const out = path.join(root, "out");
    fs.mkdirSync(out);
    const source = service(path.join(root, "source"));
    const folder = source.workflow.registerFolder(out);
    const job = source.workflow.save(undefined, backupJob(folder.id, true));
    source.workflow.run(job.id); // стоит в очереди или уже идёт
    await source.workflow.settle();
    const written = fs.readdirSync(out); // копия самого исходного сервиса
    const copy = path.join(root, "copy.sqlite");
    await source.db.backupTo(copy);

    const target = service(path.join(root, "target"));
    await target.restore(copy);
    const [restored] = target.workflow.list();
    expect(restored.enabled).toBe(false);
    expect(target.workflow.status().pending).toBe(0);
    expect(
      target.workflow
        .notifications({ unreadOnly: false, limit: 10 })
        .some((n) => n.level === "warn"),
    ).toBe(true);
    target.workflow.tick(new Date(Date.now() + 3_600_000));
    await target.workflow.settle();
    expect(fs.readdirSync(out)).toEqual(written);
  });

  it("refuses to enable a workflow whose folder was never chosen on this computer, and accepts it after choosing", async () => {
    const root = temp();
    const out = path.join(root, "out");
    fs.mkdirSync(out);
    const source = service(path.join(root, "source"));
    const folder = source.workflow.registerFolder(out);
    source.workflow.save(undefined, backupJob(folder.id, false));
    const copy = path.join(root, "copy.sqlite");
    await source.db.backupTo(copy);

    const target = service(path.join(root, "target"));
    await target.restore(copy);
    const [restored] = target.workflow.list();
    expect(() => target.workflow.toggle(restored.id, true)).toThrow(
      "не подтверждена",
    );
    // Выбор той же папки в системном диалоге возвращает доверие.
    target.workflow.registerFolder(out);
    expect(target.workflow.toggle(restored.id, true).enabled).toBe(true);
  });

  it("keeps the trust of folders chosen on this computer when its own backup is restored", async () => {
    const root = temp();
    const out = path.join(root, "out");
    fs.mkdirSync(out);
    const svc = service(path.join(root, "data"));
    const folder = svc.workflow.registerFolder(out);
    svc.workflow.save(undefined, backupJob(folder.id, true));
    const copy = path.join(root, "own.sqlite");
    await svc.db.backupTo(copy);
    await svc.restore(copy);
    const [restored] = svc.workflow.list();
    expect(restored.enabled).toBe(false);
    expect(svc.workflow.toggle(restored.id, true).enabled).toBe(true);
  });
});
