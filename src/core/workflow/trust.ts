import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

/**
 * Папки, которые пользователь выбрал в системном диалоге на ЭТОМ компьютере. Список лежит рядом с
 * базой, а не в ней: восстановленная из копии база приносит свои записи о папках, но не право
 * писать и читать в них. Пока папку не выбрали здесь заново, сценарий её не использует.
 */
const norm = (p: string) =>
  process.platform === "win32"
    ? path.resolve(p).toLowerCase()
    : path.resolve(p);

export class FolderTrust {
  constructor(private file: string) {}
  exists(): boolean {
    return fs.existsSync(this.file);
  }
  private read(): string[] {
    try {
      const value: unknown = JSON.parse(fs.readFileSync(this.file, "utf8"));
      return Array.isArray(value)
        ? value.filter((v): v is string => typeof v === "string")
        : [];
    } catch {
      return [];
    }
  }
  has(dir: string): boolean {
    return this.read().includes(norm(dir));
  }
  add(dir: string) {
    const list = this.read();
    const key = norm(dir);
    if (this.exists() && list.includes(key)) return;
    if (!list.includes(key)) list.push(key);
    const temp = `${this.file}.${randomUUID()}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(list, null, 2), "utf8");
    fs.renameSync(temp, this.file);
  }
  /** Первое включение: записать список (возможно, пустой), чтобы файл существовал. */
  init(dirs: string[]) {
    const list = [...new Set(dirs.map(norm))];
    fs.writeFileSync(this.file, JSON.stringify(list, null, 2), "utf8");
  }
}
