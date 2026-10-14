import { system } from "./system";

// Новые модули добавляют свои словари сюда: по одному файлу на модуль (ru/uk/en).
export const modulesRu = { ...system.ru };
export const modulesUk = { ...system.uk };
export const modulesEn = { ...system.en };
export { baseEn } from "./base-en";
