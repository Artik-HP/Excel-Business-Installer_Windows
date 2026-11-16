import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url), JSZip = require("jszip");
const stage = path.dirname(fileURLToPath(import.meta.url));
const source = path.resolve("."), destination = path.join(stage, "delta-check");
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
if (fs.existsSync(destination)) throw Error("Delta verification destination already exists");
const manifest = JSON.parse(fs.readFileSync("local-work/archives/20261104-dependency-review-initial/MANIFEST.json"));
const zip = await JSZip.loadAsync(fs.readFileSync("local-work/archives/20261104-dependency-review-initial/SOURCE.zip"), { checkCRC32: true });
const allowed = new Set(["package.json", "package-lock.json", "docs/RELEASE_NOTES.md", "docs/TEST_REPORT.md", "HANDOFF.md"]);
const delta = new JSZip(), changes = [];
for (const entry of manifest.files) {
  const current = fs.readFileSync(path.join(source, entry.path));
  if (sha(current) !== entry.sha256) {
    if (!allowed.has(entry.path)) throw Error("Unexpected source change: " + entry.path);
    delta.file("after/" + entry.path, current);
    const previous = await zip.file(entry.path).async("nodebuffer");
    delta.file("before/" + entry.path, previous);
    changes.push({ path: entry.path, before: entry.sha256, after: sha(current) });
  }
}
fs.mkdirSync(destination);
for (const entry of manifest.files) {
  const target = path.resolve(destination, entry.path);
  if (!target.startsWith(destination + path.sep)) throw Error("Unsafe source snapshot entry");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, await zip.file(entry.path).async("nodebuffer"), { flag: "wx" });
}
const deltaBytes = await delta.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
fs.writeFileSync(path.join(stage, "DELTA.zip"), deltaBytes, { flag: "wx" });
const restoredDelta = await JSZip.loadAsync(deltaBytes, { checkCRC32: true });
for (const change of changes) {
  const target = path.join(destination, change.path);
  if (sha(fs.readFileSync(target)) !== change.before) throw Error("Delta precondition mismatch");
  fs.writeFileSync(target, await restoredDelta.file("after/" + change.path).async("nodebuffer"));
}
for (const entry of manifest.files) {
  if (sha(fs.readFileSync(path.join(destination, entry.path))) !== sha(fs.readFileSync(path.join(source, entry.path)))) throw Error("Delta restored tree differs: " + entry.path);
}
const receipt = { ok: true, baselineSourceFiles: manifest.files.length, changedFiles: changes, allCapturedFilesMatch: true, originalFilesIncluded: true, archiveSHA256: sha(deltaBytes), restorationDirectory: destination };
fs.writeFileSync(path.join(stage, "DELTA_VERIFIED.json"), JSON.stringify(receipt, null, 2) + "\n");
console.log(JSON.stringify(receipt, null, 2));
