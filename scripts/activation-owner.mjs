// Owner-only offline utility. This script is NOT part of the Windows package.
import fs from "node:fs";
import path from "node:path";
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID, sign, verify } from "node:crypto";
const [command, ...args] = process.argv.slice(2);
const value = name => { const i = args.indexOf(`--${name}`); return i < 0 ? undefined : args[i + 1]; };
const required = name => { const v = value(name); if (!v) throw new Error(`Укажите --${name}`); return v; };
const save = (file, text) => { fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true }); fs.writeFileSync(file, text, { flag: "wx", mode: 0o600 }); };
try {
  if (command === "keys") {
    const privateFile = required("private"), publicFile = required("public");
    const passphrase = process.env.STOREFLOW_SIGNING_PASSPHRASE;
    if (!passphrase || passphrase.length < 16) throw new Error("Задайте STOREFLOW_SIGNING_PASSPHRASE (не менее 16 символов) в защищённой оболочке; значение не выводится.");
    const keys = generateKeyPairSync("ed25519", { publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase } });
    if (fs.existsSync(privateFile) || fs.existsSync(publicFile)) throw new Error("Файл ключа уже существует. Ключи не перезаписываются.");
    save(privateFile, keys.privateKey); save(publicFile, JSON.stringify({ publicKey: keys.publicKey }, null, 2) + "\n");
    console.log("Ключи созданы. Закрытый ключ зашифрован; сохраните его и пароль отдельно. В приложение передаётся только public JSON.");
  } else if (command === "issue") {
    const key = createPrivateKey({ key: fs.readFileSync(required("private")), passphrase: process.env.STOREFLOW_SIGNING_PASSPHRASE });
    if (key.asymmetricKeyType !== "ed25519") throw new Error("Требуется ключ Ed25519");
    const owner = required("owner"); if (!owner.trim() || owner.length > 200) throw new Error("Владелец: от 1 до 200 символов");
    const payload = { product: "StoreFlow", version: 1, id: randomUUID(), owner, issuedAt: new Date().toISOString() };
    const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
    save(required("out"), `SF1.${body}.${sign(null, Buffer.from(body), key).toString("base64url")}\n`);
    console.log("Бессрочный код записан в указанный файл. Передайте клиенту содержимое файла целиком. Код не печатается в журнал.");
  } else if (command === "verify") {
    const key = createPublicKey(JSON.parse(fs.readFileSync(required("public"), "utf8")).publicKey);
    const [prefix, body, signature, extra] = fs.readFileSync(required("code-file"), "utf8").trim().split(".");
    if (prefix !== "SF1" || !body || !signature || extra || key.asymmetricKeyType !== "ed25519" || !verify(null, Buffer.from(body), key, Buffer.from(signature, "base64url"))) throw new Error("Подпись недействительна");
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (payload.product !== "StoreFlow" || payload.version !== 1 || !payload.owner || !payload.id) throw new Error("Неподходящая лицензия");
    console.log("Подпись лицензии StoreFlow действительна. Код не выводится.");
  } else throw new Error("Команды: keys --private <encrypted.pem> --public <public.json>; issue --private <encrypted.pem> --owner <имя> --out <license.txt>; verify --public <public.json> --code-file <license.txt>");
} catch (error) { console.error(error instanceof Error ? error.message : "Операция не завершена"); process.exitCode = 1; }
