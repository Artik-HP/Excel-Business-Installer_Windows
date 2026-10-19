import fs from "node:fs";
import { randomUUID } from "node:crypto";

/**
 * Список значений, которые принадлежат ЭТОМУ компьютеру и лежат рядом с базой, а не в ней:
 * восстановление базы из чужой копии приносит свои записи, но не право на них ссылаться.
 */
export class LocalRegistry {
  constructor(
    private file: string,
    private normalize: (value: string) => string = (value) => value,
  ) {}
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
  has(value: string): boolean {
    return this.read().includes(this.normalize(value));
  }
  snapshot(): string[] {
    return this.read();
  }
  add(value: string) {
    const list = this.read();
    const key = this.normalize(value);
    if (this.exists() && list.includes(key)) return;
    if (!list.includes(key)) list.push(key);
    this.write(list);
  }
  /** Первое включение: записать список (возможно, пустой), чтобы файл существовал. */
  init(values: string[]) {
    this.write([...new Set(values.map(this.normalize))]);
  }
  private write(list: string[]) {
    const temp = `${this.file}.${randomUUID()}.tmp`;
    const fd = fs.openSync(temp, "wx");
    try {
      fs.writeFileSync(fd, JSON.stringify(list, null, 2), "utf8");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, this.file);
  }
}
