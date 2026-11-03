import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
const stage = path.resolve("local-work/stages/20261102-license-system");
const receipt = JSON.parse(fs.readFileSync(path.join(stage, "OWNER_RECEIPT.json")));
const ownerCode = fs.readFileSync(receipt.keyFile, "utf8").trim();
assert(ownerCode.startsWith("SF1.") && ownerCode.length > 100);
const files = execFileSync("git", ["diff", "--cached", "--name-only", "-z"], { windowsHide: true }).toString().split("\0").filter(Boolean);
assert(files.length > 40);
const checks = [];
for (const file of files) {
  assert(!/^(local-work|test-results|release|dist)\//.test(file), "Generated/local material staged: " + file);
  assert(!/(^|\/)(?:Local State|owner-license\.txt|\.env(?:\..*)?)$|\.(?:sqlite(?:-wal|-shm)?|pfx|p12|key|sflmbackup)$/i.test(file), "Private-state filename staged: " + file);
  const bytes = execFileSync("git", ["show", ":" + file], { windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
  const text = bytes.toString("utf8");
  assert(!text.includes(ownerCode), "Real owner activation code staged: " + file);
  assert(!/-----BEGIN (?:ENCRYPTED |RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:ENCRYPTED |RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(text), "Private key block staged: " + file);
  assert(!/\bsk-(?:proj-|or-v1-)[A-Za-z0-9_-]{24,}/.test(text), "Provider credential-shaped value staged: " + file);
  checks.push({ file, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
}
const result = { ok: true, checkedAt: new Date().toISOString(), files: files.length, actualOwnerCodeAbsent: true, privateKeyBlocksAbsent: true, providerCredentialPatternsAbsent: true, privateStateFilenamesAbsent: true, scope: "Exact staged blobs only; does not certify unrelated historical Git objects", checks };
fs.writeFileSync(path.join(stage, "STAGED_SECURITY.json"), JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify({ ok: true, stagedFilesChecked: files.length, findings: 0, secretValuesPrinted: false }));
