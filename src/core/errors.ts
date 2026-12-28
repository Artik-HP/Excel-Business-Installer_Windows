import fs from "node:fs";
import path from "node:path";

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
  if (/database or disk is full|SQLITE_FULL/i.test(message))
    return "Недостаточно места на диске. Освободите место и повторите — операция отменена, прежние данные целы";
  if (/disk I\/O error|SQLITE_IOERR/i.test(message))
    return "Ошибка чтения или записи на диск. Проверьте диск и повторите — изменения не сохранены";
  if (/attempt to write a readonly database|SQLITE_READONLY/i.test(message))
    return "База данных доступна только для чтения. Проверьте права на папку данных и антивирус и повторите";
  return humanizeFileError(message);
}

/**
 * Понятный текст для системных ошибок файлов Node: «EBUSY: resource busy or locked, rename 'a.tmp' -> 'b.xlsx'».
 * Раньше пользователь видел либо английский текст с полными путями, либо при чтении — «файл повреждён»,
 * хотя файл просто открыт в Excel. В сообщении называется файл, с которым работал пользователь (не временный
 * и не копия), а путь целиком не показывается. Для остальных ошибок возвращается null.
 */
const fileMessages: Record<string, (name: string) => string> = {
  EBUSY: (n) =>
    `Файл «${n}» занят другой программой (например, открыт в Excel). Закройте его там и повторите — данные не изменены`,
  EPERM: (n) =>
    `Нет доступа к файлу «${n}»: он открыт в другой программе, защищён от записи или нет прав. Закройте файл в других программах или выберите другое место и повторите`,
  EACCES: (n) =>
    `Нет доступа к файлу «${n}»: он открыт в другой программе, защищён от записи или нет прав. Закройте файл в других программах или выберите другое место и повторите`,
  ENOENT: (n) =>
    `Файл или папка «${n}» не найдены: возможно, их переместили или удалили. Выберите файл заново`,
  ENOTDIR: (n) => `Путь «${n}» указывает не на папку`,
  EISDIR: (n) => `«${n}» — папка, а не файл`,
  ENOSPC: (n) => `Недостаточно места на диске для записи «${n}». Освободите место и повторите`,
  EMFILE: () =>
    "Слишком много одновременно открытых файлов. Закройте лишние программы и повторите",
  ENFILE: () =>
    "Слишком много одновременно открытых файлов. Закройте лишние программы и повторите",
  ENAMETOOLONG: (n) =>
    `Слишком длинный путь к файлу «${n}». Выберите более короткое имя или папку ближе к корню диска`,
  EROFS: (n) => `Диск только для чтения: запись «${n}» невозможна`,
  EEXIST: (n) => `«${n}» уже существует`,
  EIO: (n) =>
    `Ошибка чтения или записи диска при работе с «${n}». Проверьте диск и повторите`,
};
const UUID = "[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}";
/** Собственные временные файлы и копии программы: их имена пользователю ничего не говорят. */
const ownFile = new RegExp(
  `\\.tmp\\b|\\.recovery\\.|[\\\\/]backups[\\\\/]|\\.${UUID}\\.(?:staged|restore)|\\.restore-${UUID}`,
  "i",
);
/** «отчёт.csv.<uuid>.tmp» → «отчёт.csv»: временный файл называется по файлу, который записывал пользователь. */
const ownSuffix = new RegExp(`(?:\\.${UUID}\\.(?:tmp|restore)|\\.restore-${UUID})$`, "i");
const shownName = (file: string) => {
  const name = path.basename(file).replace(ownSuffix, "");
  return !name || ownFile.test(name) ? "файл" : name;
};
export function humanizeFileError(message: string): string | null {
  const code = /^(E[A-Z0-9]+): /.exec(message)?.[1];
  const make = code ? fileMessages[code] : undefined;
  if (!make) return null;
  const paths = [...message.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const mine = paths.find((p) => !ownFile.test(p));
  return make(mine ? path.basename(mine) : shownName(paths.at(-1) ?? ""));
}

export type BackupInfo = {
  count: number;
  newest: { name: string; modified: Date } | null;
};
/** Копии базы в подпапке backups. Только чтение: ничего не создаётся, не переименовывается и не удаляется. */
export function describeBackups(directory: string): BackupInfo {
  try {
    const dir = path.join(directory, "backups");
    const files = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.toLowerCase().endsWith(".sqlite"))
      .map((e) => ({
        name: e.name,
        modified: fs.statSync(path.join(dir, e.name)).mtime,
      }))
      .sort((a, b) => b.modified.getTime() - a.modified.getTime());
    return { count: files.length, newest: files[0] ?? null };
  } catch {
    return { count: 0, newest: null };
  }
}
const pad = (n: number) => String(n).padStart(2, "0");
const stamp = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

/**
 * Понятное сообщение, когда базу не удалось открыть при запуске. Сырой текст SQLite («file is not a database»)
 * ничего не говорит пользователю и не подсказывает, что данные можно вернуть из копий. Для остальных ошибок
 * возвращается null, и показывается прежний текст. Файлы базы и копии программа не трогает: сообщение лишь
 * сообщает, что найдено в папке «backups», и объясняет, как вернуть данные вручную.
 */
export function humanizeStartupError(
  message: string,
  directory: string,
): string | null {
  const details = `Папка данных: ${directory}\nПодробности: ${message}`;
  if (
    /file is not a database|database disk image is malformed|malformed database schema|file is encrypted/i.test(
      message,
    )
  ) {
    const backups = describeBackups(directory);
    const found = backups.newest
      ? `Резервные копии: найдено ${backups.count} в папке «${path.join(directory, "backups")}»; ` +
        `самая свежая — «${backups.newest.name}» от ${stamp(backups.newest.modified)}.\n` +
        "Что сделать: закройте StoreFlow, перенесите файл «storeflow.sqlite» из папки данных в безопасное место, " +
        "скопируйте самую свежую копию на его место и назовите её «storeflow.sqlite»."
      : "Резервных копий в папке «backups» не найдено. Если копия базы есть на флешке или в облаке, закройте " +
        "StoreFlow и положите её на место файла «storeflow.sqlite», а повреждённый файл сохраните: из него " +
        "можно достать данные.";
    return (
      "Не удаётся открыть базу данных: файл повреждён или это не база StoreFlow. Файл не изменён и не удалён.\n\n" +
      "Возможные причины: сбой диска или питания во время записи, копирование файла при запущенной программе, " +
      "антивирус или синхронизация папки данных.\n\n" +
      found +
      "\n\n" +
      details
    );
  }
  if (/database or disk is full|SQLITE_FULL/i.test(message))
    return (
      "Не хватает места на диске для базы данных. Освободите место и запустите StoreFlow снова.\n\n" +
      details
    );
  if (
    /unable to open database file|SQLITE_CANTOPEN|attempt to write a readonly database|SQLITE_READONLY|disk I\/O error|SQLITE_IOERR|EACCES|EPERM/i.test(
      message,
    )
  )
    return (
      "Не удаётся открыть базу данных: нет доступа к папке данных или диск защищён от записи. " +
      "Проверьте права на папку, антивирус и состояние диска, затем запустите StoreFlow снова.\n\n" +
      details
    );
  return null;
}
