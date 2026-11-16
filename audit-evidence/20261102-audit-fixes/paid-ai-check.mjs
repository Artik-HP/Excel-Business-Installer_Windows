// This explicitly opt-in acceptance check may incur provider charges.
// Uses only a copied DPAPI ciphertext in a new profile; never prints/decrypts the key here.
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { _electron } from "@playwright/test";

if (!process.argv.includes("--allow-paid")) throw new Error("Paid requests require --allow-paid and the owner's authorization");
const stage = path.resolve("local-work/stages/20261102-audit-fixes");
const sha = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const selected = JSON.parse(fs.readFileSync("local-work/CURRENT.json", "utf8"));
const source = path.resolve(selected.profile, "integrations.json"), before = sha(source);
const original = JSON.parse(fs.readFileSync(source, "utf8")).items.llm;
assert(original?.enabled && original.secret, "Configured encrypted LLM connection required");
const endpoint = new URL(original.config.baseUrl);
assert(endpoint.protocol === "https:" && endpoint.hostname === "openrouter.ai" && !endpoint.username && !endpoint.password && !endpoint.search, "Expected the configured OpenRouter endpoint");
const suffix = randomUUID().slice(0, 8), profile = path.resolve("local-work/profiles", `audit-paid-541-${suffix}`);
fs.mkdirSync(profile);
const config = { ...original.config, maxTokens: 768, dailyBudgetUsd: 0.25, allowFileContent: true };
delete config.fallbackModel;
const isolatedConfig = path.join(profile, "integrations.json");
fs.writeFileSync(isolatedConfig, JSON.stringify({ version: 1, items: { llm: { enabled: true, config, secret: original.secret } } }), { flag: "wx", mode: 0o600 });
// Chromium v10 ciphertext also needs this profile's DPAPI-wrapped AES key.
// Copy only the encrypted crypto context, never the live DB or browser state.
const cryptoState = JSON.parse(fs.readFileSync(path.join(path.dirname(source), "Local State"), "utf8")).os_crypt;
assert(typeof cryptoState?.encrypted_key === "string", "Encrypted Chromium crypto context required");
const isolatedCrypto = path.join(profile, "Local State");
fs.writeFileSync(isolatedCrypto, JSON.stringify({ os_crypt: cryptoState }), { flag: "wx", mode: 0o600 });
const fixture = path.resolve("local-work/example", `paid-ai-541-${suffix}.csv`);
fs.mkdirSync(path.dirname(fixture), { recursive: true });
fs.writeFileSync(fixture, "SKU;Quantity\nSYN-A;7\nSYN-B;5\n", { flag: "wx" });
const fixtureHash = sha(fixture);
let app, call;
const result = { startedAt: new Date().toISOString(), provider: endpoint.hostname, model: config.model, dailyBudgetUsd: config.dailyBudgetUsd, maxCompletionTokensPerRequest: config.maxTokens, plannedPaidTurns: 2, profile, fixture, syntheticDataOnly: true, plaintextKeyWritten: false, tests: [], ok: false };
try {
  const env = Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== undefined));
  delete env.ELECTRON_RUN_AS_NODE; delete env.STOREFLOW_PACKAGED_EXE; delete env.STOREFLOW_ACTIVATION_CODE_FILE;
  env.STOREFLOW_TEST_DATA = profile;
  app = await _electron.launch({ args: ["."], env });
  const page = await app.firstWindow();
  await page.getByRole("heading", { name: "Главная", exact: true }).waitFor();
  call = (action, input = {}) => page.evaluate(([a, i]) => window.storeflow.call(a, i), [action, input]);
  const info = (await call("integrations")).items.find(item => item.id === "llm");
  assert(info?.secret, "DPAPI ciphertext was not decryptable in the isolated profile");
  const catalog = await call("integrationModels");
  let price = catalog.find(model => model.id === config.model);
  result.configuredModel = config.model;
  if (!price || price.promptUsdPerToken === null || price.completionUsdPerToken === null) {
    price = ["openai/gpt-4.1-mini", "openai/gpt-4o-mini"].map(id => catalog.find(model => model.id === id)).find(model => model && model.promptUsdPerToken !== null && model.completionUsdPerToken !== null);
    assert(price, "Neither the configured model nor an allowed low-cost test model has known current pricing");
    config.model = price.id; result.model = price.id;
    result.configuredModelAvailableWithPricing = false;
    await call("integrationSave", { id: "llm", enabled: true, config });
  } else result.configuredModelAvailableWithPricing = true;
  assert(price?.promptUsdPerToken !== null && price?.completionUsdPerToken !== null && price, "Current provider pricing required before paid requests");
  result.providerPricing = { model: price.id, promptUsdPerToken: price.promptUsdPerToken, completionUsdPerToken: price.completionUsdPerToken };
  const request = async (name, message, expected, attachments) => {
    const at = Date.now();
    const turn = await call("assistantChat", { message, mode: "chat", ...(attachments ? { attachments } : {}) });
    const answer = turn.messages.filter(item => item.role === "assistant").at(-1)?.content.trim();
    assert.equal(answer, expected, name);
    assert.equal(turn.plan, null); assert.equal(turn.edit, null);
    assert(turn.usage?.totalTokens > 0, "Real provider token usage required");
    result.tests.push({ name, ok: true, answer, elapsedMs: Date.now() - at, usage: turn.usage, planCreated: false, editCreated: false });
  };
  await request("paid chat through renderer → main → OpenRouter → validated conversation", "Сколько будет 2 + 3? Ответь только итоговым числом без пояснений.", "5");
  await call("assistantHistoryClear");
  const attachments = await call("assistantAttachPath", { paths: [fixture] });
  assert.equal(attachments.length, 1);
  await request("paid synthetic CSV attachment through the real file reader", "Посчитай сумму столбца Quantity во вложенной таблице. Ответь только итоговым числом без пояснений. Файл изменять не нужно.", "12", attachments);
  result.usage = await call("integrationUsage");
  assert(result.usage.requests >= 2 && result.usage.costUsd <= config.dailyBudgetUsd);
  assert.equal(sha(fixture), fixtureHash);
  result.sourceFixtureUnchanged = true;
  result.ok = true;
} catch (error) {
  result.error = error instanceof Error ? error.message.slice(0, 1800) : "Paid acceptance failed";
  process.exitCode = 1;
} finally {
  if (call) result.usage = await call("integrationUsage").catch(() => result.usage);
  await app?.close().catch(() => {});
  // Remove only our new encrypted credential copy after closing its app.
  if (fs.existsSync(isolatedConfig)) fs.unlinkSync(isolatedConfig);
  if (fs.existsSync(isolatedCrypto)) fs.unlinkSync(isolatedCrypto);
  result.encryptedCredentialCopyRemoved = !fs.existsSync(isolatedConfig);
  result.encryptedCryptoContextRemoved = !fs.existsSync(isolatedCrypto);
  result.sourceConfigurationUnchanged = sha(source) === before;
  result.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(stage, "PAID_AI.json"), JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify(result, null, 2));
}
