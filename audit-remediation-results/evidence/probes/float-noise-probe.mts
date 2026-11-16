// Проба: числа из Excel с «шумом» двойной точности (результат формул) в торговых таблицах.
// Excel показывает и хранит не больше 15 значащих цифр; 15.3-3.3 = 12.000000000000002 для него просто 12.
// Запуск: npx tsx audit-remediation-results/evidence/probes/float-noise-probe.mts
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { units } = await import(src + "core/trading/planner.ts");
const cases: [unknown, string][] = [
  [12, "целое"],
  [12.5, "дробь"],
  [15.3 - 3.3, "15.3-3.3 (12.000000000000002)"],
  [0.1 + 0.2, "0.1+0.2 (0.30000000000000004)"],
  [10.000000000000002, "10.000000000000002"],
  ["12.000000000000002", "текст 12.000000000000002"],
  [12.3456, "четыре знака (ошибка пользователя)"],
  [2.675, "2.675 (три знака, допустимо)"],
  [1e21, "1e21"],
  [-0.0001, "отрицательное"],
  ["1 200,5", "текст с пробелом и запятой"],
];
let bad = 0;
for (const [value, label] of cases) {
  try {
    const v = units(value as never, "stock", "reject");
    console.log("OK   ", label.padEnd(40), "->", v / 1000);
  } catch (e) {
    console.log("ОШИБКА", label.padEnd(40), "->", String((e as Error).message).slice(0, 90));
    if (/12\.000000000000002|0\.30000000000000004|10\.000000000000002|шум/.test(label)) bad++;
  }
}
console.log(bad ? `\nшумные числа отвергаются: ${bad}` : "\nшумные числа принимаются");
