import { z } from "zod";
import { id } from "./primitives.js";

export const insightsActions = {
  attention: z.object({
    store: id.optional(), issue: z.string().max(300).optional(),
    criticalOnly: z.boolean().optional(),
    soonDays: z.number().int().min(0).max(365).default(30),
    limit: z.number().int().min(1).max(500).default(100),
  }),
  insightDocument: z.object({id}),
  productStory: z.object({ product: id, store: id, from: z.string().datetime().optional(), to: z.string().datetime().optional(), limit: z.number().int().min(1).max(500).default(100) }).refine(v => !v.from || !v.to || v.from <= v.to, "Начало периода позже конца"),
  catalogQuality: z.object({ limit: z.number().int().min(1).max(200).default(50) }),
  catalogQualityExport: z.object({}),
};

export type AttentionKind = "low" | "reservation" | "expired" | "soon" | "automation" | "purchase";
export type AttentionItem = {
  id: string; kind: AttentionKind; severity: "warning" | "critical";
  entity: string; name: string; store: string | null; storeName: string;
  product: string | null; sku: string; qty: number | null; threshold: number | null;
  unit: string; date: string | null;
};
export type AttentionResult = {
  checkedAt: string; revision: string; store: string | null; soonDays: number;
  total: number; objects: number; rows: AttentionItem[]; sources: string[];
};
export type StoryMovement = { id: number; document: string; kind: string; status: string; reference: string | null; created: string; qty: number; value: number; balance: number };
export type ProductStory = {
  checkedAt: string; revision: string; product: { id: string; sku: string; name: string; unit: string };
  store: { id: string; name: string }; from: string | null; to: string | null;
  opening: number; change: number; closing: number; openingValue: number; changeValue: number; closingValue: number;
  current: { physical: number; value: number; reserved: number; available: number; incoming: number; expected: number };
  total: number; movements: StoryMovement[];
  unknownTimes: number;
  reservations: { id: string; qty: number; until: string | null }[]; reservationTotal: number;
  lots: { id: string; code: string; expiry: string | null; qty: number }[]; lotTotal: number;
  incoming: { id: string; qty: number }[]; incomingTotal: number;
  expected: { id: string; number: string; qty: number; expected: string | null }[] | null; expectedTotal: number | null;
};
export type QualityRule = "supplier" | "offer" | "margin" | "policy";
export type QualityResult = {
  checkedAt: string; revision: string; checked: number;
  integrity: { version: number; issues: string[] };
  rules: { id: QualityRule; count: number; status: "clear" | "warning" | "notApplicable"; applicable: number; rows: { id: string; sku: string; name: string; price: number; cost: number; costSource:"stock"|"catalog" }[] }[];
};
