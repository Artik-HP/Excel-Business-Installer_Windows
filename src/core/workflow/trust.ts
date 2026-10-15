import path from "node:path";
import { LocalRegistry } from "../local-registry.js";

/**
 * Папки, которые пользователь выбрал в системном диалоге на ЭТОМ компьютере. Список лежит рядом с
 * базой, а не в ней: восстановленная из копии база приносит свои записи о папках, но не право
 * писать и читать в них. Пока папку не выбрали здесь заново, сценарий её не использует.
 */
const norm = (p: string) =>
  process.platform === "win32"
    ? path.resolve(p).toLowerCase()
    : path.resolve(p);

export class FolderTrust extends LocalRegistry {
  constructor(file: string) {
    super(file, norm);
  }
}
