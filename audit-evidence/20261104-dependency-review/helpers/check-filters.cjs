const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const root = process.cwd();
const { FileMatcher } = require("app-builder-lib/out/fileMatcher.js");
const config = require(path.join(root, "electron-builder.cjs"));
const matcher = new FileMatcher(root, path.join(__dirname, "filter-output"), text => text, config.files).createFilter();
const cases = [
  ["dist/main/main.js", true],
  ["dist/renderer/index.html", true],
  ["assets/activation-public-key.json", true],
  ["docs/LICENSE_SECURITY.md", true],
  ["docs/USER_MANUAL_RU.html", true],
  ["docs/FINAL_REPORT.md", false],
  ["local-work/owner-license.txt", false],
  ["license-manager/main.cjs", false],
  ["server/license-manager/server.mjs", false],
  ["test/full-audit-regressions.test.ts", false],
];
for (const [name, expected] of cases) assert.equal(matcher(path.join(root, name), { isDirectory: () => false }), expected, name);
const legacy = ["@electron/asar", "dir-compare", "filelist", "glob", "readdir-glob"].map(name => {
  const scoped = createRequire(require.resolve(name));
  const version = scoped("minimatch/package.json").version;
  assert.match(version, /^(3|5)\./, name + " must retain its legacy API");
  assert.equal(typeof scoped("minimatch"), "function");
  return { consumer: name, version };
});
const modern = ["app-builder-lib", "@electron/universal", "@eslint/config-array", "@typescript-eslint/typescript-estree", "eslint"].map(name => {
  const scoped = createRequire(require.resolve(name));
  const version = scoped("minimatch/package.json").version;
  assert.equal(version, "11.0.3", name);
  assert.equal(new (scoped("minimatch").Minimatch)("**/*.js", { dot: true }).match("a/b.js"), true);
  return { consumer: name, version };
});
const receipt = { ok: true, fileFilterCases: cases.length, modern, legacy };
fs.writeFileSync(path.join(__dirname, "FILTER_COMPATIBILITY.json"), JSON.stringify(receipt, null, 2) + "\n");
console.log(JSON.stringify(receipt, null, 2));
