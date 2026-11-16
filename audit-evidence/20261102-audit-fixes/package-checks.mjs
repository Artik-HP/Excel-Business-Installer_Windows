import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { extractFile } = require("@electron/asar");
const { getCurrentFuseWire, FuseV1Options } = require("@electron/fuses");
const stage = path.resolve("local-work/stages/20261102-audit-fixes");
const sha = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex").toUpperCase();
const normal = path.join(stage, "artifacts-final/win-unpacked"), msi = path.join(stage, "artifacts-msi/win-unpacked"), verification = path.join(stage, "verification/win-unpacked");
const payloads = [normal, msi, verification].map(root => path.join(root, "resources/app.asar"));
const compiled = fs.readdirSync("dist", { recursive: true }).filter(file => fs.statSync(path.join("dist", file)).isFile());
for (const file of compiled) for (const payload of payloads) assert(fs.readFileSync(path.join("dist", file)).equals(extractFile(payload, path.join("dist", file))), file);
for (const payload of payloads) assert.equal(JSON.parse(extractFile(payload, "package.json").toString()).version, "5.4.1");
const wires = await Promise.all([normal, msi, verification].map(root => getCurrentFuseWire(path.join(root, "StoreFlow Business Manager.exe"))));
assert.equal(wires[0][FuseV1Options.EnableNodeCliInspectArguments], 48);
assert.equal(wires[1][FuseV1Options.EnableNodeCliInspectArguments], 48);
assert.equal(wires[2][FuseV1Options.EnableNodeCliInspectArguments], 49);
const msiFile = path.join(stage, "artifacts-msi/StoreFlow Business Manager 5.4.1.msi");
assert.equal(fs.readFileSync(msiFile).subarray(0, 8).toString("hex"), "d0cf11e0a1b11ae1");
const result = { ok: true, checkedAt: new Date().toISOString(), compiledFilesIdenticalAcrossAllThreeUnpackedBuilds: compiled.length,
  normalAndMsiUnpackedAsarIdentical: sha(payloads[0]) === sha(payloads[1]), normalAsarSHA256: sha(payloads[0]), msiUnpackedAsarSHA256: sha(payloads[1]),
  nodeCliInspector: { normal: false, msi: false, verification: true }, fuseWires: wires,
  msi: { file: msiFile, bytes: fs.statSync(msiFile).size, sha256: sha(msiFile), compoundDocumentHeaderValid: true, installed: false },
  note: "MSI builder output and its unpacked runtime were checked; administrative extraction and Windows installation were not performed" };
fs.writeFileSync(path.join(stage, "PACKAGE_ADDITIONAL.json"), JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result, null, 2));
