import fsp from "node:fs/promises";
import path from "node:path";

// Следы прерванной записи. Программа пишет файл пользователя атомарно: сначала «<имя>.<uuid>.tmp» рядом с ним, потом
// переименование; перенос данных — через «.<uuid>.staged<расширение>» (и его собственный «….<uuid>.tmp»), которые
// публикуются только в конце. Если процесс убит посреди записи (выключение, «Снять задачу»), такие файлы остаются в
// папке пользователя навсегда: в проходе 2 аудита остановка посреди переноса оставляла их в 1–2 случаях из 12.
// Здесь они убираются при следующей записи в ту же папку — только свои (имя из UUID, который пользователь не набирает)
// и только старые: свежий след может принадлежать записи, которая идёт прямо сейчас (например, сценарий в фоне).

/** Сколько след должен пролежать, прежде чем его можно убрать. Самая долгая запись (миллион строк в XLSX) — меньше минуты. */
export const STALE_TEMP_AGE_MS = 60 * 60 * 1000;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const STAGED = new RegExp(`^\\.${UUID}\\.staged(?:\\.[A-Za-z0-9]{1,10})?(?:\\.${UUID}\\.tmp)?$`, "i");
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const siblingTemp = (base: string) => new RegExp(`^${escape(base)}\\.${UUID}\\.tmp$`, "i");

/**
 * Это след прерванной записи программы? `targets` — имена файлов в той же папке, временные копии которых можно
 * узнавать («отчёт.xlsx» → «отчёт.xlsx.<uuid>.tmp»); файлы переноса («.<uuid>.staged…») узнаются всегда.
 */
export function isWriteLeftover(name: string, targets: readonly string[] = []): boolean {
  return STAGED.test(name) || targets.some((target) => siblingTemp(target).test(name));
}

/**
 * Убирает старые следы прерванной записи в папке. Никогда не бросает: уборка — забота программы, а не повод сорвать
 * запись пользователя; занятый или недоступный файл просто остаётся до следующего раза. Ссылки и папки не трогаются.
 * Возвращает имена убранных файлов.
 */
export async function removeStaleWriteLeftovers(
  dir: string,
  options: { targets?: readonly string[]; now?: number; ageMs?: number } = {},
): Promise<string[]> {
  const now = options.now ?? Date.now();
  const ageMs = options.ageMs ?? STALE_TEMP_AGE_MS;
  const removed: string[] = [];
  let names: string[];
  try {
    names = await fsp.readdir(dir);
  } catch {
    return removed;
  }
  for (const name of names) {
    if (!isWriteLeftover(name, options.targets)) continue;
    const full = path.join(dir, name);
    try {
      const stat = await fsp.lstat(full);
      if (!stat.isFile() || now - stat.mtimeMs < ageMs) continue;
      await fsp.rm(full);
      removed.push(name);
    } catch {
      // занят другой программой, нет прав или уже убран — не мешаем записи
    }
  }
  return removed;
}

/** То же для временных копий одного файла: перед новой записью «<файл>» убрать старые «<файл>.<uuid>.tmp». */
export function removeStaleSiblingTemps(file: string, options: { now?: number; ageMs?: number } = {}) {
  return removeStaleWriteLeftovers(path.dirname(file), { ...options, targets: [path.basename(file)] });
}
