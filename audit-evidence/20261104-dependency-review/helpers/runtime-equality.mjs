import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
const require = createRequire(import.meta.url), { getRawHeader, extractFile } = require("@electron/asar");
const stage = path.dirname(fileURLToPath(import.meta.url));
const before = path.resolve("local-work/stages/20261103-c3/artifacts-release/win-unpacked/resources/app.asar");
const after = path.join(stage, "artifacts-release/win-unpacked/resources/app.asar");
const sha = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const names = archive => {
  const result = [];
  const visit = (node, prefix = "") => {
    if (node.files) for (const [name, child] of Object.entries(node.files)) visit(child, prefix ? prefix + "/" + name : name);
    else result.push(prefix);
  };
  visit(getRawHeader(archive).header);
  return result.sort();
};
const allOldNames = names(before), allNewNames = names(after);
const oldNames = allOldNames.filter(name => /^(?:dist|node_modules)\//.test(name));
const newNames = allNewNames.filter(name => /^(?:dist|node_modules)\//.test(name));
if (JSON.stringify(oldNames) !== JSON.stringify(newNames)) throw Error("Runtime archive file list changed");
for (const name of oldNames) {
  const native = path.join(...name.split("/"));
  if (!extractFile(before, native).equals(extractFile(after, native))) throw Error("Runtime payload changed: " + name);
}
const activation = path.join("assets", "activation-public-key.json");
if (!extractFile(before, activation).equals(extractFile(after, activation))) throw Error("Production public configuration changed");
if (JSON.stringify(allOldNames) !== JSON.stringify(allNewNames)) throw Error("Archive file membership changed");
const changedPayloadFiles = [];
for (const name of allOldNames) {
  const native = path.join(...name.split("/"));
  if (!extractFile(before, native).equals(extractFile(after, native))) changedPayloadFiles.push(name);
}
if (JSON.stringify(changedPayloadFiles) !== JSON.stringify(["docs/RELEASE_NOTES.md", "docs/TEST_REPORT.md", "package.json"])) throw Error("Unexpected packaged payload changes: " + changedPayloadFiles.join(", "));
const receipt = { ok: true, comparedFiles: oldNames.length, compiledFiles: oldNames.filter(name => name.startsWith("dist/")).length, runtimeDependencyFiles: oldNames.filter(name => name.startsWith("node_modules/")).length, everyRuntimeFileIdentical: true, productionPublicConfigurationIdentical: true, archiveFilesCompared: allOldNames.length, changedPayloadFiles, c3AsarSHA256: sha(before), c4AsarSHA256: sha(after) };
fs.writeFileSync(path.join(stage, "RUNTIME_EQUALITY.json"), JSON.stringify(receipt, null, 2) + "\n");
console.log(JSON.stringify(receipt, null, 2));
