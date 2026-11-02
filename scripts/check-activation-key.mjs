import fs from "node:fs";
import { createPublicKey } from "node:crypto";
const value = JSON.parse(fs.readFileSync("assets/activation-public-key.json", "utf8"));
if ((value.edition || value.verificationRoot) && process.env.STOREFLOW_VERIFICATION_BUILD !== "1") throw new Error("Проверочная конфигурация запрещена в обычной сборке");
if (typeof value.publicKey !== "string") throw new Error("publicKey должен быть строкой");
if (value.publicKey) {
  if (/PRIVATE KEY/.test(value.publicKey) || createPublicKey(value.publicKey).asymmetricKeyType !== "ed25519") throw new Error("В assets разрешён только открытый ключ Ed25519");
  console.log("Activation: production public key configured");
} else {
  if (process.env.STOREFLOW_REQUIRE_ACTIVATION_KEY === "1") throw new Error("Коммерческая сборка требует производственный открытый ключ");
  console.log("Activation: KEY NOT CONFIGURED — evaluation build; owner must configure a public key before customer distribution");
}
