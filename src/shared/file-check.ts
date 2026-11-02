import { z } from "zod";
export const fileOperations = { attachment: "Чтение вложения AI-чата", view: "Просмотр в редакторе", catalog: "Импорт каталога", stock: "Импорт остатков", sales: "Импорт продаж", edit: "Редактирование таблицы", transfer: "Перенос между таблицами", trade: "Торговые операции по таблицам", preserve: "Изменение XLSX с сохранением оформления" } as const;
export type FileOperation = keyof typeof fileOperations;
export const fileCheckActions = {
  filePreflight: z.object({ operation: z.enum(Object.keys(fileOperations) as [FileOperation, ...FileOperation[]]), token: z.string().uuid().optional(), sheet: z.string().max(300).optional(), mapping: z.record(z.string().max(100), z.string().max(300)).optional(), store: z.string().uuid().optional(), policy: z.enum(["create", "update"]).default("create"), encoding: z.enum(["auto", "utf-8", "utf-16le", "windows-1251", "koi8-u"]).default("auto"), delimiter: z.enum(["auto", ";", ",", "\t", "|"]).default("auto") }).strict(),
};
export type FileCheck = {
  token: string; name: string; operation: FileOperation; status: "ready" | "conditional" | "blocked";
  checks: { ok: boolean; text: string; next: string; topic: "fileCheck" | "column" | "empty"; sheet?: string; row?: number; cell?: string }[];
  sheets: { name: string; headers: string[]; headerRow?: number }[];
  mapping: Record<string, string>; scope: string;
};
