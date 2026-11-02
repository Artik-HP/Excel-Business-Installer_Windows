import fs from "node:fs";
import { actions } from "../src/shared/contracts";
import { allowedWithoutLicense } from "../src/shared/licensing";
const conditions: Record<string, string> = { backgroundSet: "Только выключение enabled=false", tradeSessionSave: "Только отдельная копия saveAs=true", excelExport: "Только выгрузка без нового изменения цен и удаления дублей" };
fs.writeFileSync("audit-evidence/20261101-hover-trial/LICENSE_ACTIONS.md", "# Лицензия: классификация IPC StoreFlow 5.3.0\n\nПроверка дополняет права сотрудника, не заменяет их. Неизвестное новое действие запрещено после истечения trial. Внутренние действия по-прежнему недоступны renderer. Дополнительный шлюз внешних запросов и очереди не является публичным действием IPC.\n\n| Действие | После истечения / review |\n|---|---|\n" + Object.keys(actions).sort().map(a => `| ${a} | ${conditions[a] ?? (allowedWithoutLicense(a) ? "Разрешено в пределах прав и штатных проверок" : "Запрещено")} |`).join("\n") + "\n");
console.log("Классифицировано действий: " + Object.keys(actions).length);
