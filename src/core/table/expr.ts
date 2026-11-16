import { Decimal } from "./decimal.js";
import type { ExpressionFunctionName } from "../../shared/expression-functions.js";
import {
  dayNumber,
  formatDate,
  fromDayNumber,
  parseDate,
  today,
  toIso,
} from "./dates.js";
import {
  compileSafeRegex,
  safeExec,
  safeReplace,
  safeTest,
} from "./safe-regex.js";

// Язык выражений для вычисляемых столбцов, условий и преобразований.
// Собственный разбор (без eval/Function): исполняется только то, что описано грамматикой.
// Арифметика — точная десятичная. Пример: ROUND([Закупка] * 1.15, 2) & " грн"
export type Value = Decimal | string | boolean | null;
export class ExprError extends Error {}
/** Отвергнутый или слишком долгий шаблон — ошибка выражения: режим «пусто при ошибке» её обрабатывает. */
const regex = <T>(run: () => T): T => {
  try {
    return run();
  } catch (e) {
    throw e instanceof ExprError
      ? e
      : new ExprError(e instanceof Error ? e.message : String(e));
  }
};

type Node =
  | { t: "num"; v: Decimal }
  | { t: "str"; v: string }
  | { t: "bool"; v: boolean }
  | { t: "col"; index: number; name: string }
  | { t: "bin"; op: string; l: Node; r: Node }
  | { t: "un"; op: string; e: Node }
  | { t: "call"; fn: string; args: Node[] };

const MAX_LENGTH = 2000;
// Глубина считается по уровням грамматики: каждая скобка или вызов функции проходит по 9 из них
// (or → and → cmp → concat → add → mul → unary → power → primary). 600 уровней — около 66 вложенных
// скобок или функций, как лимит Excel (64); при 40 отказывала уже четвёртая вложенная IF.
const MAX_DEPTH = 600;

// ---------- лексер ----------
type Token = { k: "num" | "str" | "col" | "id" | "op" | "end"; v: string };
function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (/\d/.test(c) || (c === "." && /\d/.test(src[i + 1] ?? ""))) {
      const m = src.slice(i).match(/^(\d+(\.\d+)?|\.\d+)/)!;
      out.push({ k: "num", v: m[0] });
      i += m[0].length;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      let value = "";
      for (;;) {
        if (j >= src.length)
          throw new ExprError("Не закрыта строка в выражении");
        if (src[j] === c) {
          if (src[j + 1] === c) {
            value += c;
            j += 2;
            continue;
          }
          break;
        }
        value += src[j++];
      }
      out.push({ k: "str", v: value });
      i = j + 1;
      continue;
    }
    if (c === "[" || c === "{") {
      const close = c === "[" ? "]" : "}";
      const end = src.indexOf(close, i + 1);
      if (end < 0) throw new ExprError("Не закрыто имя столбца в выражении");
      out.push({ k: "col", v: src.slice(i + 1, end) });
      i = end + 1;
      continue;
    }
    if (/[\p{L}_]/u.test(c)) {
      const m = src.slice(i).match(/^[\p{L}_][\p{L}\p{N}_.]*/u)!;
      out.push({ k: "id", v: m[0] });
      i += m[0].length;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (["<=", ">=", "<>", "!=", "==", "&&", "||"].includes(two)) {
      out.push({ k: "op", v: two });
      i += 2;
      continue;
    }
    if ("=<>+-*/%^&!(),;".includes(c)) {
      out.push({ k: "op", v: c === ";" ? "," : c });
      i++;
      continue;
    }
    throw new ExprError(`Недопустимый символ в выражении: «${c}»`);
  }
  out.push({ k: "end", v: "" });
  return out;
}

// ---------- функции ----------
type Args = (i: number) => Value;
type Fn = { min: number; max: number; run: (a: Args, n: number) => Value };

const foldText = (s: string) => s.normalize("NFKC").toLowerCase().trim();
function text(v: Value): string {
  if (v === null) return "";
  if (v instanceof Decimal) return v.toString();
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  return v;
}
function dec(v: Value, what = "число"): Decimal {
  if (v instanceof Decimal) return v;
  if (typeof v === "string") {
    const d = Decimal.parse(v);
    if (d) return d;
    throw new ExprError(
      `Не ${what}: «${v.length > 40 ? v.slice(0, 40) + "…" : v}»`,
    );
  }
  if (v === null) throw new ExprError("Пустое значение вместо числа");
  throw new ExprError("Логическое значение вместо числа");
}
function bool(v: Value): boolean {
  if (typeof v === "boolean") return v;
  if (v instanceof Decimal) return !v.isZero();
  if (typeof v === "string") {
    const t = foldText(v);
    if (["true", "да", "так", "yes", "1"].includes(t)) return true;
    if (["false", "нет", "ні", "no", "0", ""].includes(t)) return false;
  }
  if (v === null) return false;
  throw new ExprError("Ожидалось логическое значение (ИСТИНА/ЛОЖЬ)");
}
function int(v: Value): number {
  const d = dec(v);
  const n = d.toNumber();
  if (!Number.isInteger(n) || Math.abs(n) > 1_000_000)
    throw new ExprError("Ожидалось целое число");
  return n;
}
const isBlank = (v: Value) =>
  v === null || (typeof v === "string" && v.trim() === "");
const dateOf = (v: Value) => {
  const p = parseDate(text(v));
  if (!p) throw new ExprError(`Не дата: «${text(v)}»`);
  return p;
};
const eager = (min: number, max: number, f: (v: Value[]) => Value): Fn => ({
  min,
  max,
  run: (a, n) => f(Array.from({ length: n }, (_, i) => a(i))),
});

const functions: Record<string, Fn> = {
  // текст
  UPPER: eager(1, 1, ([s]) => text(s).toUpperCase()),
  LOWER: eager(1, 1, ([s]) => text(s).toLowerCase()),
  PROPER: eager(1, 1, ([s]) =>
    text(s)
      .toLowerCase()
      .replace(
        /(^|[^\p{L}\p{N}])(\p{L})/gu,
        (_m, p, c: string) => p + c.toUpperCase(),
      ),
  ),
  TRIM: eager(1, 1, ([s]) =>
    text(s)
      .replace(/[\s  ]+/g, " ")
      .trim(),
  ),
  CLEAN: eager(1, 1, ([s]) => text(s).replace(/[\u0000-\u001f\u007f]/g, "")),
  LEN: eager(1, 1, ([s]) => Decimal.of(text(s).length)),
  LEFT: eager(1, 2, ([s, n]) =>
    text(s).slice(0, n === undefined ? 1 : Math.max(0, int(n))),
  ),
  RIGHT: eager(1, 2, ([s, n]) => {
    const k = n === undefined ? 1 : Math.max(0, int(n));
    return k === 0 ? "" : text(s).slice(-k);
  }),
  MID: eager(3, 3, ([s, start, n]) =>
    text(s).substr(Math.max(1, int(start)) - 1, Math.max(0, int(n))),
  ),
  SUBSTITUTE: eager(3, 4, ([s, from, to, nth]) => {
    const source = text(s);
    const find = text(from);
    if (!find) return source;
    if (nth === undefined) return source.split(find).join(text(to));
    let count = 0;
    const wanted = int(nth);
    let index = -1;
    let result = source;
    let from_ = 0;
    while ((index = source.indexOf(find, from_)) >= 0) {
      if (++count === wanted) {
        result =
          source.slice(0, index) + text(to) + source.slice(index + find.length);
        break;
      }
      from_ = index + find.length;
    }
    return result;
  }),
  CONCAT: eager(1, 50, (v) => v.map(text).join("")),
  REPT: eager(2, 2, ([s, n]) => {
    const k = int(n);
    if (k < 0 || text(s).length * k > 10_000)
      throw new ExprError("Слишком длинный повтор");
    return text(s).repeat(k);
  }),
  PAD: eager(2, 3, ([s, width, ch]) =>
    text(s).padStart(
      int(width),
      ch === undefined ? "0" : text(ch).charAt(0) || "0",
    ),
  ),
  DIGITS: eager(1, 1, ([s]) => text(s).replace(/\D+/g, "")),
  NORMALIZE: eager(1, 1, ([s]) =>
    text(s)
      .normalize("NFKC")
      .replace(/[\s  ]+/g, " ")
      .trim(),
  ),
  CONTAINS: eager(2, 2, ([s, sub]) =>
    foldText(text(s)).includes(foldText(text(sub))),
  ),
  STARTSWITH: eager(2, 2, ([s, p]) =>
    foldText(text(s)).startsWith(foldText(text(p))),
  ),
  ENDSWITH: eager(2, 2, ([s, p]) =>
    foldText(text(s)).endsWith(foldText(text(p))),
  ),
  REGEXMATCH: eager(2, 2, ([s, p]) =>
    regex(() => safeTest(compileSafeRegex(text(p)), text(s))),
  ),
  REGEXEXTRACT: eager(2, 3, ([s, p, g]) => {
    const m = regex(() => safeExec(compileSafeRegex(text(p)), text(s)));
    if (!m) return "";
    return m[g === undefined ? (m.length > 1 ? 1 : 0) : int(g)] ?? "";
  }),
  REGEXREPLACE: eager(3, 3, ([s, p, r]) =>
    regex(() => safeReplace(compileSafeRegex(text(p), "giu"), text(s), text(r))),
  ),
  SPLIT: eager(
    3,
    3,
    ([s, sep, n]) => text(s).split(text(sep))[Math.max(1, int(n)) - 1] ?? "",
  ),
  TEXT: eager(1, 2, ([x, places]) => {
    const d = dec(x);
    return places === undefined
      ? d.toString()
      : d.toFixed(Math.max(0, int(places)));
  }),
  // числа
  ROUND: eager(1, 2, ([x, p]) => dec(x).round(p === undefined ? 0 : int(p))),
  FLOOR: eager(1, 1, ([x]) => dec(x).floor()),
  CEIL: eager(1, 1, ([x]) => dec(x).ceil()),
  INT: eager(1, 1, ([x]) => dec(x).floor()),
  ABS: eager(1, 1, ([x]) => dec(x).abs()),
  MOD: eager(2, 2, ([a, b]) => {
    // Как в Excel: знак результата совпадает со знаком делителя.
    const r = dec(a).floorMod(dec(b));
    if (!r) throw new ExprError("Деление на ноль");
    return r;
  }),
  POWER: eager(2, 2, ([a, b]) => {
    const r = dec(a).pow(int(b));
    if (!r) throw new ExprError("Недопустимая степень");
    return r;
  }),
  MIN: eager(1, 50, (v) =>
    v.map((x) => dec(x)).reduce((a, b) => (b.cmp(a) < 0 ? b : a)),
  ),
  MAX: eager(1, 50, (v) =>
    v.map((x) => dec(x)).reduce((a, b) => (b.cmp(a) > 0 ? b : a)),
  ),
  SUM: eager(1, 50, (v) =>
    v.map((x) => dec(x)).reduce((a, b) => a.add(b), Decimal.zero),
  ),
  AVG: eager(1, 50, (v) => {
    const sum = v.map((x) => dec(x)).reduce((a, b) => a.add(b), Decimal.zero);
    return sum.div(Decimal.of(v.length), 8)!;
  }),
  NUM: eager(1, 2, ([x, fallback]) => {
    try {
      return dec(x);
    } catch (e) {
      if (fallback !== undefined) return dec(fallback);
      throw e;
    }
  }),
  // логика
  IF: {
    min: 2,
    max: 3,
    run: (a, n) => (bool(a(0)) ? a(1) : n > 2 ? a(2) : null),
  },
  IFERROR: {
    min: 2,
    max: 2,
    run: (a) => {
      try {
        return a(0);
      } catch (e) {
        if (e instanceof ExprError) return a(1);
        throw e;
      }
    },
  },
  COALESCE: {
    min: 1,
    max: 50,
    run: (a, n) => {
      for (let i = 0; i < n; i++) {
        let v: Value;
        try {
          v = a(i);
        } catch (e) {
          if (e instanceof ExprError) continue;
          throw e;
        }
        if (!isBlank(v)) return v;
      }
      return null;
    },
  },
  AND: {
    min: 1,
    max: 50,
    run: (a, n) => {
      for (let i = 0; i < n; i++) if (!bool(a(i))) return false;
      return true;
    },
  },
  OR: {
    min: 1,
    max: 50,
    run: (a, n) => {
      for (let i = 0; i < n; i++) if (bool(a(i))) return true;
      return false;
    },
  },
  NOT: eager(1, 1, ([x]) => !bool(x)),
  ISBLANK: eager(1, 1, ([x]) => isBlank(x)),
  ISNUMBER: eager(
    1,
    1,
    ([x]) =>
      x instanceof Decimal ||
      (typeof x === "string" && Decimal.parse(x) !== null),
  ),
  // даты (как текст ГГГГ-ММ-ДД)
  TODAY: eager(0, 0, () => toIso(today())),
  DATE: eager(3, 3, ([y, m, d]) => {
    const year = int(y);
    const month = int(m);
    const day = int(d);
    const parsed = parseDate(
      `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    );
    if (!parsed) throw new ExprError("Несуществующая дата");
    return toIso(parsed);
  }),
  PARSEDATE: eager(1, 1, ([s]) => toIso(dateOf(s))),
  YEAR: eager(1, 1, ([d]) => Decimal.of(dateOf(d).year)),
  MONTH: eager(1, 1, ([d]) => Decimal.of(dateOf(d).month)),
  DAY: eager(1, 1, ([d]) => Decimal.of(dateOf(d).day)),
  ADDDAYS: eager(2, 2, ([d, n]) =>
    toIso(fromDayNumber(dayNumber(dateOf(d)) + int(n))),
  ),
  DATEDIFF: eager(2, 2, ([a, b]) =>
    Decimal.of(dayNumber(dateOf(a)) - dayNumber(dateOf(b))),
  ),
  FORMATDATE: eager(2, 2, ([d, pattern]) =>
    formatDate(dateOf(d), text(pattern)),
  ),
} satisfies Record<ExpressionFunctionName, Fn>;
export { functionNames } from "../../shared/expression-functions.js";

// ---------- парсер ----------
class Parser {
  private pos = 0;
  constructor(
    private tokens: Token[],
    private columns: string[],
  ) {}
  private peek() {
    return this.tokens[this.pos];
  }
  private next() {
    return this.tokens[this.pos++];
  }
  private isOp(v: string) {
    const t = this.peek();
    return t.k === "op" && t.v === v;
  }
  private word(...names: string[]) {
    const t = this.peek();
    return (
      t.k === "id" &&
      names.includes(t.v.toUpperCase()) &&
      !(
        this.tokens[this.pos + 1].k === "op" &&
        this.tokens[this.pos + 1].v === "("
      )
    );
  }
  parse(): Node {
    const node = this.or(0);
    if (this.peek().k !== "end")
      throw new ExprError(`Неожиданный фрагмент выражения: «${this.peek().v}»`);
    return node;
  }
  private guard(depth: number) {
    if (depth > MAX_DEPTH) throw new ExprError("Слишком глубокое выражение");
  }
  private or(d: number): Node {
    this.guard(d);
    let left = this.and(d + 1);
    while (this.isOp("||") || this.word("OR")) {
      this.next();
      left = { t: "bin", op: "||", l: left, r: this.and(d + 1) };
    }
    return left;
  }
  private and(d: number): Node {
    let left = this.cmp(d + 1);
    while (this.isOp("&&") || this.word("AND")) {
      this.next();
      left = { t: "bin", op: "&&", l: left, r: this.cmp(d + 1) };
    }
    return left;
  }
  private cmp(d: number): Node {
    const left = this.concat(d + 1);
    const t = this.peek();
    if (
      t.k === "op" &&
      ["=", "==", "<>", "!=", "<", "<=", ">", ">="].includes(t.v)
    ) {
      this.next();
      return {
        t: "bin",
        op: t.v === "==" ? "=" : t.v === "!=" ? "<>" : t.v,
        l: left,
        r: this.concat(d + 1),
      };
    }
    return left;
  }
  private concat(d: number): Node {
    let left = this.add(d + 1);
    while (this.isOp("&")) {
      this.next();
      left = { t: "bin", op: "&", l: left, r: this.add(d + 1) };
    }
    return left;
  }
  private add(d: number): Node {
    let left = this.mul(d + 1);
    while (this.isOp("+") || this.isOp("-")) {
      const op = this.next().v;
      left = { t: "bin", op, l: left, r: this.mul(d + 1) };
    }
    return left;
  }
  private mul(d: number): Node {
    let left = this.unary(d + 1);
    while (this.isOp("*") || this.isOp("/") || this.isOp("%")) {
      const op = this.next().v;
      left = { t: "bin", op, l: left, r: this.unary(d + 1) };
    }
    return left;
  }
  private unary(d: number): Node {
    this.guard(d);
    if (
      this.isOp("-") ||
      this.isOp("+") ||
      this.isOp("!") ||
      this.word("NOT")
    ) {
      const op = this.next().v;
      return {
        t: "un",
        op: op.toUpperCase() === "NOT" ? "!" : op,
        e: this.unary(d + 1),
      };
    }
    return this.power(d + 1);
  }
  private power(d: number): Node {
    const base = this.primary(d + 1);
    if (this.isOp("^")) {
      this.next();
      return { t: "bin", op: "^", l: base, r: this.unary(d + 1) };
    }
    return base;
  }
  private primary(d: number): Node {
    this.guard(d);
    const t = this.next();
    if (t.k === "num") return { t: "num", v: Decimal.parse(t.v)! };
    if (t.k === "str") return { t: "str", v: t.v };
    if (t.k === "col") {
      let index = this.columns.indexOf(t.v);
      if (index < 0) {
        const folded = foldText(t.v);
        const matches = this.columns
          .map((c, i) => [c, i] as const)
          .filter(([c]) => foldText(c) === folded);
        if (matches.length === 1) index = matches[0][1];
        else if (matches.length > 1)
          throw new ExprError(`Название столбца «${t.v}» неоднозначно`);
      }
      if (index < 0) throw new ExprError(`Нет столбца «${t.v}»`);
      return { t: "col", index, name: t.v };
    }
    if (t.k === "op" && t.v === "(") {
      const inner = this.or(d + 1);
      if (!this.isOp(")")) throw new ExprError("Не закрыта скобка в выражении");
      this.next();
      return inner;
    }
    if (t.k === "id") {
      const upper = t.v.toUpperCase();
      if (this.isOp("(")) {
        this.next();
        const args: Node[] = [];
        if (!this.isOp(")")) {
          for (;;) {
            args.push(this.or(d + 1));
            if (this.isOp(",")) this.next();
            else break;
          }
        }
        if (!this.isOp(")"))
          throw new ExprError("Не закрыта скобка вызова функции");
        this.next();
        const fn = functions[upper];
        if (!fn) throw new ExprError(`Неизвестная функция «${t.v}»`);
        if (args.length < fn.min || args.length > fn.max)
          throw new ExprError(
            `Функция ${upper}: неверное число аргументов (${args.length})`,
          );
        return { t: "call", fn: upper, args };
      }
      if (upper === "TRUE" || upper === "ИСТИНА") return { t: "bool", v: true };
      if (upper === "FALSE" || upper === "ЛОЖЬ") return { t: "bool", v: false };
      throw new ExprError(
        `Неизвестное слово «${t.v}»: названия столбцов пишутся в [квадратных скобках]`,
      );
    }
    throw new ExprError(
      t.k === "end" ? "Выражение оборвано" : `Неожиданный символ «${t.v}»`,
    );
  }
}

// ---------- вычисление ----------
function numericPair(a: Value, b: Value): [Decimal, Decimal] | null {
  const x =
    a instanceof Decimal ? a : typeof a === "string" ? Decimal.parse(a) : null;
  const y =
    b instanceof Decimal ? b : typeof b === "string" ? Decimal.parse(b) : null;
  return x && y ? [x, y] : null;
}
function compare(a: Value, b: Value): number {
  const n = numericPair(a, b);
  if (n) return n[0].cmp(n[1]);
  if (typeof a === "string" && typeof b === "string") {
    const da = parseDate(a);
    const db = parseDate(b);
    if (da && db) return dayNumber(da) - dayNumber(db);
  }
  if (typeof a === "boolean" && typeof b === "boolean")
    return Number(a) - Number(b);
  const x = foldText(text(a));
  const y = foldText(text(b));
  return x < y ? -1 : x > y ? 1 : 0;
}
function evalNode(node: Node, row: string[]): Value {
  switch (node.t) {
    case "num":
      return node.v;
    case "str":
      return node.v;
    case "bool":
      return node.v;
    case "col":
      return row[node.index] ?? "";
    case "un": {
      const v = evalNode(node.e, row);
      if (node.op === "!") return !bool(v);
      const d = dec(v);
      return node.op === "-" ? d.neg() : d;
    }
    case "bin": {
      if (node.op === "&&")
        return bool(evalNode(node.l, row)) && bool(evalNode(node.r, row));
      if (node.op === "||")
        return bool(evalNode(node.l, row)) || bool(evalNode(node.r, row));
      const l = evalNode(node.l, row);
      const r = evalNode(node.r, row);
      switch (node.op) {
        case "&":
          return text(l) + text(r);
        case "=":
          return compare(l, r) === 0;
        case "<>":
          return compare(l, r) !== 0;
        case "<":
          return compare(l, r) < 0;
        case "<=":
          return compare(l, r) <= 0;
        case ">":
          return compare(l, r) > 0;
        case ">=":
          return compare(l, r) >= 0;
      }
      const a = dec(l);
      const b = dec(r);
      switch (node.op) {
        case "+":
          return a.add(b);
        case "-":
          return a.sub(b);
        case "*":
          return a.mul(b);
        case "/": {
          const q = a.div(b, 10);
          if (!q) throw new ExprError("Деление на ноль");
          return q;
        }
        case "%": {
          const q = a.mod(b);
          if (!q) throw new ExprError("Деление на ноль");
          return q;
        }
        case "^": {
          const q = a.pow(b.toNumber());
          if (!q) throw new ExprError("Недопустимая степень");
          return q;
        }
      }
      throw new ExprError("Неизвестная операция");
    }
    case "call": {
      const fn = functions[node.fn];
      return fn.run((i) => evalNode(node.args[i], row), node.args.length);
    }
  }
}

export type Compiled = {
  source: string;
  /** Столбцы, которые использует выражение. */
  uses: string[];
  evaluate(row: string[]): Value;
  /** Результат как текст ячейки: числа без лишних нулей, пустое → "". */
  evaluateText(row: string[]): string;
};
export function valueToText(v: Value): string {
  return text(v);
}
function collect(node: Node, acc: Set<string>) {
  if (node.t === "col") acc.add(node.name);
  else if (node.t === "bin") {
    collect(node.l, acc);
    collect(node.r, acc);
  } else if (node.t === "un") collect(node.e, acc);
  else if (node.t === "call") for (const a of node.args) collect(a, acc);
}
/** Разбирает выражение один раз; ошибки синтаксиса и неизвестные столбцы — исключение ExprError. */
export function compile(source: string, columns: string[]): Compiled {
  if (!source.trim()) throw new ExprError("Пустое выражение");
  if (source.length > MAX_LENGTH)
    throw new ExprError(`Выражение длиннее ${MAX_LENGTH} символов`);
  const node = new Parser(tokenize(source), columns).parse();
  const uses = new Set<string>();
  collect(node, uses);
  return {
    source,
    uses: [...uses],
    evaluate: (row) => evalNode(node, row),
    evaluateText: (row) => text(evalNode(node, row)),
  };
}
