import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { build, Platform, Arch } = require("electron-builder");
const { signingOptions } = require("./signing.cjs");
const root = path.resolve("local-work/stages/20261102-license-system"), qa = process.argv.includes("--qa");
const arg = process.argv.indexOf("--label"), label = arg >= 0 ? process.argv[arg + 1] : qa ? "manager-qa" : "manager";
if (!/^[a-z0-9-]{1,40}$/.test(label)) throw Error("Invalid manager build label");
const directory = path.join(root, label + "-app"), output = path.join(root, label + "-artifacts");
if (fs.existsSync(directory) || fs.existsSync(output)) throw Error("Manager output already exists; preserve it and select a fresh stage");
fs.mkdirSync(path.join(directory, "license-manager"), { recursive: true }); fs.mkdirSync(path.join(directory, "docs"));
fs.cpSync("license-manager", path.join(directory, "license-manager"), { recursive: true });
for (const name of ["LICENSE_MANAGER_GUIDE.md", "LICENSE_SECURITY.md", "LICENSE_SYSTEM_CHANGELOG.md"]) fs.copyFileSync(path.join("docs", name), path.join(directory, "docs", name));
fs.copyFileSync("assets/activation-public-key.json", path.join(directory, "license-manager/client-public.json"));
fs.writeFileSync(path.join(directory, "package.json"), JSON.stringify({ name: "excel-business-license-manager", version: "1.0.0", private: true, description: "Офлайн-выпуск лицензий StoreFlow", author: { name: "StoreFlow" }, main: "license-manager/main.cjs", managerVerification: qa }));
const signing = signingOptions();
await build({ projectDir: directory, targets: Platform.WINDOWS.createTarget(qa ? ["dir"] : ["portable"], Arch.x64), config: {
  appId: "com.storeflow.license-manager", productName: "Excel Business License Manager", electronVersion: "44.9.3", npmRebuild: false, asar: true, compression: "store",
  forceCodeSigning: signing.forceCodeSigning, directories: { output }, files: ["license-manager/**/*", "docs/**/*", "package.json"],
  electronFuses: { runAsNode: false, enableNodeOptionsEnvironmentVariable: false, enableNodeCliInspectArguments: qa, enableEmbeddedAsarIntegrityValidation: true, onlyLoadAppFromAsar: true },
  win: { icon: path.resolve("assets/icon.ico"), signExecutable: signing.signExecutable, ...(signing.signtoolOptions ? { signtoolOptions: signing.signtoolOptions } : {}) },
  portable: { artifactName: "Excel Business License Manager.exe" }, publish: null,
} });
console.log(JSON.stringify({ output, qa, privateMaterialBundled: false }));
