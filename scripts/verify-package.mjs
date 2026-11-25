import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { parse } from "parse5";
const { extractFile, listPackage } = createRequire(import.meta.url)("@electron/asar");
const { getCurrentFuseWire, FuseV1Options } = createRequire(import.meta.url)("@electron/fuses");
const build = path.resolve(process.argv[2] || "release");
const destination = process.argv[3];
// Local builds with --publish never do not emit updater metadata. Keep the
// default release check strict; this explicit mode still checks every payload.
const localNoUpdate = process.argv.includes("--local-no-update");
const version = JSON.parse(fs.readFileSync("package.json", "utf8")).version;
const unpacked = path.join(build, "win-unpacked");
const archive = path.join(unpacked, "resources", "app.asar");
// 5.5.3 ships about 24 MB of ASAR and 1.70 MB of startup JS. Small changes
// fit within these budgets, while reinstating the former payload fails CI.
const limits = { asar: 28 * 1024 * 1024, initialRendererJs: 1_800_000 };
const asarBytes = fs.statSync(archive).size;
if (asarBytes > limits.asar) throw new Error(`ASAR size ${asarBytes} exceeds ${limits.asar} bytes`);
const fuseWire = await getCurrentFuseWire(path.join(unpacked, "StoreFlow Business Manager.exe"));
if (fuseWire[FuseV1Options.EnableNodeCliInspectArguments] !== 48)
  throw new Error("Normal production package must disable Node CLI inspector");
const hash = (bytes) =>
  crypto.createHash("sha256").update(bytes).digest("hex").toUpperCase();
const fail = (message) => {
  throw new Error(message);
};
const packed = JSON.parse(
  extractFile(archive, "package.json").toString("utf8"),
);
if (packed.version !== version)
  fail("Packaged version differs from source version");
const activation = JSON.parse(extractFile(archive, "assets/activation-public-key.json").toString("utf8"));
compareActivation();
const packagePaths = listPackage(archive).map(file => file.replaceAll("\\", "/"));
const initialRendererJs = new Set();
function collectInitialScripts(node) {
  const attribute = name => node.attrs?.find(attr => attr.name === name)?.value;
  const source = node.nodeName === "script"
    ? attribute("src")
    : node.nodeName === "link" && attribute("rel") === "modulepreload"
      ? attribute("href")
      : undefined;
  if (source) {
    if (!/^\.\/assets\/[\w.-]+\.js$/.test(source)) fail("Unexpected renderer JavaScript URL: " + source);
    initialRendererJs.add(path.join("dist", "renderer", source.slice(2)));
  }
  node.childNodes?.forEach(collectInitialScripts);
}
collectInitialScripts(parse(extractFile(archive, path.join("dist", "renderer", "index.html")).toString("utf8")));
if (!initialRendererJs.size) fail("Renderer HTML has no JavaScript entry point");
const initialRendererBytes = [...initialRendererJs].reduce((bytes, file) => bytes + extractFile(archive, file).length, 0);
if (initialRendererBytes > limits.initialRendererJs)
  fail(`Initial renderer JavaScript size ${initialRendererBytes} exceeds ${limits.initialRendererJs} bytes`);
const duplicateRuntime = /^\/node_modules\/(?:(?:lucide-react|react|react-dom|scheduler)\/.+|exceljs\/dist\/.+|xlsx\/dist\/xlsx\..+)/;
if (packagePaths.some(file => duplicateRuntime.test(file)))
  fail("Redundant renderer or browser dependency in the Windows package");
for (const file of ["exceljs/excel.js", "exceljs/lib/exceljs.nodejs.js", "xlsx/xlsx.mjs", "xlsx/xlsx.js", "xlsx/dist/cpexcel.js", "xlsx/dist/cpexcel.full.mjs"])
  if (!packagePaths.includes("/node_modules/" + file)) fail("Missing spreadsheet runtime: " + file);
function compareActivation() {
  if (!fs.readFileSync("assets/activation-public-key.json").equals(extractFile(archive, "assets/activation-public-key.json"))) fail("Activation configuration differs");
  if (/PRIVATE KEY/.test(JSON.stringify(activation))) fail("Private activation key in package");
  if (activation.edition || activation.verificationRoot) fail("Verification configuration in a normal release");
  if (listPackage(archive).some(f => /^[/\\](?:local-work|test|scripts|server|license-manager)[/\\]/.test(f))) fail("Owner tooling, server source or local test material in package");
}
function compare(source, bytes) {
  if (!fs.readFileSync(source).equals(bytes))
    fail("Packaged content differs: " + source);
}
const compiled = fs
  .readdirSync("dist", { recursive: true })
  .filter((f) => fs.statSync(path.join("dist", f)).isFile());
for (const file of compiled)
  compare(
    path.join("dist", file),
    extractFile(archive, path.join("dist", file)),
  );
let documents = 0;
let sourceDocuments = 0;
for (const file of fs.readdirSync("docs")) {
  if (!/\.(md|txt|html)$/.test(file) || file === "FINAL_REPORT.md") continue;
  const source = path.join("docs", file);
  const bytes = extractFile(archive, source);
  // The development plan records acceptance results after packaging. Its packaged
  // snapshot must still match the external document shipped by the installer.
  if (file !== "COMMERCIAL_PLAN.md") {
    compare(source, bytes);
    sourceDocuments++;
  }
  compare(path.join(unpacked, source), bytes);
  documents++;
}
compare("README.md", fs.readFileSync(path.join(unpacked, "README.md")));
const names = [
  `StoreFlow-Setup-${version}.exe`,
  `StoreFlow-Portable-${version}.exe`,
  `StoreFlow-Setup-${version}.exe.blockmap`,
  ...(!localNoUpdate || fs.existsSync(path.join(build, "latest.yml")) ? ["latest.yml"] : []),
  "win-unpacked/resources/app.asar",
  "win-unpacked/StoreFlow Business Manager.exe",
];
const files = names.map((file) => {
  const absolutePath = path.join(build, file);
  const bytes = fs.readFileSync(absolutePath);
  if (!bytes.length) fail("Empty artifact: " + absolutePath);
  if (file.endsWith(".exe") && bytes.subarray(0, 2).toString() !== "MZ")
    fail("Invalid PE header: " + absolutePath);
  return { file, absolutePath, bytes: bytes.length, sha256: hash(bytes) };
});
const result = {
  nodeCliInspectorDisabled: true,
  activation: { publicKeyConfigured: Boolean(activation.publicKey), privateKeyShipped: false, verificationEdition: false },
  ok: true,
  version,
  checkedAt: new Date().toISOString(),
  sizes: { asarBytes, initialRendererBytes, limits },
  compiledFilesMatch: compiled.length,
  documentsMatch: documents,
  sourceDocumentsMatch: sourceDocuments,
  postBuildNote:
    "COMMERCIAL_PLAN.md contains post-build acceptance results; its packaged snapshot is retained",
  readmeMatches: true,
  updaterMetadata: fs.existsSync(path.join(build, "latest.yml")) ? "CHECKED" : "NOT GENERATED: local --publish never build",
  files,
};
if (destination)
  fs.writeFileSync(destination, JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result, null, 2));
