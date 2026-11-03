import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
const require = createRequire(import.meta.url);
const JSZip = require("jszip");
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const stage = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const zip = await JSZip.loadAsync(fs.readFileSync("local-work/archives/20261104-dependency-review-initial/SOURCE.zip"), { checkCRC32: true });
const before = JSON.parse(await zip.file("package-lock.json").async("string"));
const after = JSON.parse(fs.readFileSync("package-lock.json", "utf8"));
const changes = [];
for (const name of [...new Set([...Object.keys(before.packages), ...Object.keys(after.packages)])].sort()) {
  if (!name || JSON.stringify(before.packages[name]) === JSON.stringify(after.packages[name])) continue;
  const old = before.packages[name], current = after.packages[name];
  changes.push({ path: name, before: old?.version ?? null, after: current?.version ?? null, devBefore: old?.dev ?? null, devAfter: current?.dev ?? null });
}
const runtimeEntries = lock => Object.entries(lock.packages).filter(([name, value]) => name && !value.dev).map(([name, value]) => [name, value]);
const runtimeGraphUnchanged = JSON.stringify(runtimeEntries(before)) === JSON.stringify(runtimeEntries(after));
const oldApi = require("./minimatch-candidate/node_modules/minimatch");
const actualApi = require("minimatch");
const modernVersions = Object.entries(after.packages).filter(([name]) => /node_modules\/minimatch$/.test(name)).map(([name, value]) => ({ path: name, version: value.version, dev: Boolean(value.dev) }));
if (modernVersions.some(value => /^(9|10)\./.test(value.version)) || !runtimeGraphUnchanged || actualApi !== oldApi && typeof actualApi.Minimatch !== "function") throw Error("Dependency scope verification failed");
const receipt = { ok: true, sourceSnapshot: "local-work/archives/20261104-dependency-review-initial", oldLockSHA256: sha(await zip.file("package-lock.json").async("nodebuffer")), newLockSHA256: sha(fs.readFileSync("package-lock.json")), runtimeGraphUnchanged, changes, minimatch: modernVersions };
fs.writeFileSync(path.join(stage, "DEPENDENCY_IMPACT.json"), JSON.stringify(receipt, null, 2) + "\n");
console.log(JSON.stringify(receipt, null, 2));
