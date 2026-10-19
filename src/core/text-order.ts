// Ключ сортировки названий. SQLite сравнивает строки двоично: заглавные буквы идут раньше строчных
// («Яблоко» < «абрикос»), «ё», «є», «ї», «ґ» уезжают в конец алфавита, а «Товар 10» стоит перед «Товар 2».
// Двоичное сравнение ключей из `sortKey` даёт порядок, привычный пользователю русского, украинского и
// английского интерфейса: без учёта регистра, латиница раньше кириллицы, буквы единого русско-украинского
// алфавита на своих местах, числа внутри названия по значению.

/** Единый русско-украинский алфавит: «ё» после «е» и «є», «ґ» после «г», «і», «ї» после «и». */
const ALPHABET = "абвгґдеєёжзиіїйклмнопрстуфхцчшщъыьэюя";
/** Буквы алфавита переносятся в область частного использования, чтобы идти после всей латиницы по порядку. */
const SLOT = new Map<string, string>(
  [...ALPHABET].map((letter, index) => [
    letter,
    String.fromCharCode(0xe000 + index),
  ]),
);
/** Числа внутри названия дополняются нулями до этой ширины; более длинные остаются как есть. */
const NUMBER_WIDTH = 40;

export function sortKey(value: unknown): string {
  if (typeof value !== "string") return "";
  // Пробелы по краям и серии пробелов внутри не влияют на порядок: " Чай" и "Чай" стоят рядом.
  const text = value
    .normalize("NFKC")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
  let key = "";
  for (const [, digits, character] of text.matchAll(/(\d+)|([\s\S])/gu)) {
    if (digits) {
      key += digits.padStart(NUMBER_WIDTH, "0");
      continue;
    }
    const slot = SLOT.get(character);
    if (slot) {
      key += slot;
      continue;
    }
    // Латинские буквы с диакритикой (é, ü, ñ) стоят рядом с основной буквой.
    if (character.charCodeAt(0) > 0x7f) {
      const base = character.normalize("NFD");
      if (base.length > character.length && /^[a-z]/.test(base)) {
        key += base[0];
        continue;
      }
    }
    key += character;
  }
  return key;
}
