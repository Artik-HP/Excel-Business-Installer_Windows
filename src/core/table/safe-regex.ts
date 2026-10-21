import vm from "node:vm";
// Эвристика заранее отклоняет известные катастрофические шаблоны; длина шаблона ограничена.
// Сложные допустимые шаблоны дополнительно выполняются с прерыванием по тайм-ауту VM.
export const MAX_PATTERN_LENGTH = 200;
/**
 * Значение длиннее этого предела выполняется под таймером даже для «простых» шаблонов: на длинной строке перебор у них
 * тоже становится квадратичным. Само значение НЕ обрезается: до 19.10.2026 проверялись только первые 2 000 символов,
 * и совпадение дальше них не находилось (ячейка вмещает до 10 000), причём молча: условие «НЕ совпадает» включало строки,
 * которые на самом деле совпадают. Теперь дорогой разбор останавливается ошибкой «слишком долго», а не теряет текст.
 */
export const GUARDED_INPUT_LENGTH = 2000;

type Group = {
  /** Внутри есть повторение (+, *, {n,m}). */
  quantified: boolean;
  /** Есть «|» на этом уровне. */
  alternation: boolean;
  /** Ветки альтернативы: текст, только если ветка — обычные символы. */
  branches: string[];
  current: string;
  /** Внутри не только обычные символы (класс, вложенная группа, точка, повторение…). */
  complex: boolean;
  /** Внутри (на любой глубине) есть альтернатива с пересекающимися ветками. */
  ambiguous: boolean;
};
const newGroup = (): Group => ({
  quantified: false,
  alternation: false,
  branches: [],
  current: "",
  complex: false,
  ambiguous: false,
});
/**
 * Ветки не пересекаются, если все они — обычный текст и начинаются с разных символов:
 * (foo|bar) разбирается одним способом, а (a|aa), (a|a), (\d|\d\d), (.|a) — несколькими.
 */
const disjoint = (group: Group): boolean =>
  !group.complex &&
  group.branches.every((b) => b.length > 0) &&
  new Set(group.branches.map((b) => b[0].toLowerCase())).size ===
    group.branches.length;

/**
 * Есть ли в шаблоне повторяемая группа, внутри которой тоже есть повторение: (a+)+, (.*)*, (a{2,})+ …
 * Или группа с альтернативой, у которой ветки могут пересекаться, повторяемая без верхнего предела:
 * (a|aa)+, (\d|\d\d)*. Число способов разобрать строку у таких шаблонов растёт экспоненциально.
 */
export function hasNestedQuantifier(pattern: string): boolean {
  const stack: Group[] = [];
  let inClass = false;
  const isQuantifierAt = (i: number): boolean => {
    const c = pattern[i];
    if (c === "+" || c === "*") return true;
    if (c === "{") return /^\{\d+(,\d*)?\}/.test(pattern.slice(i));
    return false;
  };
  const unboundedAt = (i: number): boolean => {
    const c = pattern[i];
    if (c === "+" || c === "*") return true;
    return c === "{" && /^\{\d+,\}/.test(pattern.slice(i));
  };
  const top = () => stack[stack.length - 1];
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "\\") {
      if (stack.length) top().complex = true;
      i++;
      continue;
    }
    if (inClass) {
      if (c === "]") inClass = false;
      continue;
    }
    if (c === "[") {
      inClass = true;
      if (stack.length) top().complex = true;
      continue;
    }
    if (c === "(") {
      if (stack.length) top().complex = true; // вложенная группа
      const group = newGroup();
      stack.push(group);
      // (?: … ) — обычная группа без запоминания; (?= … ), (?<name> … ) и прочее — сложные
      if (pattern.startsWith("?:", i + 1)) i += 2;
      else if (pattern[i + 1] === "?") group.complex = true;
      continue;
    }
    if (c === "|" && stack.length) {
      const group = top();
      group.alternation = true;
      group.branches.push(group.current);
      group.current = "";
      continue;
    }
    if (c === ")") {
      const group = stack.pop();
      if (!group) continue;
      group.branches.push(group.current);
      const repeats = isQuantifierAt(i + 1);
      if (repeats && group.quantified) return true;
      const ambiguous =
        group.ambiguous || (group.alternation && !disjoint(group));
      if (ambiguous && unboundedAt(i + 1)) return true;
      if (stack.length) {
        if (ambiguous) top().ambiguous = true;
        // повторение группы или повторение внутри неё — «повторение» и для охватывающей группы
        if (repeats || group.quantified) top().quantified = true;
      }
      continue;
    }
    if (isQuantifierAt(i) && stack.length) {
      top().quantified = true;
      top().complex = true;
      continue;
    }
    if (stack.length) {
      if (/[.?^$]/.test(c)) top().complex = true;
      else top().current += c;
    }
  }
  return false;
}

/** Сколько неограниченных повторов (*, +, {n,}) в шаблоне вне классов символов. */
export function unboundedCount(pattern: string): number {
  let count = 0;
  let inClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "\\") {
      i++;
      continue;
    }
    if (inClass) {
      if (c === "]") inClass = false;
      continue;
    }
    if (c === "[") inClass = true;
    else if (c === "*" || c === "+") count++;
    else if (c === "{" && /^\{\d+,\}/.test(pattern.slice(i))) count++;
  }
  return count;
}

/**
 * Два и больше неограниченных повтора (a*a*b, .*.*x) дают полиномиальный перебор, который на строке в 2 000
 * символов идёт секундами и минутами. Такие шаблоны не отвергаются, а выполняются под таймером: движок
 * прерывает выполнение через MATCH_TIMEOUT_MS. Таймер дорог (десятки микросекунд на вызов), поэтому
 * остальные шаблоны исполняются обычным путём.
 */
export const MATCH_TIMEOUT_MS = 250;
const guarded = new WeakSet<RegExp>();
/** Доказуемо простой быстрый путь: нет групп/альтернатив и не больше одного повторяемого атома. */
function simplePattern(pattern: string) {
  let inClass = false, repetitions = 0;
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    if (char === "\\") { i++; continue; }
    if (inClass) { if (char === "]") inClass = false; continue; }
    if (char === "[") { inClass = true; continue; }
    if (char === "(" || char === ")" || char === "|") return false;
    if ("*+?".includes(char) || (char === "{" && /^\{\d+(,\d*)?\}/.test(pattern.slice(i)))) {
      if (++repetitions > 1) return false;
    }
  }
  return true;
}
let sandbox: vm.Context | undefined;
const scripts = new Map<string, vm.Script>();
function runGuarded<T>(code: string, re: RegExp, value: string, extra = ""): T {
  sandbox ??= vm.createContext({});
  let script = scripts.get(code);
  if (!script) scripts.set(code, (script = new vm.Script(code)));
  Object.assign(sandbox, { re, s: value, r: extra });
  try {
    return script.runInContext(sandbox, { timeout: MATCH_TIMEOUT_MS }) as T;
  } catch (e) {
    if ((e as { code?: string }).code === "ERR_SCRIPT_EXECUTION_TIMEOUT")
      throw new Error(
        "Регулярное выражение выполняется слишком долго: упростите шаблон",
      );
    throw e;
  } finally {
    Object.assign(sandbox, { re: null, s: "", r: "" });
  }
}
/** Нужен ли таймер: сложный шаблон или длинное значение. Короткие значения простых шаблонов идут обычным путём. */
const needsGuard = (re: RegExp, value: string) =>
  guarded.has(re) || value.length > GUARDED_INPUT_LENGTH;

export function compileSafeRegex(pattern: string, flags = "iu"): RegExp {
  if (!pattern) throw new Error("Пустое регулярное выражение");
  if (pattern.length > MAX_PATTERN_LENGTH)
    throw new Error(
      `Регулярное выражение длиннее ${MAX_PATTERN_LENGTH} символов`,
    );
  if (/\\[1-9]|\\k</.test(pattern))
    throw new Error("Обратные ссылки в регулярных выражениях запрещены");
  if (hasNestedQuantifier(pattern))
    throw new Error(
      "Регулярное выражение отвергнуто: вложенные повторения могут «зависнуть» программу",
    );
  let re: RegExp;
  try {
    re = new RegExp(pattern, flags);
  } catch {
    throw new Error("Некорректное регулярное выражение");
  }
  // Конечные повторения и цепочки ? также могут давать экспоненциальный перебор.
  // Эвристика выше улучшает диагностику; сложные шаблоны всегда ограничены таймером.
  if (!simplePattern(pattern)) guarded.add(re);
  return re;
}
export function safeTest(re: RegExp, value: string): boolean {
  re.lastIndex = 0;
  return needsGuard(re, value)
    ? runGuarded<boolean>("re.test(s)", re, value)
    : re.test(value);
}
export function safeExec(re: RegExp, value: string): RegExpExecArray | null {
  re.lastIndex = 0;
  return needsGuard(re, value)
    ? runGuarded<RegExpExecArray | null>("re.exec(s)", re, value)
    : re.exec(value);
}
/** Замена по шаблону во всём значении (длинная ячейка тоже обрабатывается под таймером, а не пропускается молча). */
export function safeReplace(
  re: RegExp,
  value: string,
  replacement: string,
): string {
  re.lastIndex = 0;
  return needsGuard(re, value)
    ? runGuarded<string>("s.replace(re, r)", re, value, replacement)
    : value.replace(re, replacement);
}
