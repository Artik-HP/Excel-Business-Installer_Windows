/**
 * Понятный текст для ошибок ограничений SQLite. Пользователь не должен видеть «UNIQUE constraint failed:
 * products.sku»: при повторном артикуле или штрихкоде, неверной ссылке или значении вне допустимого диапазона
 * он получает объяснение по-русски. Для остальных ошибок возвращается null, и текст остаётся прежним.
 */
const columnNames: Record<string, string> = {
  "products.sku": "Артикул (SKU) уже существует",
  "products.barcode": "Штрихкод уже существует",
};
export function humanizeDbError(message: string): string | null {
  const unique = /UNIQUE constraint failed: ([^\r\n]+)/.exec(message);
  if (unique) {
    const columns = unique[1].split(",").map((c) => c.trim());
    const known = columns.map((c) => columnNames[c]).find(Boolean);
    if (known) return known;
    const field = columns.map((c) => c.split(".").at(-1)).join(", ");
    return `Такая запись уже существует (поле: ${field})`;
  }
  if (/FOREIGN KEY constraint failed/.test(message))
    return "Связанная запись не найдена или используется другими данными";
  const required = /NOT NULL constraint failed: ([^\r\n]+)/.exec(message);
  if (required)
    return `Не заполнено обязательное поле «${required[1].split(".").at(-1)}»`;
  if (/CHECK constraint failed/.test(message))
    return "Значение вне допустимого диапазона";
  if (/database is locked|SQLITE_BUSY/i.test(message))
    return "База данных занята другой операцией: повторите через несколько секунд";
  return null;
}
