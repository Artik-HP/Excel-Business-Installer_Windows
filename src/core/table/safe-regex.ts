// Пользовательские регулярные выражения выполняются в рабочем потоке без возможности прерывания,
// поэтому «катастрофические» шаблоны (экспоненциальный возврат) отвергаются заранее, а длина
// проверяемой строки ограничена. Проверка эвристическая и намеренно строгая.
export const MAX_PATTERN_LENGTH = 200;
export const MAX_INPUT_LENGTH = 2000;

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
  try {
    return new RegExp(pattern, flags);
  } catch {
    throw new Error("Некорректное регулярное выражение");
  }
}
export function safeTest(re: RegExp, value: string): boolean {
  re.lastIndex = 0;
  return re.test(
    value.length > MAX_INPUT_LENGTH ? value.slice(0, MAX_INPUT_LENGTH) : value,
  );
}
export function safeExec(re: RegExp, value: string): RegExpExecArray | null {
  re.lastIndex = 0;
  return re.exec(
    value.length > MAX_INPUT_LENGTH ? value.slice(0, MAX_INPUT_LENGTH) : value,
  );
}
