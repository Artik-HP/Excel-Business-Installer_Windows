import fs from "node:fs";
import { writeFileAtomicSync } from "./atomic-file.js";
import { assertOutsideData } from "./connections/paths.js";
import { z } from "zod";
import type { DbInfo } from "../shared/system.js";
/** Only an explicit allowlist is exported. No paths, messages, settings, rows or credentials. */
export function diagnosticReport(input: {
  version: string; platform: string; arch: string; database: DbInfo;
  integrations: { items: { id: string; enabled: boolean; secret: boolean; lastTest: { ok: boolean } | null }[] };
  connectorIds: string[]; backups: number; license: { status: string; keyConfigured: boolean };
}) {
  return {
    format: "storeflow-diagnostics/1", generatedAt: new Date().toISOString(),
    app: { version: z.string().max(50).parse(input.version), platform: input.platform, arch: input.arch },
    database: { version: input.database.version, latest: input.database.latest, kind: input.database.kind,
      tables: input.database.tables.map(t => ({ name: t.name, rows: t.rows })) },
    integrations: input.integrations.items.map(i => ({ id: i.id, enabled: i.enabled, credentialStored: i.secret, lastCheckOk: i.lastTest?.ok ?? null })),
    connectors: input.connectorIds, backupCount: input.backups,
    license: { status: input.license.status, publicKeyConfigured: input.license.keyConfigured },
    privacy: "No credentials, file paths, customer records, logs or device identifiers included",
  };
}
/**
 * Новый отчёт сохраняется в любую папку, в том числе сетевую. Замену существующего файла пользователь уже
 * подтвердил в окне сохранения, но файлы каталога данных (база, настройки) отчёт не заменяет никогда.
 */
export async function saveDiagnosticReport(file: string, userData: string, report: unknown) {
  if (fs.existsSync(file)) await assertOutsideData(file, userData);
  writeFileAtomicSync(file, JSON.stringify(report, null, 2), { mode: 0o600 });
}
