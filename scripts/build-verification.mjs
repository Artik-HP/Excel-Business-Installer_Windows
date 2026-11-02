// Creates a visibly marked, isolated verification artifact; restores the owner's public configuration.
// No test private key is written to disk or included in either package.
import fs from "node:fs";
import path from "node:path";
import { generateKeyPairSync, randomUUID, sign, createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
const { extractFile } = createRequire(import.meta.url)("@electron/asar");
const root = path.resolve(process.env.STOREFLOW_VERIFICATION_STAGE || "local-work/stages/20261102-commercial"), file = path.resolve("assets/activation-public-key.json");
if (!root.toLowerCase().startsWith(path.resolve("local-work/stages").toLowerCase() + path.sep)) throw new Error("Verification output must remain inside local-work/stages");
fs.mkdirSync(root, { recursive: true });
const label = process.argv[2] ?? "verification";
if (!/^[a-z0-9-]{1,60}$/.test(label)) throw new Error("Invalid verification directory label");
const original = fs.readFileSync(file), out = path.join(root, label), anchors = path.join(root, label + "-anchors");
if (fs.existsSync(out)) throw new Error("Verification directory already exists; preserve it and select a new stage before rebuilding");
const keys = generateKeyPairSync("ed25519"), publicKey = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
const body = Buffer.from(JSON.stringify({ product: "StoreFlow", version: 1, id: randomUUID(), owner: "Синтетическая проверочная лицензия", issuedAt: new Date().toISOString() })).toString("base64url");
const code = `SF1.${body}.${sign(null, Buffer.from(body), keys.privateKey).toString("base64url")}`;
const codeFile = path.join(root, label + "-license.txt");
fs.writeFileSync(codeFile, code + "\n", { flag: "wx", mode: 0o600 });
try {
  fs.writeFileSync(file, JSON.stringify({ publicKey, edition: "verification", verificationRoot: anchors }, null, 2) + "\n");
  const result = spawnSync(process.execPath, [path.resolve("node_modules/electron-builder/out/cli/cli.js"), "--config", "electron-builder.cjs", "--win", "--x64", "--dir", "--publish", "never"], { env: { ...process.env, STOREFLOW_BUILD_OUT: out, STOREFLOW_VERIFICATION_BUILD: "1" }, stdio: "inherit", windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error("Verification packaging failed: " + result.status);
} finally { fs.writeFileSync(file, original); }
const candidate = path.join(path.resolve(process.env.STOREFLOW_VERIFICATION_CANDIDATE || path.join(root, "artifacts-release")), "win-unpacked/resources/app.asar"), verified = path.join(out, "win-unpacked/resources/app.asar");
const compiled = fs.readdirSync("dist", { recursive: true }).filter(f => fs.statSync(path.join("dist", f)).isFile());
for (const item of compiled) if (!extractFile(candidate, path.join("dist", item)).equals(extractFile(verified, path.join("dist", item)))) throw new Error("Verification code differs from candidate: " + item);
const configuration = JSON.parse(extractFile(candidate, "assets/activation-public-key.json").toString());
if (configuration.edition || configuration.verificationRoot || !extractFile(candidate, "assets/activation-public-key.json").equals(original)) throw new Error("Candidate must retain the owner's original production configuration; it must not use verification material");
fs.writeFileSync(path.join(root, label + "-info.json"), JSON.stringify({ ok: true, executable: path.join(out, "win-unpacked/StoreFlow Business Manager.exe"), anchorRoot: anchors, codeFile, compiledFilesIdentical: compiled.length, privateKeyWritten: false, candidateKeyConfigured: Boolean(configuration.publicKey), candidateVerificationEdition: false, disposablePublicKeySHA256: createHash("sha256").update(publicKey).digest("hex") }, null, 2) + "\n");
console.log("Verification artifact created; compiled code equals candidate. Production public configuration restored. Test code and private key were not printed.");
