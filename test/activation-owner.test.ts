import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { validateLicense } from "../src/core/licensing";
describe("owner's offline issuance utility", () => {
  it("creates encrypted disposable keys, issues a perpetual signed code, verifies without printing secrets", () => {
    const root = path.resolve("local-work/stages/20261101-hover-trial/owner-tests"); fs.mkdirSync(root, { recursive: true });
    const dir = fs.mkdtempSync(path.join(root, "keys-")), privateFile = path.join(dir, "private.pem"), publicFile = path.join(dir, "public.json"), codeFile = path.join(dir, "code.txt");
    const env = { ...process.env, STOREFLOW_SIGNING_PASSPHRASE: "disposable-unit-passphrase-only" };
    const run = (...args: string[]) => execFileSync(process.execPath, ["scripts/activation-owner.mjs", ...args], { env, encoding: "utf8", windowsHide: true });
    const created = run("keys", "--private", privateFile, "--public", publicFile);
    expect(fs.readFileSync(privateFile, "utf8")).toContain("ENCRYPTED PRIVATE KEY");
    const issued = run("issue", "--private", privateFile, "--owner", "Тестовый владелец", "--out", codeFile);
    const checked = run("verify", "--public", publicFile, "--code-file", codeFile);
    expect([created, issued, checked].join(" ")).not.toContain("SF1.");
    expect([created, issued, checked].join(" ")).not.toContain(env.STOREFLOW_SIGNING_PASSPHRASE);
    const payload = validateLicense(fs.readFileSync(codeFile, "utf8"), JSON.parse(fs.readFileSync(publicFile, "utf8")).publicKey, Date.now());
    expect(payload.owner).toBe("Тестовый владелец"); expect(payload.expiresAt).toBeUndefined();
    expect(() => run("issue", "--private", privateFile, "--owner", "Другой", "--out", codeFile)).toThrow();
  });
});
