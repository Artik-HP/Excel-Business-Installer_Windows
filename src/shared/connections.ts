import { z } from "zod";
import { webhookUrlProblem } from "./integrations.js";
export const connectionKinds = ["googleSheets", "oneDrive", "rest"] as const;
export const connectionConfig = z
  .object({
    id: z.string().uuid().optional(),
    name: z.string().trim().min(1).max(150),
    provider: z.enum(connectionKinds),
    adapter: z
      .string()
      .regex(/^[a-zA-Z][a-zA-Z0-9_.-]{0,100}$/)
      .optional(),
    clientId: z.string().trim().max(300).default(""),
    tenant: z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9.-]*$/)
      .max(150)
      .default("common"),
    baseUrl: z.string().max(2000).default(""),
  })
  .refine(
    (v) => v.provider !== "rest" || !webhookUrlProblem(v.baseUrl),
    "REST: нужен HTTPS URL без логина/пароля (локальные HTTP-серверы разрешены)",
  );
export type ConnectionConfig = z.output<typeof connectionConfig>;
export type ConnectionInfo = ConnectionConfig & {
  id: string;
  connected: boolean;
  hasSecret: boolean;
  lastError: string | null;
};
export type RemoteInfo = { id: string; name: string; type: string };
const ref = { id: z.string().uuid() };
const remote = {
  ...ref,
  resource: z.string().trim().max(1000).default(""),
  range: z.string().trim().max(300).default("A1:GR50001"),
};
export const connectionActions = {
  connectionSyncList: z.object({}),
  connectionSyncSave: z.object({
    ...remote,
    direction: z.enum(["download", "upload"]),
    confirm: z.literal(true),
  }),
  connectionSyncRun: z.object({
    profile: z.string().uuid(),
    confirm: z.literal(true),
  }),
  connectionList: z.object({}),
  connectionSave: connectionConfig,
  connectionSecret: z.object({ ...ref, value: z.string().max(16000) }),
  connectionAuthorize: z.object(ref),
  connectionDisconnect: z.object(ref),
  connectionInspect: z.object(remote),
  connectionChanges: z.object(remote),
  connectionDownload: z.object(remote),
  connectionUpload: z.object({ ...remote, confirm: z.literal(true) }),
};
export type SyncProfile = {
  id: string;
  connection: string;
  name: string;
  direction: "download" | "upload";
  resource: string;
  range: string;
  fileName: string;
  lastRun: { at: string; ok: boolean; message: string } | null;
};
/** The file transfer can complete even if its local history cannot be saved. */
export type SyncRunResult = { fileName: string; rows?: number | null; warning?: string };
