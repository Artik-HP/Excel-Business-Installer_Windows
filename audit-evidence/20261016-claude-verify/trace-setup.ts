// Трассировщик для проверки: записывает каждое действие, выполненное через Service.execute, и его исход.
import fs from "node:fs";
import { Service } from "../../src/core/service";
const out = process.env.SF_ACTION_TRACE;
if (out) {
  const original = Service.prototype.execute;
  Service.prototype.execute = async function (this: Service, action: string, ...rest: unknown[]) {
    try {
      const result = await (original as (...a: unknown[]) => Promise<unknown>).call(this, action, ...rest);
      fs.appendFileSync(out, JSON.stringify({ a: action, ok: 1 }) + "\n");
      return result;
    } catch (error) {
      fs.appendFileSync(out, JSON.stringify({ a: action, ok: 0, e: String((error as Error)?.message ?? error).slice(0, 120) }) + "\n");
      throw error;
    }
  } as typeof original;
}
