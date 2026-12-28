import fs from "node:fs/promises";
import path from "node:path";
/** Neither upload nor download can expose/replace StoreFlow's live DB, OAuth vault or backups. */
export async function assertConnectionFile(file: string, userData: string) {
  if (
    !path.isAbsolute(file) ||
    file.startsWith("\\\\") ||
    file.includes("\0") ||
    file.slice(path.parse(file).root.length).includes(":")
  )
    throw new Error("Нужен обычный локальный файл");
  return assertOutsideData(file, userData);
}
/** The data folder holds the DB, settings and secrets: an export must never replace a file there. Network folders are fine. */
export async function assertOutsideData(file: string, userData: string) {
  const directory = await fs.realpath(path.dirname(file));
  const canonical = await fs
    .realpath(file)
    .catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
      return path.join(directory, path.basename(file));
    });
  const root = await fs.realpath(userData);
  const relative = path.relative(root.toLowerCase(), canonical.toLowerCase());
  if (
    !relative ||
    (!relative.startsWith(".." + path.sep) &&
      relative !== ".." &&
      !path.isAbsolute(relative))
  )
    throw new Error(
      "Каталог данных StoreFlow защищён: выберите отдельную папку для обмена",
    );
  return canonical;
}
