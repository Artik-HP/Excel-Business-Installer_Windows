import { system } from "./system";
import { table } from "./table";
import { transfer } from "./transfer";
import { stock } from "./stock";

// Новые модули добавляют свои словари сюда: по одному файлу на модуль (ru/uk/en).
export const modulesRu = {
  ...system.ru,
  ...table.ru,
  ...transfer.ru,
  ...stock.ru,
};
export const modulesUk = {
  ...system.uk,
  ...table.uk,
  ...transfer.uk,
  ...stock.uk,
};
export const modulesEn = {
  ...system.en,
  ...table.en,
  ...transfer.en,
  ...stock.en,
};
export { baseEn } from "./base-en";
