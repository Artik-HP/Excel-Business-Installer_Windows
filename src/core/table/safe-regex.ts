// Пользовательские регулярные выражения выполняются в рабочем потоке без возможности прерывания,
// поэтому «катастрофические» шаблоны (экспоненциальный возврат) отвергаются заранее, а длина
// проверяемой строки ограничена. Проверка эвристическая и намеренно строгая.
export const MAX_PATTERN_LENGTH = 200;
export const MAX_INPUT_LENGTH = 2000;

type Group = { quantified: boolean };
/** Есть ли в шаблоне повторяемая группа, внутри которой тоже есть повторение: (a+)+, (.*)*, (a{2,})+ … */
export function hasNestedQuantifier(pattern: string): boolean {
  const stack: Group[] = [];
  let inClass = false;
  const isQuantifierAt = (i: number): boolean => {
    const c = pattern[i];
    if (c === "+" || c === "*") return true;
    if (c === "{") return /^\{\d+(,\d*)?\}/.test(pattern.slice(i));
    return false;
  };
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
    if (c === "[") {
      inClass = true;
      continue;
    }
    if (c === "(") {
      stack.push({ quantified: false });
      continue;
    }
    if (c === ")") {
      const group = stack.pop();
      if (!group) continue;
      const repeats = isQuantifierAt(i + 1);
      if (repeats && group.quantified) return true;
      // повторение группы или повторение внутри неё — «повторение» и для охватывающей группы
      if (stack.length && (repeats || group.quantified))
        stack[stack.length - 1].quantified = true;
      continue;
    }
    if (isQuantifierAt(i) && stack.length)
      stack[stack.length - 1].quantified = true;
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
