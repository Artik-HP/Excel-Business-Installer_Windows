import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { onTestFinished } from "vitest";

// onTestFinished runs after afterEach has closed the test’s database and services.
export function unitDirectory(prefix: string): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  onTestFinished(() => fs.rmSync(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }));
  return directory;
}
