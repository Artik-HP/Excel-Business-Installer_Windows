import { test as base } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";

export const test = base.extend<{ profile: string }>({
  profile: async ({}, use) => {
    const parent = path.resolve("local-work/profiles/ui-tests");
    await fs.mkdir(parent, { recursive: true });
    const profile = await fs.mkdtemp(path.join(parent, "p-"));
    try {
      await use(profile);
    } finally {
      await fs.rm(profile, { recursive: true, maxRetries: 4, retryDelay: 150 });
    }
  },
});
