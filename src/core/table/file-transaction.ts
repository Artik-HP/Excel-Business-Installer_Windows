import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { replaceFile } from "../atomic-file.js";

const entrySchema = z.object({
  file: z.string().min(1),
  staged: z.string().min(1),
  hash: z.string().regex(/^[a-f0-9]{64}$/),
  original: z
    .object({
      copy: z.string().min(1),
      hash: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .nullable(),
});
const manifestSchema = z.object({
  version: z.literal(1),
  entries: z.array(entrySchema).max(201),
});
export type FileCommit = z.infer<typeof entrySchema>;

export async function fileHash(file: string) {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}
async function existingHash(file: string) {
  try {
    return await fileHash(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

/** Durable intent written before the first destination changes. Not imported from a database backup. */
export async function saveFileCommit(file: string, entries: FileCommit[]) {
  const bytes = JSON.stringify(manifestSchema.parse({ version: 1, entries }));
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  const handle = await fsp.open(temp, "wx");
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await replaceFile(temp, file);
  } catch (e) {
    await fsp.rm(temp, { force: true });
    throw e;
  }
}

/** Validate every destination and backup before compensating any published output; safe to retry after a crash. */
export async function recoverFileCommit(file: string) {
  const manifest = manifestSchema.parse(
    JSON.parse(await fsp.readFile(file, "utf8")),
  );
  const states = await Promise.all(
    manifest.entries.map(async (entry) => {
      const current = await existingHash(entry.file);
      if (
        current !== null &&
        current !== entry.hash &&
        current !== entry.original?.hash
      )
        throw new Error(
          `Файл «${path.basename(entry.file)}» изменён после переноса: восстановление остановлено`,
        );
      if (
        entry.original &&
        (await existingHash(entry.original.copy)) !== entry.original.hash
      )
        throw new Error(
          "Резервная копия оригинала отсутствует или повреждена: восстановление остановлено",
        );
      return { entry, current };
    }),
  );
  const restored: string[] = [],
    removed: string[] = [];
  for (const { entry, current } of states.reverse()) {
    if (entry.original && current !== entry.original.hash) {
      const temp = `${entry.file}.${randomUUID()}.restore`;
      try {
        await fsp.copyFile(entry.original.copy, temp);
        await replaceFile(temp, entry.file);
      } finally {
        await fsp.rm(temp, { force: true });
      }
      restored.push(entry.file);
    } else if (!entry.original && current !== null) {
      await fsp.rm(entry.file);
      removed.push(entry.file);
    }
    await fsp.rm(entry.staged, { force: true });
  }
  await fsp.rm(file);
  return { restored, removed };
}
