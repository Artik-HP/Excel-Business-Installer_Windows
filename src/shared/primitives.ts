import { z } from "zod";

// Общие строительные блоки схем действий. Деньги — целые копейки, количества — тысячные доли.
export const id = z.string().uuid();
export const text = z.string().trim().min(1).max(300);
export const amount = z.number().int().min(0).max(1_000_000_000);
export const qty = z.number().int().min(0).max(1_000_000_000);
export const isoDateTime = z.string().datetime();
/** Календарная дата без времени: ГГГГ-ММ-ДД. */
export const dayString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, "Укажите существующую календарную дату");
/** Стандартные отчёты раздела «Отчёты» (экспорт XLSX и печатные формы). */
export const exportReports = [
  "catalog",
  "stock",
  "sales",
  "movements",
  "low",
  "unsold",
  "stores",
  "categories",
  "profit",
  "returns",
  "prices",
  "receipts",
  "transfers",
  "adjustments",
  "availability",
  "reservations",
] as const;
