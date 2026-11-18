import { z } from "zod";

export const backupPolicy = z.object({
  enabled: z.boolean().default(false),
  intervalHours: z.number().int().min(1).max(168).default(24),
  keepDays: z.number().int().min(1).max(3650).default(30),
  keepCount: z.number().int().min(1).max(1000).default(30),
  maxMiB: z.number().int().min(32).max(102400).default(2048),
}).strict();
export type BackupPolicy = z.output<typeof backupPolicy>;
export const backupComponents = ["database", "preferences", "templates", "files"] as const;
export type BackupComponent = typeof backupComponents[number];
const backupId = z.string().min(1).max(180).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*\.(?:sfbackup|sqlite)$/);
export const backupCenterActions = {
  backupCenterList: z.object({}).strict(),
  // Selected Excel paths are supplied only by the native main dialog, never renderer JSON.
  backupCenterCreate: z.object({ includeFiles: z.boolean().default(false) }).strict(),
  backupCenterVerify: z.object({ id: backupId }).strict(),
  backupCenterPreview: z.object({ id: backupId }).strict(),
  backupCenterRestore: z.object({
    token: z.string().uuid(),
    components: z.array(z.enum(backupComponents)).min(1).max(4),
    confirmed: z.literal(true),
  }).strict(),
  backupCenterPolicy: z.object({ policy: backupPolicy.optional() }).strict(),
};
export type BackupEntry = {
  id: string;
  created: string;
  bytes: number;
  automatic: boolean;
  format: "bundle" | "sqlite";
};
export type BackupList = { items: BackupEntry[]; policy: BackupPolicy; totalBytes: number; lastError: string | null };
export type BackupPreview = {
  id: string;
  token: string;
  sha256: string;
  created: string;
  verifiedAt: string;
  kind: "real" | "demo";
  schema: number;
  components: BackupComponent[];
  counts: { products: number; documents: number; templates: number; files: number; preferences: number };
  files: string[];
  warnings: string[];
};
export type BackupRestoreResult = {
  restored: BackupComponent[];
  archiveCreated: string;
  restoredAt: string;
  rollback: string | null;
  recoveredFiles: string[];
};
