import { system } from "./system";
import { table } from "./table";
import { transfer } from "./transfer";

// Новые модули добавляют свои словари сюда: по одному файлу на модуль (ru/uk/en).
export const modulesRu = { ...system.ru, ...table.ru, ...transfer.ru };
export const modulesUk = { ...system.uk, ...table.uk, ...transfer.uk };
export const modulesEn = { ...system.en, ...table.en, ...transfer.en };
export { baseEn } from "./base-en";
