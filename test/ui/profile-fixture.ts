import { test as base } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

export const test = base.extend<{ profile: string }>({
  profile: async ({}, use) => {
    const profile = await fs.mkdtemp(path.join(os.tmpdir(), "sf-ui-"));
    try {
      await use(profile);
    } finally {
      await fs.rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
    }
  },
});
