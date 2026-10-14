import { system } from "./system";
import { table } from "./table";
import { transfer } from "./transfer";
import { stock } from "./stock";
import { purchasing } from "./purchasing";
import { pricelist } from "./pricelist";
import { analytics } from "./analytics";
import { documents } from "./documents";
import { automation } from "./automation";

// Новые модули добавляют свои словари сюда: по одному файлу на модуль (ru/uk/en).
export const modulesRu = {
  ...system.ru,
  ...table.ru,
  ...transfer.ru,
  ...stock.ru,
  ...purchasing.ru,
  ...pricelist.ru,
  ...analytics.ru,
  ...documents.ru,
  ...automation.ru,
};
export const modulesUk = {
  ...system.uk,
  ...table.uk,
  ...transfer.uk,
  ...stock.uk,
  ...purchasing.uk,
  ...pricelist.uk,
  ...analytics.uk,
  ...documents.uk,
  ...automation.uk,
};
export const modulesEn = {
  ...system.en,
  ...table.en,
  ...transfer.en,
  ...stock.en,
  ...purchasing.en,
  ...pricelist.en,
  ...analytics.en,
  ...documents.en,
  ...automation.en,
};
export { baseEn } from "./base-en";
