import { z } from "zod";
import { id, qty } from "./primitives.js";

export const BULK_TRANSFER_LIMIT = 500;
export const transferSelectionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("all") }).strict(),
  z
    .object({
      kind: z.literal("search"),
      query: z.string().trim().min(1).max(150),
      category: z.string().trim().min(1).max(150).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("category"),
      category: z.string().trim().min(1).max(150),
    })
    .strict(),
  z
    .object({
      kind: z.literal("skus"),
      skus: z
        .array(z.string().trim().min(1).max(100))
        .min(1)
        .max(BULK_TRANSFER_LIMIT),
    })
    .strict(),
]);
export type TransferSelection = z.output<typeof transferSelectionSchema>;
export const bulkTransferInput = z
  .object({
    store: id,
    target: id,
    lotPolicy: z.enum(["fifo", "fefo"]).default("fefo"),
    note: z.string().trim().max(2000).default(""),
    lines: z
      .array(z.object({ product: id, qty: qty.refine((n) => n > 0) }).strict())
      .min(1)
      .max(BULK_TRANSFER_LIMIT),
  })
  .strict();
export type BulkTransferInput = z.output<typeof bulkTransferInput>;
export const bulkTransferActions = {
  bulkTransferItems: z
    .object({
      store: id,
      search: z.string().trim().max(150).default(""),
      category: z.string().trim().max(150).default(""),
      limit: z.number().int().min(1).max(100).default(50),
      offset: z.number().int().min(0).max(1_000_000).default(0),
    })
    .strict(),
  bulkTransferPreview: bulkTransferInput,
  bulkTransferSelect: z
    .object({ store: id, target: id, selection: transferSelectionSchema })
    .strict(),
  bulkTransferPost: bulkTransferInput
    .extend({
      id,
      hash: z.string().regex(/^[a-f0-9]{64}$/),
      confirm: z.literal(true),
    })
    .strict(),
};
export type BulkTransferItem = {
  product: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  qty: number;
  reserved: number;
  available: number;
};
export type BulkTransferPage = { total: number; rows: BulkTransferItem[] };
export type BulkTransferPreview = {
  input: BulkTransferInput;
  from: string;
  to: string;
  hash: string;
  cost: number;
  lines: (BulkTransferItem & {
    sending: number;
    after: number;
    freeAfter: number;
    targetQty: number;
    cost: number;
  })[];
};
