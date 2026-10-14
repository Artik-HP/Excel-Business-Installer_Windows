import { system } from "./system";
import { table } from "./table";

// Новые модули добавляют свои словари сюда: по одному файлу на модуль (ru/uk/en).
export const modulesRu = { ...system.ru, ...table.ru };
export const modulesUk = { ...system.uk, ...table.uk };
export const modulesEn = { ...system.en, ...table.en };
export { baseEn } from "./base-en";
