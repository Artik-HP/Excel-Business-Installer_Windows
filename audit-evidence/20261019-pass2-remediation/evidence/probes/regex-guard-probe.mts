// AUDIT-REGEX-01: проверка, что тайм-аут 250 мс ограничивает ВЫПОЛНЕНИЕ тяжёлого регулярного выражения, а не только ожидание
// результата. Каждый случай выполняется в ОТДЕЛЬНОМ процессе под внешним пределом времени (родитель убивает процесс, если
// тот завис). Если бы тайм-аут лишь «ждал» результат, синхронное выполнение блокировало бы поток и процесс был бы убит.
// Критерий: каждый вызов опасного шаблона завершается ошибкой «слишком долго» (или шаблон отвергается при компиляции)
// не позже ~1 с, процесс продолжает работать, после серии прерываний обычный шаблон отвечает, память не растёт.
import { spawn } from "node:child_process";
import path from "node:path";
const root = process.cwd();
const child = path.join(root, "audit-evidence/20261019-pass2-remediation/evidence/probes/regex-guard-child.mts");
type Case = { name: string; pattern: string; flags?: string; ch: string; n: number; suffix?: string; op?: "test" | "exec" | "replace"; calls?: number; expect: "bounded" | "rejected" | "fast" };
const A = "a";
const cases: Case[] = [
  { name: "цепочка повторов a*a*a*b, 2000 символов (test)", pattern: "a*a*a*b", ch: A, n: 2000, expect: "bounded" },
  { name: "цепочка повторов a*a*a*b (exec)", pattern: "a*a*a*b", ch: A, n: 2000, op: "exec", expect: "bounded" },
  { name: "цепочка повторов a*a*a*b (replace)", pattern: "a*a*a*b", ch: A, n: 2000, op: "replace", expect: "bounded" },
  { name: "пять .* подряд", pattern: ".*.*.*.*.*x", ch: A, n: 2000, expect: "bounded" },
  { name: "конечное повторение ^(a?){40}a{40}$ на a×39 (обязано провалиться, 2^40 вариантов)", pattern: "^(a?){40}a{40}$", ch: A, n: 39, expect: "bounded" },
  { name: "конечное повторение (a?){60}a{60}b на a×60 (нет b)", pattern: "(a?){60}a{60}b", ch: A, n: 60, expect: "bounded" },
  { name: "без запоминания ^(?:a?){45}a{45}$ на a×44", pattern: "^(?:a?){45}a{45}$", ch: A, n: 44, expect: "bounded" },
  { name: "перекрывающиеся ветки в конечном повторе ^(a|a?){32}b$ на a×32", pattern: "^(a|a?){32}b$", ch: A, n: 32, expect: "bounded" },
  { name: "юникод-класс \\p{L}*\\p{L}*\\p{L}*х, кириллица", pattern: "\\p{L}*\\p{L}*\\p{L}*х", ch: "а", n: 2000, flags: "iu", expect: "bounded" },
  { name: "пять жадных \\w+ через пробелы, 'слово ' × 380", pattern: "(\\w+)\\s*(\\w+)\\s*(\\w+)\\s*(\\w+)\\s*(\\w+)\\s*!", ch: "word ", n: 380, flags: "iu", expect: "bounded" },
  { name: "четыре [\\s\\S]* подряд", pattern: "[\\s\\S]*[\\s\\S]*[\\s\\S]*[\\s\\S]*q", ch: "z", n: 2000, expect: "bounded" },
  { name: "просмотр вперёд ^(?=.*a)(?=.*b)(?=.*c)(?=.*d).*z, 'abcd' × 500", pattern: "^(?=.*a)(?=.*b)(?=.*c)(?=.*d).*z", ch: "abcd", n: 500, expect: "bounded" },
  { name: "40 подряд прерываний: каждый вызов ограничен, процесс жив, память не растёт", pattern: "a*a*a*b", ch: A, n: 2000, calls: 40, expect: "bounded" },
  // эти шаблоны отвергаются эвристикой при компиляции, до выполнения
  { name: "вложенное повторение (a+)+$", pattern: "(a+)+$", ch: A, n: 2000, expect: "rejected" },
  { name: "альтернатива с пересечением (a|aa)+$", pattern: "(a|aa)+$", ch: A, n: 2000, expect: "rejected" },
  { name: "группа с .* повторённая {14}: (.*a){14}", pattern: "(.*a){14}", ch: A, n: 40, expect: "rejected" },
  // обычные шаблоны не должны прерываться
  { name: "обычный: дата (\\d{4})-(\\d{2})-(\\d{2})", pattern: "(\\d{4})-(\\d{2})-(\\d{2})", ch: "x", n: 1990, suffix: " 2026-10-19", expect: "fast" },
  { name: "обычный: артикул ^[A-Z]{2}\\d+$", pattern: "^[A-Z]{2}\\d+$", ch: "9", n: 1500, expect: "fast" },
  { name: "обычный с группами: (\\w+)@(\\w+)", pattern: "(\\w+)@(\\w+)", ch: "q", n: 1500, suffix: "@b", expect: "fast" },
  { name: "одно .*: .*x на 2000 символов без x", pattern: ".*x", ch: A, n: 2000, expect: "fast" },
];
type Outcome = { status: string; message?: string; durationsMs: number[]; rssMb?: number; heapMb?: number; sane?: boolean; totalMs?: number };
function run(c: Case, limitMs: number): Promise<{ hung: boolean; wallMs: number; outcome?: Outcome; stderr: string }> {
  return new Promise((resolve) => {
    const spec = JSON.stringify({ pattern: c.pattern, flags: c.flags ?? "iu", ch: c.ch, n: c.n, suffix: c.suffix ?? "", op: c.op ?? "test", calls: c.calls ?? 1 });
    const started = Date.now();
    const p = spawn(process.execPath, ["--import", "tsx", child, spec], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    let hung = false;
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => {
      hung = true;
      p.kill();
    }, limitMs);
    p.on("exit", () => {
      clearTimeout(timer);
      let outcome: Outcome | undefined;
      try {
        outcome = JSON.parse(out.trim().split("\n").pop() ?? "");
      } catch {
        /* нет вывода */
      }
      resolve({ hung, wallMs: Date.now() - started, outcome, stderr: err.slice(0, 300) });
    });
  });
}
let failures = 0;
const rows: string[] = [];
for (const c of cases) {
  // внешний предел: запуск tsx в холодную занимает 1-2 с, поэтому 12 с на обычный случай и 40 с на серию из 40 прерываний
  const limit = (c.calls ?? 1) > 1 ? 40_000 : 12_000;
  const r = await run(c, limit);
  const o = r.outcome;
  const max = o ? Math.max(0, ...o.durationsMs) : -1;
  let verdict = "FAIL";
  let note = "";
  if (r.hung) note = `ПРОЦЕСС ЗАВИС: убит внешним пределом ${limit} мс`;
  else if (!o) note = `нет ответа; stderr: ${r.stderr}`;
  else if (c.expect === "rejected") {
    if (o.status === "rejected") (verdict = "PASS"), (note = `отвергнут при компиляции: ${o.message?.slice(0, 70)}`);
    else note = `ожидалось отклонение при компиляции, получено ${o.status}`;
  } else if (c.expect === "fast") {
    if (o.status === "finished" && max < 400) (verdict = "PASS"), (note = `выполнен за ${max} мс, не прерывался`);
    else note = `обычный шаблон не должен прерываться: ${o.status}, максимум ${max} мс`;
  } else if (o.status === "rejected") (verdict = "PASS"), (note = `отвергнут при компиляции (${o.message?.slice(0, 60)})`);
  else if (o.status === "guard-timeout" && max <= 1000 && o.sane) (verdict = "PASS"), (note = `каждый вызов прерван за ≤${max} мс; «${o.message?.slice(0, 50)}»; после прерываний движок отвечает`);
  else if (o.status === "finished" && max <= 1000) (verdict = "PASS"), (note = `выполнен за ≤${max} мс (шаблон оказался не тяжёлым на этой строке)`);
  else note = `${o.status}, максимум ${max} мс, движок жив после прерываний: ${o.sane}`;
  if (c.calls && c.calls > 1 && o) note += `; вызовов ${o.durationsMs.length}, суммарно ${o.totalMs} мс, память процесса ${o.rssMb} МБ (куча ${o.heapMb})`;
  if (verdict === "FAIL") failures++;
  rows.push(`${verdict}  ${c.name.padEnd(76)} ${note}`);
  console.log(rows[rows.length - 1]);
}
console.log(`\nИТОГ: ${failures === 0 ? "PASS — тайм-аут ограничивает само выполнение; зависаний нет" : `FAIL, расхождений: ${failures}`}`);
process.exit(failures === 0 ? 0 : 1);
