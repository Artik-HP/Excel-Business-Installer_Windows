import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { extractFile, listPackage } = require("@electron/asar");
const { getCurrentFuseWire, FuseV1Options } = require("@electron/fuses");
const stage = path.resolve("local-work/stages/20261102-license-system");
const production = path.join(stage, "client-release/win-unpacked/resources/app.asar");
const publicBytes = fs.readFileSync("assets/activation-public-key.json");
const publicConfig = JSON.parse(publicBytes);
assert(publicConfig.publicKey && !publicConfig.edition && !publicConfig.verificationRoot);
assert(extractFile(production, "assets/activation-public-key.json").equals(publicBytes));
const managerFiles = fs.readdirSync("license-manager", { recursive: true }).filter(file => fs.statSync(path.join("license-manager", file)).isFile());
const documents = ["LICENSE_MANAGER_GUIDE.md", "LICENSE_SECURITY.md", "LICENSE_SYSTEM_CHANGELOG.md"];
const managerResults = [];
for (const [label, qa] of [["manager-complete", false], ["manager-complete-qa", true]]) {
  const root = path.join(stage, label + "-artifacts/win-unpacked");
  const archive = path.join(root, "resources/app.asar");
  for (const file of managerFiles) assert(extractFile(archive, path.join("license-manager", file)).equals(fs.readFileSync(path.join("license-manager", file))), label + ": " + file);
  for (const file of documents) assert(extractFile(archive, "docs/" + file).equals(fs.readFileSync("docs/" + file)), label + ": " + file);
  assert(extractFile(archive, "license-manager/client-public.json").equals(publicBytes));
  const metadata = JSON.parse(extractFile(archive, "package.json").toString());
  assert.equal(metadata.managerVerification, qa);
  assert.equal(metadata.version, "1.0.0");
  const expected = new Set(["package.json", "license-manager/client-public.json", ...managerFiles.map(f => "license-manager/" + f.replaceAll("\\", "/")), ...documents.map(f => "docs/" + f)]);
  const files = listPackage(archive).map(f => f.replaceAll("\\", "/").replace(/^\//, "")).filter(f => { try { extractFile(archive, path.normalize(f)); return true; } catch { return false; } });
  for (const file of files) assert(expected.has(file), "Unexpected bundled manager file: " + file);
  assert.equal(files.length, expected.size);
  const fuses = await getCurrentFuseWire(path.join(root, "Excel Business License Manager.exe"));
  assert.equal(fuses[FuseV1Options.EnableNodeCliInspectArguments], qa ? 49 : 48);
  assert.equal(fuses[FuseV1Options.RunAsNode], 48);
  assert.equal(fuses[FuseV1Options.EnableNodeOptionsEnvironmentVariable], 48);
  assert.equal(fuses[FuseV1Options.EnableEmbeddedAsarIntegrityValidation], 49);
  assert.equal(fuses[FuseV1Options.OnlyLoadAppFromAsar], 49);
  managerResults.push({ label, qa, sourceFilesIdentical: managerFiles.length, documentsIdentical: documents.length, bundledFiles: files, privateProfileBundled: false, inspectorEnabled: qa });
}
assert(!listPackage(production).some(file => /(^|[/\\])(license-manager|server|local-work)([/\\]|$)|owner-license\.txt|licenses\.sqlite/i.test(file)));
const clientFiles = fs.readdirSync("dist", { recursive: true }).filter(file => fs.statSync(path.join("dist", file)).isFile());
const verification = path.join(stage, "client-verification/win-unpacked/resources/app.asar");
for (const file of clientFiles) {
  assert(extractFile(production, path.join("dist", file)).equals(fs.readFileSync(path.join("dist", file))));
  assert(extractFile(production, path.join("dist", file)).equals(extractFile(verification, path.join("dist", file))));
}
const result = { ok: true, checkedAt: new Date().toISOString(), publicKeySHA256: createHash("sha256").update(publicConfig.publicKey).digest("hex"), clientCompiledFilesIdentical: clientFiles.length, clientGeneratorExcluded: true, managerResults };
fs.writeFileSync(path.join(stage, "PACKAGE_ADDITIONAL.json"), JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result, null, 2));
