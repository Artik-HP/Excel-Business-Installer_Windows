import { z } from "zod";

export const updateActions = {
  updateCheck: z.object({}).strict(),
  updateDownload: z.object({ asset: z.number().int().positive().safe() }).strict(),
  updateInstall: z.object({ download: z.string().uuid(), confirmed: z.literal(true) }).strict(),
  diagnosticsExport: z.object({}).strict(),
};
export type ReleaseAsset = { id: number; name: string; bytes: number; sha256: string | null };
export type UpdateRelease = {
  version: string; current: string; available: boolean; publishedAt: string;
  notes: string; url: string; assets: ReleaseAsset[];
};
export type UpdateDownload = {
  id: string; name: string; bytes: number; sha256: string;
  signature: "valid" | "unsigned" | "invalid" | "unavailable";
  publisher: string | null;
};
