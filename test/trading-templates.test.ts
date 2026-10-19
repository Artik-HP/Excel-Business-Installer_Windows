import { afterEach, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Service } from "../src/core/service";

const dirs: string[] = [];
const services: Service[] = [];
afterEach(() => {
  for (const s of services.splice(0)) {
    s.workflow.dispose();
    s.db.close();
  }
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const recipe = {
  version: 1,
  mapping: { sku: "SKU", store: "Store", stock: "Stock" },
  blankNumbers: "reject",
  rules: [{ name: "Правило", mode: "deficit", sources: ["A"], targets: ["B"], minimum: 0, targetStock: 5, pack: 1 }],
};
const open = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-tpl-"));
  dirs.push(dir);
  const svc = new Service(dir);
  services.push(svc);
  return svc;
};
const run = (svc: Service, action: string, input: unknown = {}) => svc.execute(action as never, input) as Promise<{ name: string; recipe: { blankNumbers: string } }[]>;

it("a damaged stored template does not hide the other templates", async () => {
  const svc = open();
  await run(svc, "tradeTemplateSave", { name: "Хороший", recipe });
  svc.db.run("INSERT INTO settings(key,value) VALUES(?,?)", "trade.recipe.Битый JSON", "{ это не json");
  svc.db.run("INSERT INTO settings(key,value) VALUES(?,?)", "trade.recipe.Старая схема", JSON.stringify({ version: 0, rules: [] }));
  const list = await run(svc, "tradeTemplates");
  expect(list.map((t) => t.name)).toEqual(["Хороший"]);
});

it("saving under the same name replaces the template; deleting is idempotent", async () => {
  const svc = open();
  await run(svc, "tradeTemplateSave", { name: "Шаблон", recipe });
  await run(svc, "tradeTemplateSave", { name: "Шаблон", recipe: { ...recipe, blankNumbers: "zero" } });
  const list = await run(svc, "tradeTemplates");
  expect(list).toHaveLength(1);
  expect(list[0].recipe.blankNumbers).toBe("zero");
  await run(svc, "tradeTemplateDelete", { name: "Шаблон" });
  await run(svc, "tradeTemplateDelete", { name: "Шаблон" });
  expect(await run(svc, "tradeTemplates")).toEqual([]);
});

it("an invalid recipe is refused on save and nothing is stored", async () => {
  const svc = open();
  await expect(run(svc, "tradeTemplateSave", { name: "Плохой", recipe: { ...recipe, rules: [] } })).rejects.toThrow();
  expect(await run(svc, "tradeTemplates")).toEqual([]);
});
