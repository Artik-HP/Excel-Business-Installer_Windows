import fs from "node:fs";
import fsp from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

// Замена файла готовым временным. Антивирус, поиск Windows и облачная синхронизация открывают только что записанный
// файл на доли секунды, и переименование в этот момент получает EPERM, EACCES или EBUSY. Повторяется только само
// переименование подготовленного файла: прежний файл до удачной замены остаётся целым.
const ATTEMPTS = 5;
const HELD = new Set(["EPERM", "EACCES", "EBUSY"]);
/** Пауза перед следующей попыткой (10, 20, 40, 80 мс) или null, если повторять нельзя или уже незачем. */
function pause(error: unknown, attempt: number): number | null {
  const code = (error as NodeJS.ErrnoException).code ?? "";
  return attempt + 1 >= ATTEMPTS || !HELD.has(code) ? null : 10 * 2 ** attempt;
}

export function replaceFileSync(temp: string, target: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(temp, target);
      return;
    } catch (error) {
      const ms = pause(error, attempt);
      if (ms === null) throw error;
      // Хранилища настроек синхронные; ожидание ограничено 150 мс и не занимает процессор.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    }
  }
}

export async function replaceFile(temp: string, target: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      await fsp.rename(temp, target);
      return;
    } catch (error) {
      const ms = pause(error, attempt);
      if (ms === null) throw error;
      await sleep(ms);
    }
  }
}

/** Небольшой файл настроек целиком: на диске либо прежнее содержимое, либо полностью записанное новое. */
export function writeFileAtomicSync(
  file: string,
  data: string | Uint8Array,
  options: { mode?: number } = {},
) {
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    const fd = fs.openSync(temp, "wx", options.mode);
    try {
      fs.writeFileSync(fd, data);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    replaceFileSync(temp, file);
  } finally {
    // Отказ уборки собственного временного файла не должен скрыть итог записи.
    try {
      fs.rmSync(temp, { force: true });
    } catch {
      /* файл ещё держит другая программа */
    }
  }
}

/**
 * Уборка собственной временной папки или файла. К этому моменту итог операции уже известен, и занятый антивирусом
 * файл не должен превратить успех в ошибку или скрыть настоящую причину отказа.
 */
export function removeTemp(target: string) {
  try {
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  } catch {
    /* файл ещё держит другая программа */
  }
}
