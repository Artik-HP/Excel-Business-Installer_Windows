import { ERROR_CATALOG } from "./error-catalog.js";

// Перевод сообщений об ошибках ядра для украинского и английского интерфейса (замечание O7). Ядро по-прежнему создаёт
// сообщения по-русски (на них опираются журналы и тесты), а окно переводит их при показе — по каталогу error-catalog.ts.
// Неизвестное сообщение показывается как есть: лучше русский текст, чем пустой или выдуманный.

export type ErrorLanguage = "ru" | "uk" | "en";

type Template = { pattern: RegExp; order: number[]; uk: string; en: string; weight: number };
let exact: Map<string, readonly [string, string]> | null = null;
let templates: Template[] = [];

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Сколько букв в постоянной части шаблона: по ней шаблоны упорядочиваются (точные раньше общих). */
const letters = (text: string) => (text.match(/[A-Za-zА-Яа-яЁёІіЇїЄєҐґ]/g) ?? []).length;

function prepare() {
  if (exact) return exact;
  const map = new Map<string, readonly [string, string]>();
  const list: Template[] = [];
  for (const [ru, uk, en] of ERROR_CATALOG) {
    if (!/\{\d+\}/.test(ru)) {
      map.set(ru, [uk, en]);
      continue;
    }
    // «Строка {0}: {1}» → /^Строка ([\s\S]*?): ([\s\S]*?)$/; номера мест запоминаются по порядку в русском тексте
    const parts = ru.split(/\{(\d+)\}/);
    let source = "^";
    let literal = "";
    const order: number[] = [];
    parts.forEach((part, i) => {
      if (i % 2 === 0) {
        source += escape(part);
        literal += part;
      } else {
        source += "([\\s\\S]*?)";
        order.push(Number(part));
      }
    });
    // Шаблон почти без постоянного текста («Не {0}: «{1}»» — две буквы) узнавал бы чужие сообщения — такие не
    // используются; «Шаг {0} («{1}»): {2}» (три буквы) ещё узнаётся.
    if (letters(literal) < 3) continue;
    list.push({ pattern: new RegExp(source + "$"), order, uk, en, weight: literal.length });
  }
  list.sort((a, b) => b.weight - a.weight);
  templates = list;
  exact = map;
  return map;
}

/**
 * Сообщение на языке интерфейса. Значения в местах подстановки тоже переводятся (до трёх уровней вложенности):
 * «Шаг 2 («…»): Строка 5: Деление на ноль» переводится целиком.
 */
export function localizeError(message: string, lang: ErrorLanguage, depth = 0): string {
  if (lang === "ru" || !message) return message;
  const map = prepare();
  const hit = map.get(message);
  if (hit) return lang === "uk" ? hit[0] : hit[1];
  if (depth >= 3) return message;
  for (const t of templates) {
    const m = t.pattern.exec(message);
    if (!m) continue;
    const values = new Map<number, string>();
    t.order.forEach((n, i) => values.set(n, localizeError(m[i + 1], lang, depth + 1)));
    return (lang === "uk" ? t.uk : t.en).replace(/\{(\d+)\}/g, (_, n: string) => values.get(Number(n)) ?? "");
  }
  return message;
}
