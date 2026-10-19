// Одноразовая правка 04-REMAINING-ISSUES.md: точные числа и уточнения после итогового прогона.
const fs = require("node:fs");
const file = "audit-remediation-results/04-REMAINING-ISSUES.md";
let s = fs.readFileSync(file, "utf8");
const replace = (from, to) => {
  if (!s.includes(from)) throw new Error("не найдено: " + from.slice(0, 60));
  s = s.replace(from, to);
};
replace("ещё семь новых дефектов (D-1…D-8)", "ещё восемь новых дефектов (D-1…D-8)");
replace(
  "* `npm run licenses` (перегенерирует лицензии в `docs`): не запускался, чтобы не переписывать документы; файлы лицензий в пакете проверены предыдущим аудитом.\n",
  "* Шаг `npm run licenses` выполнен: 98 компонентов, документы лицензий (`docs/THIRD_PARTY_*`) не изменились. Команда `npm run build:win` целиком одним вызовом не запускалась: её шаги выполнены по отдельности и успешны (типы, линтер, тесты, сборка, лицензии, упаковка).\n",
);
replace(
  "| SAC | Smart App Control блокирует отдельные неподписанные сборки | Настройки Windows не менялись | Подпись |",
  "| SAC | Smart App Control мог блокировать отдельные неподписанные сборки (16.10). Сегодня на этой машине он выключен (`VerifiedAndReputablePolicyState` = 0), поэтому сборки запускались; настройки Windows я не менял | Нужна подпись, чтобы сборка запускалась и там, где SAC включён |",
);
fs.writeFileSync(file, s);
console.log("ok");
