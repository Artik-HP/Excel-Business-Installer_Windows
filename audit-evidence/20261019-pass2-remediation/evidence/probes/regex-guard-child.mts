// Дочерний процесс пробы AUDIT-REGEX-01: компилирует шаблон через настоящий compileSafeRegex и выполняет safeTest/safeExec/
// safeReplace несколько раз подряд на заданной строке, измеряя время каждого вызова. Печатает один JSON в stdout.
// Внешний предел времени и завершение процесса — на стороне родителя (regex-guard-probe.mts).
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { compileSafeRegex, safeTest, safeExec, safeReplace } = await import(src + "core/table/safe-regex.ts");
const spec = JSON.parse(process.argv[2]) as { pattern: string; flags: string; ch: string; n: number; suffix?: string; op: "test" | "exec" | "replace"; calls: number };
const input = spec.ch.repeat(spec.n) + (spec.suffix ?? "");
const out: { status: string; message?: string; durationsMs: number[]; rssMb?: number; heapMb?: number; result?: string } = { status: "finished", durationsMs: [] };
let re: RegExp;
try {
  re = compileSafeRegex(spec.pattern, spec.flags);
} catch (e) {
  console.log(JSON.stringify({ status: "rejected", message: (e as Error).message, durationsMs: [] }));
  process.exit(0);
}
// второй независимый хронометр: события цикла продолжаются после вызова, значит поток не завис навсегда
const wall = performance.now();
for (let i = 0; i < spec.calls; i++) {
  const t = performance.now();
  try {
    if (spec.op === "test") out.result = String(safeTest(re, input));
    else if (spec.op === "exec") out.result = String(safeExec(re, input) !== null);
    else out.result = String(safeReplace(compileSafeRegex(spec.pattern, spec.flags.includes("g") ? spec.flags : spec.flags + "g"), input, "x").length);
  } catch (e) {
    out.status = "guard-timeout";
    out.message = (e as Error).message;
  }
  out.durationsMs.push(Math.round(performance.now() - t));
}
const mem = process.memoryUsage();
out.rssMb = Math.round(mem.rss / 1048576);
out.heapMb = Math.round(mem.heapUsed / 1048576);
// проверка, что после прерываний движок жив и отвечает на обычный шаблон
const sane = safeTest(compileSafeRegex("^a+$"), "aaa");
console.log(JSON.stringify({ ...out, sane, totalMs: Math.round(performance.now() - wall) }));
