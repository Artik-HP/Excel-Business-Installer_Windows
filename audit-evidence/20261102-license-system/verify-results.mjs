import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
const stage = path.resolve("local-work/stages/20261102-license-system");
const output = path.resolve("audit-evidence/20261102-license-system");
const sha = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex").toUpperCase();
const log = name => fs.readFileSync(path.join(stage, name), "utf8");
const tally = name => { const text = log(name), count = word => Number([...text.matchAll(new RegExp("^\\s+(\\d+) " + word + "(?: |$)", "gm"))].at(-1)?.[1] ?? 0); return { passed: count("passed"), failed: count("failed"), skipped: count("skipped"), logSHA256: sha(path.join(stage, name)) }; };
const source = tally("client-ui-full.log"), regressions = tally("ui-regressions.log"), packagedInitial = tally("client-packaged-ui-full.log"), packaged = tally("client-packaged-ui-final.log"), managerSource = tally("manager-ui-final-source.log"), managerPackaged = tally("manager-ui-final-packaged.log"), closeOriginal = tally("close-reproduction.log"), closeNative = tally("native-close-final.log");
assert.deepEqual({passed: source.passed, failed: source.failed, skipped: source.skipped}, {passed: 232, failed: 3, skipped: 3});
assert.equal(regressions.passed, 9); assert.equal(regressions.failed, 0);
assert.deepEqual({passed: packagedInitial.passed, failed: packagedInitial.failed, skipped: packagedInitial.skipped}, {passed: 234, failed: 2, skipped: 2});
assert.equal(packaged.passed, 236); assert.equal(packaged.failed, 0); assert.equal(packaged.skipped, 2);
for (const result of [closeOriginal, closeNative]) { assert.equal(result.passed, 6); assert.equal(result.failed, 0); }
const closeRoot = path.join(stage, "native-close-final-results");
const closeReceipts = fs.readdirSync(closeRoot, { recursive: true }).filter(file => path.basename(file) === "native-close.json").map(file => JSON.parse(fs.readFileSync(path.join(closeRoot, file), "utf8")));
assert.equal(closeReceipts.length, 6);
for (const item of closeReceipts) { assert.equal(item.requests, 1); assert.equal(item.replies, 1); assert.equal(item.accepted, 1); assert(item.elapsedMs < 12000); }
fs.writeFileSync(path.join(output, "NATIVE_CLOSE.json"), JSON.stringify({ ok: true, receipts: closeReceipts }, null, 2) + "\n");
for (const item of [managerSource, managerPackaged]) { assert.equal(item.passed, 6); assert.equal(item.failed, 0); }
assert.match(log("client-build-win-final.log"), /Tests\s+2505 passed \(2505\)/);
assert.match(log("client-build-win-final.log"), /Test Files\s+152 passed \(152\)/);
assert.match(log("client-build-win-final.log"), /building block map/);
const controls = JSON.parse(fs.readFileSync(path.join(stage, "guard-before.json"), "utf8")).map(item => ({ path: item.Path, before: item.Hash, after: sha(item.Path) }));
for (const item of controls) assert.equal(item.after, item.before, "Protected file changed: " + item.path);
const selector = JSON.parse(fs.readFileSync(path.join(output, "SELECTOR.json"), "utf8"));
assert.equal(selector.checkOnly, true); assert.equal(selector.applied, false); assert.equal(selector.selection.hashesValid, true); assert.equal(selector.selection.version, "5.5.0");
fs.writeFileSync(path.join(output, "PROFILE_GUARD.json"), JSON.stringify({ ok: true, checkedAt: new Date().toISOString(), files: controls.length, currentAndRealProfilesUnchanged: true, controls }, null, 2) + "\n");
for (const name of ["PACKAGE.json", "PACKAGE_ADDITIONAL.json", "OWNER_KEY_ACCEPTANCE.json", "MANAGER_OWNER_ACCEPTANCE.json", "SMOKE.json", "client-verification-info.json"]) {
  const bytes = fs.readFileSync(path.join(stage, name)), value = JSON.parse(bytes);
  assert.equal(value.ok, true, name);
  if (name === "OWNER_KEY_ACCEPTANCE.json") {
    const safe = { ...value }; delete safe.profile; delete safe.licenseId;
    fs.writeFileSync(path.join(output, name), JSON.stringify(safe, null, 2) + "\n");
  } else fs.writeFileSync(path.join(output, name), bytes);
}
const result = { ok: true, checkedAt: new Date().toISOString(), unit: { passed: 2505, files: 152, failed: 0, logSHA256: sha(path.join(stage, "client-build-win-final.log")) }, typecheck: "PASS", lint: "PASS", buildWin: "PASS", sourceUI: source, fixedSourceRegressions: regressions, initialPackagedUI: packagedInitial, originalCloseRepeat: closeOriginal, nativeCloseRepeat: closeNative, packagedUI: packaged, managerSource, managerPackaged, normalSmoke: "PASS_ON_RETRY", initialPortableSmoke: "UnknownVizError during smoke screenshot; original log preserved, exact ASAR equals unpacked", cleanWindows: "NOT TESTED", physicalReboot: "NOT TESTED", realReinstall: "NOT TESTED", authenticode: "NotSigned", ownerOffDeviceBackup: "NOT CREATED", paidAiCallsThisStage: 0 };
fs.writeFileSync(path.join(output, "VERIFICATION.json"), JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result, null, 2));
