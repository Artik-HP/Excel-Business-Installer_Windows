import { system } from "./system";
import { table } from "./table";
import { trading } from "./trading";
import { formulas } from "./formulas";
import { transfer } from "./transfer";
import { stock } from "./stock";
import { purchasing } from "./purchasing";
import { pricelist } from "./pricelist";
import { analytics } from "./analytics";
import { documents } from "./documents";
import { automation } from "./automation";
import { integrations } from "./integrations";
import { assistant } from "./assistant";
import { auth } from "./auth";
import { lots } from "./lots";
import { connections } from "./connections";
import { smartMove } from "./smart-move";
import { guide } from "./guide";
import { insights } from "./insights";

// Новые модули добавляют свои словари сюда: по одному файлу на модуль (ru/uk/en).
export const modulesRu = {
  ...insights.ru,
  ...formulas.ru,
  ...trading.ru,
  ...remediation.ru,
  ...system.ru,
  ...table.ru,
  ...transfer.ru,
  ...stock.ru,
  ...purchasing.ru,
  ...pricelist.ru,
  ...analytics.ru,
  ...documents.ru,
  ...automation.ru,
  ...integrations.ru,
  ...assistant.ru,
  ...auth.ru,
  ...lots.ru,
  ...connections.ru,
  ...smartMove.ru,
  ...guide.ru,
};
export const modulesUk = {
  ...insights.uk,
  ...formulas.uk,
  ...trading.uk,
  ...remediation.uk,
  ...system.uk,
  ...table.uk,
  ...transfer.uk,
  ...stock.uk,
  ...purchasing.uk,
  ...pricelist.uk,
  ...analytics.uk,
  ...documents.uk,
  ...automation.uk,
  ...integrations.uk,
  ...assistant.uk,
  ...auth.uk,
  ...lots.uk,
  ...connections.uk,
  ...smartMove.uk,
  ...guide.uk,
};
export const modulesEn = {
  ...insights.en,
  ...formulas.en,
  ...trading.en,
  ...remediation.en,
  ...system.en,
  ...table.en,
  ...transfer.en,
  ...stock.en,
  ...purchasing.en,
  ...pricelist.en,
  ...analytics.en,
  ...documents.en,
  ...automation.en,
  ...integrations.en,
  ...assistant.en,
  ...auth.en,
  ...lots.en,
  ...connections.en,
  ...smartMove.en,
  ...guide.en,
};
export { baseEn } from "./base-en";
import { remediation } from "./remediation";
