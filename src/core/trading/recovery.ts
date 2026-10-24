import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { TradeDraft } from "../../shared/trading.js";
import type { TradeSession } from "./workbook.js";
import {
  prepareTradeSession,
  readTradeSession,
  writePreparedTradeSession,
} from "./session-file.js";

const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const completed = new RegExp(
  `^(${uuid})_([0-9]{13,16})_(${uuid})\\.sftsession$`,
);
const temporary = new RegExp(
  `^(${uuid})_([0-9]{13,16})_(${uuid})\\.sftsession\\.${uuid}\\.tmp$`,
);
const validId = new RegExp(`^${uuid}$`);
const unsafe = () => new Error("Небезопасный каталог восстановления");
export type RecoveryItem = { id: string; savedAt: string; generations: number };
type Entry = {
  name: string;
  file: string;
  id: string;
  time: number;
  bytes: number;
};
type Options = {
  now?: () => number;
  quota?: number;
  works?: number;
  ttl?: number;
  write?: typeof writePreparedTradeSession;
};

/** Only completed immutable files are the index. A crashed temp is never a checkpoint. */
export class TradeRecoveryStore {
  readonly root: string;
  private queue: Promise<unknown> = Promise.resolve();
  private active = new Set<string>();
  private clock = 0;
  constructor(
    directory: string,
    private options: Options = {},
  ) {
    this.root = path.join(directory, "trade-recovery-v1");
  }
  private now() {
    return (this.options.now ?? Date.now)();
  }
  private serial<T>(fn: () => Promise<T>) {
    const result = this.queue.then(fn);
    this.queue = result.catch(() => undefined);
    return result;
  }
  private async directory(dir: string) {
    try {
      await fs.mkdir(dir);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    const stat = await fs.lstat(dir);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw unsafe();
  }
  private async scope(owner: string, demo: boolean) {
    await this.directory(this.root);
    const ownerDir = path.join(
      this.root,
      createHash("sha256").update(owner).digest("hex"),
    );
    await this.directory(ownerDir);
    const dir = path.join(ownerDir, demo ? "demo" : "real");
    await this.directory(dir);
    return dir;
  }
  private async entries(dir: string): Promise<Entry[]> {
    const entries: Entry[] = [];
    for (const name of await fs.readdir(dir)) {
      const stat = await fs.lstat(path.join(dir, name));
      if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1)
        throw unsafe();
      const match = completed.exec(name);
      if (match && Number.isSafeInteger(Number(match[2])))
        entries.push({
          name,
          file: path.join(dir, name),
          id: match[1],
          time: Number(match[2]),
          bytes: stat.size,
        });
    }
    return entries.sort(
      (a, b) => b.time - a.time || b.name.localeCompare(a.name),
    );
  }
  private async cleanup(dir: string, entries: Entry[]) {
    const groups = new Map<string, Entry[]>();
    for (const e of entries) groups.set(e.id, [...(groups.get(e.id) ?? []), e]);
    const kept: Entry[] = [];
    for (const [id, group] of groups) {
      const expired =
        !this.active.has(`${dir}/${id}`) &&
        this.now() - group[0].time > (this.options.ttl ?? 7 * 86400000);
      for (const [i, e] of group.entries()) {
        if (expired || i >= 2) await fs.unlink(e.file);
        else kept.push(e);
      }
    }
    // Only exact application-generated stale temps, never arbitrary sibling files.
    for (const name of await fs.readdir(dir)) {
      if (!temporary.test(name)) continue;
      const file = path.join(dir, name),
        stat = await fs.lstat(file);
      if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1)
        throw unsafe();
      if (this.now() - stat.mtimeMs > 3600000) await fs.unlink(file);
    }
    return kept;
  }
  private async usage() {
    let bytes = 0;
    for (const owner of await fs.readdir(this.root)) {
      const ownerDir = path.join(this.root, owner),
        stat = await fs.lstat(ownerDir);
      if (stat.isSymbolicLink()) throw unsafe();
      if (!/^[0-9a-f]{64}$/.test(owner) || !stat.isDirectory()) {
        bytes += stat.size;
        continue;
      }
      for (const mode of await fs.readdir(ownerDir)) {
        const dir = path.join(ownerDir, mode),
          modeStat = await fs.lstat(dir);
        if (
          modeStat.isSymbolicLink() ||
          !modeStat.isDirectory() ||
          !["real", "demo"].includes(mode)
        )
          throw unsafe();
        for (const name of await fs.readdir(dir)) {
          const item = await fs.lstat(path.join(dir, name));
          if (item.isSymbolicLink() || !item.isFile() || item.nlink !== 1)
            throw unsafe();
          bytes += item.size;
        }
      }
    }
    return bytes;
  }
  list(owner: string, demo: boolean): Promise<RecoveryItem[]> {
    return this.serial(async () => {
      const dir = await this.scope(owner, demo),
        entries = await this.cleanup(dir, await this.entries(dir));
      const groups = new Map<string, Entry[]>();
      for (const e of entries)
        groups.set(e.id, [...(groups.get(e.id) ?? []), e]);
      return [...groups].map(([id, g]) => ({
        id,
        savedAt: new Date(g[0].time).toISOString(),
        generations: g.length,
      }));
    });
  }
  checkpoint(
    owner: string,
    demo: boolean,
    id: string,
    session: TradeSession,
    draft: TradeDraft,
  ) {
    return this.serial(async () => {
      if (!validId.test(id)) throw unsafe();
      const dir = await this.scope(owner, demo);
      this.active.add(`${dir}/${id}`);
      const entries = await this.cleanup(dir, await this.entries(dir));
      if (
        !entries.some((e) => e.id === id) &&
        new Set(entries.map((e) => e.id)).size >= (this.options.works ?? 3)
      )
        throw new Error(
          "Достигнут предел работ восстановления: удалите ненужную копию",
        );
      const prepared = prepareTradeSession(session, draft);
      if (
        (await this.usage()) + prepared.bytes >
        (this.options.quota ?? 1024 ** 3)
      )
        throw new Error(
          "Недостаточно места в квоте восстановления: удалите ненужные копии",
        );
      const time = Math.max(this.now(), this.clock + 1);
      this.clock = time;
      const file = path.join(dir, `${id}_${time}_${randomUUID()}.sftsession`);
      await (this.options.write ?? writePreparedTradeSession)(prepared, file);
      // Publication is the commit. Pruning happens afterwards and never deletes the newest two.
      await this.cleanup(dir, await this.entries(dir));
      return { id, savedAt: prepared.savedAt };
    });
  }
  release(owner: string, demo: boolean, id: string) {
    const dir = path.join(
      this.root,
      createHash("sha256").update(owner).digest("hex"),
      demo ? "demo" : "real",
    );
    this.active.delete(`${dir}/${id}`);
  }
  releaseAll() {
    this.active.clear();
  }
  remove(owner: string, demo: boolean, id: string) {
    return this.serial(async () => {
      if (!validId.test(id)) throw unsafe();
      const dir = await this.scope(owner, demo);
      for (const e of await this.entries(dir))
        if (e.id === id) await fs.unlink(e.file);
      this.active.delete(`${dir}/${id}`);
    });
  }
  restore(owner: string, demo: boolean, id: string) {
    return this.serial(async () => {
      if (!validId.test(id)) throw unsafe();
      const dir = await this.scope(owner, demo),
        entries = (await this.cleanup(dir, await this.entries(dir))).filter(
          (e) => e.id === id,
        );
      for (const [index, e] of entries.entries()) {
        try {
          const opened = await readTradeSession(e.file);
          opened.session.document = undefined;
          this.active.add(`${dir}/${id}`);
          return {
            ...opened,
            id,
            savedAt: new Date(e.time).toISOString(),
            fallback: index > 0,
          };
        } catch {
          /* Leave damaged evidence in place; try only older completed generations. */
        }
      }
      throw new Error(
        "Пригодная копия восстановления не найдена: текущая работа сохранена",
      );
    });
  }
}
