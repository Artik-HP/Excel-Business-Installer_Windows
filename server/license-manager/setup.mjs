// Owner-only bootstrap. No secret is printed or written inside the application repository.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, generateKeyPairSync } from "node:crypto";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const args = process.argv.slice(2);
const arg = name => { const index = args.indexOf("--" + name); if (index < 0 || !args[index + 1]) throw Error("Missing --" + name); return args[index + 1]; };
try {
  const supplied = arg("directory"); if (!path.isAbsolute(supplied)) throw Error("Use an absolute external directory");
  const directory = path.resolve(supplied);
  const comparable = value => process.platform === "win32" ? value.toLowerCase() : value;
  if (comparable(directory) === comparable(root) || comparable(directory).startsWith(comparable(root) + path.sep)) throw Error("Signing keys and server data must be outside the repository");
  for (let current = directory; current !== path.dirname(current); current = path.dirname(current)) if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) throw Error("Links and junctions are not permitted for signing material");
  if (fs.existsSync(directory)) throw Error("Choose a new directory; existing material is never overwritten");
  if (!fs.existsSync(path.dirname(directory))) throw Error("The parent directory must already exist");
  const serverUrl = arg("server-url"), url = new URL(serverUrl);
  if (url.username || url.password || url.search || url.hash || (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) throw Error("Use HTTPS, or loopback HTTP for local acceptance");
  const passphrase = process.env.STOREFLOW_SIGNING_PASSPHRASE;
  const token = process.env.STOREFLOW_LICENSE_ADMIN_TOKEN;
  if (!passphrase || passphrase.length < 16 || !token || token.length < 32 || !/^[\x21-\x7e]+$/u.test(token)) throw Error("Provide a passphrase of at least 16 characters and a printable admin token of at least 32 characters through the protected process environment");
  const keys = generateKeyPairSync("ed25519", { publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase } });
  fs.mkdirSync(directory, { mode: 0o700 });
  fs.writeFileSync(path.join(directory, "signing.pem"), keys.privateKey, { flag: "wx", mode: 0o600 });
  fs.writeFileSync(path.join(directory, "activation-public-key.json"), JSON.stringify({ publicKey: keys.publicKey, serverUrl: serverUrl.replace(/\/$/, "") }, null, 2), { flag: "wx", mode: 0o600 });
  fs.writeFileSync(path.join(directory, "server.config.json"), JSON.stringify({ directory: path.join(directory, "data"), privateKey: path.join(directory, "signing.pem"), adminTokenHash: createHash("sha256").update(token).digest("hex"), offlineDays: 7 }, null, 2), { flag: "wx", mode: 0o600 });
  process.stdout.write("License Manager configuration created outside the repository. Only activation-public-key.json may be copied to the client. The passphrase and admin token were not stored or printed.\n");
} catch (error) { process.stderr.write((error instanceof Error ? error.message : "Setup failed") + "\n"); process.exitCode = 1; }
