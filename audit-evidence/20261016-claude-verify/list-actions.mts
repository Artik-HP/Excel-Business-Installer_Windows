// Реестр IPC-действий: имя, модуль-обработчик, обязательные поля ввода, право доступа.
import path from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { actions } = await import(src + "shared/contracts.ts");
const { moduleHandlers } = await import(src + "core/modules/index.ts");
const perms = await import(src + "shared/permissions.ts");
const rows = Object.keys(actions).map((name) => {
  let req: string[] = [], props: string[] = [];
  try {
    const s = z.toJSONSchema((actions as Record<string, z.ZodType>)[name], { unrepresentable: "any", io: "input" }) as { required?: string[]; properties?: Record<string, unknown> };
    req = s.required ?? []; props = Object.keys(s.properties ?? {});
  } catch {}
  let cap = "";
  try { cap = String(perms.capabilityOf(name, {})); } catch (e) { cap = "?"; }
  return { name, handler: (moduleHandlers as Record<string, unknown>)[name] ? "module" : "service/main", req: req.join(","), props: props.join(","), cap };
});
console.log(JSON.stringify(rows));
