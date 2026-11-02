import type { Server } from "node:http";
export type Statement = { text: string; params: unknown[] };
export type Query = (text: string, params: unknown[]) => Promise<Record<string, unknown>[]>;
export function createBridge(options: { token: string; query: Query; transaction: (statements: Statement[]) => Promise<Record<string, unknown>[][]>; now?: () => number }): Server;
export const MIGRATION_SQL: string[];
export function snapshotHash(snapshot: unknown): string;
export function snapshotProblem(snapshot: unknown): string | null;
export function main(): Promise<void>;
