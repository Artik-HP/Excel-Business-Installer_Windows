import { z } from "zod";
import { id } from "./primitives.js";
export const lotDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (s) =>
      Number.isFinite(Date.parse(s)) &&
      new Date(s).toISOString().slice(0, 10) === s,
    "Некорректная дата",
  );
export const batchSchema = z.object({
  code: z.string().trim().max(150).default(""),
  expiry: lotDate.optional(),
  serials: z.array(z.string().trim().min(1).max(150)).max(500).default([]),
});
export type BatchInput = z.output<typeof batchSchema>;
export type LotRow = {
  id: string;
  product: string;
  sku: string;
  name: string;
  store: string;
  storeName: string;
  code: string;
  serial: string;
  expiry: string | null;
  received: string;
  qty: number;
  expired: boolean;
  soon: boolean;
};
export type LotMovement = {
  id: number;
  document: string | null;
  lot: string;
  code: string;
  serial: string;
  qty: number;
  created: string;
  storeName: string;
  kind: string | null;
};
export const lotActions = {
  lotBalances: z.object({
    store: id.optional(),
    product: id.optional(),
    days: z.number().int().min(0).max(3650).default(30),
    expiring: z.boolean().default(false),
    /** Часть номера партии или серии, артикула или названия товара. */
    search: z.string().trim().max(100).default(""),
    limit: z.number().int().min(1).max(5000).default(500),
    offset: z.number().int().min(0).max(10_000_000).default(0),
    includeEmpty: z.boolean().default(false),
  }),
  lotMovements: z.object({
    lot: z.string().min(1).max(300),
    limit: z.number().int().min(1).max(1000).default(200),
    offset: z.number().int().min(0).max(10_000_000).default(0),
  }),
};
