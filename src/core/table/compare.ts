import type { ExcelSheet } from "../../shared/contracts.js";
import { nativeRows, cellText } from "./cell-values.js";
import { Decimal } from "./decimal.js";

/** Named-column comparison; no source is changed and duplicate matches are never guessed. */
export function compareSheets(left: ExcelSheet, right: ExcelSheet, keys: string[], reportDuplicates = false, columnMapping: Record<string, string> = {}) {
  const same = (a: unknown, b: unknown) => a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b;
  if (!keys.length || new Set(keys).size !== keys.length) throw new Error("Выберите разные столбцы ключа");
  const rightColumns = left.headers.map((h) => right.headers.indexOf(Object.hasOwn(columnMapping, h) ? columnMapping[h] : h));
  if (new Set(left.headers).size !== left.headers.length || new Set(right.headers).size !== right.headers.length ||
      rightColumns.some((i) => i < 0) || new Set(rightColumns).size !== rightColumns.length || left.headers.length !== right.headers.length)
    throw new Error("Для сравнения сопоставьте названия столбцов обоих листов; порядок может отличаться");
  const keyColumns = keys.map((key) => {
    const index = left.headers.indexOf(key);
    if (index < 0) throw new Error(`Колонка ключа не найдена: ${key}`);
    return index;
  });
  const group = (sheet: ExcelSheet, reorder: number[]) => {
    const result = new Map<string, ReturnType<typeof nativeRows>>();
    for (const row of nativeRows(sheet)) {
      const ordered = reorder.map((i) => row[i] ?? "");
      const values = keyColumns.map((i) => ordered[i]);
      if (values.some((v) => v === "" || (typeof v === "string" && !v.trim()))) throw new Error("Пустой ключ сравнения");
      const id = JSON.stringify(values.map((v) => v instanceof Date ? ["date", v.toISOString()] : [typeof v, v]));
      const rows = result.get(id) ?? [];
      rows.push(ordered);
      if (!reportDuplicates && rows.length > 1) throw new Error("Пустой или повторный ключ сравнения");
      result.set(id, rows);
    }
    return result;
  };
  const a = group(left, left.headers.map((_, i) => i)), b = group(right, rightColumns);
  const rows: string[][] = [];
  for (const id of new Set([...a.keys(), ...b.keys()])) {
    const before = a.get(id), after = b.get(id);
    const ambiguous = (before?.length ?? 0) > 1 || (after?.length ?? 0) > 1;
    if (!ambiguous && before?.length === 1 && after?.length === 1 && before[0].every((v, i) => same(v, after[0][i]))) continue;
    const details: string[] = [];
    if (before?.length === 1 && after?.length === 1 && !ambiguous) {
      for (let i = 0; i < left.headers.length; i++) {
        const oldValue = before[0][i], newValue = after[0][i];
        if (same(oldValue, newValue)) continue;
        let detail = `${left.headers[i]}: ${cellText(oldValue)} → ${cellText(newValue)}`;
        if (typeof oldValue === "number" && typeof newValue === "number") {
          const oldNumber = Decimal.parse(String(oldValue)), newNumber = Decimal.parse(String(newValue));
          if (oldNumber && newNumber) {
            const delta = newNumber.sub(oldNumber), percent = oldNumber.isZero() ? null : delta.div(oldNumber);
            detail += `; Δ ${delta.toString()}`;
            detail += oldNumber.isZero() ? "; % не определён при исходном 0" : percent ? `; ${percent.mul(Decimal.of(100)).round(4).toString()}%` : "; % не рассчитан";
          } else detail += "; разница не рассчитана: превышена поддерживаемая точность";
        }
        details.push(detail);
      }
    }
    const keyValues = keyColumns.map((i) => (before?.[0] ?? after![0])[i]);
    rows.push([keys.length === 1 ? cellText(keyValues[0]) : JSON.stringify(keyValues),
      ambiguous ? "Повторный ключ: сопоставление неоднозначно" : !before ? "Добавлен" : !after ? "Удалён" : "Изменён",
      JSON.stringify(before?.length === 1 ? before[0] : before ?? []),
      JSON.stringify(after?.length === 1 ? after[0] : after ?? []), details.join("\n")]);
  }
  return { headers: [keys.join(" + "), "Изменение", "Первая таблица", "Вторая таблица", "Изменённые значения"], rows };
}
