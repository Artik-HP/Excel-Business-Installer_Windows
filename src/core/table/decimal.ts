// Точная десятичная арифметика на BigInt: значения хранятся как целое n и масштаб s (n / 10^s).
// Используется выражениями, правилами и очисткой: денежные вычисления не накапливают
// погрешностей float (0.1 + 0.2 = 0.3 точно).
const TEN = 10n;
const pow10 = (k: number) => TEN ** BigInt(k);
const MAX_SCALE = 30;
/** Сколько знаков минус (дефис или «−») в тексте. */
const minuses = (s: string) => (s.match(/[-−]/g) ?? []).length;

export class Decimal {
  private constructor(
    readonly n: bigint,
    readonly s: number,
  ) {}
  static of(n: bigint | number, s = 0): Decimal {
    return new Decimal(BigInt(n), s).normalize();
  }
  private normalize(): Decimal {
    let { n, s } = this;
    while (s > 0 && n % TEN === 0n) {
      n /= TEN;
      s--;
    }
    return n === this.n && s === this.s ? this : new Decimal(n, s);
  }
  /**
   * Разбор числа из таблицы: «1 234,56», «1,234.56», «-12.5», «+3», «(15)» → -15 не поддерживается.
   * Неоднозначные разделители отвергаются (возвращается null), а не угадываются.
   */
  static parse(text: string): Decimal | null {
    let t = text.trim().replace(/[\s  ]/g, "");
    if (!t) return null;
    let sign = 1n;
    if (t[0] === "-" || t[0] === "+") {
      if (t[0] === "-") sign = -1n;
      t = t.slice(1);
    }
    if (!/^[\d.,]+$/.test(t)) return null;
    const comma = t.lastIndexOf(",");
    const dot = t.lastIndexOf(".");
    if (comma >= 0 && dot >= 0) {
      const grouped =
        comma > dot ? /^\d{1,3}(\.\d{3})+,\d+$/ : /^\d{1,3}(,\d{3})+\.\d+$/;
      if (!grouped.test(t)) return null;
      t =
        comma > dot
          ? t.replaceAll(".", "").replace(",", ".")
          : t.replaceAll(",", "");
    } else if (comma >= 0 || dot >= 0) {
      const sep = comma >= 0 ? "," : ".";
      const count = t.split(sep).length - 1;
      if (count > 1) {
        // «1,234,567» — группы по три цифры; иначе неоднозначно
        if (!new RegExp(`^\\d{1,3}(\\${sep}\\d{3})+$`).test(t)) return null;
        t = t.replaceAll(sep, "");
      } else t = t.replace(",", ".");
    }
    if (!/^\d+(\.\d+)?$/.test(t) && !/^\.\d+$/.test(t)) return null;
    const [whole = "0", part = ""] = t.split(".");
    if (part.length > MAX_SCALE) return null;
    return new Decimal(
      sign * BigInt((whole || "0") + part),
      part.length,
    ).normalize();
  }
  /**
   * Число из текста с символами валюты и единицами: «125,50 грн», «$12.50», «-5 шт», «(15)» → −15. Число должно
   * быть одно: «100-120», «12 шт 45,00», «1/2» и «2 x 6» не сводятся к одному значению (раньше цифры склеивались,
   * «100-120» давало 100120). Знак минус допускается только перед числом; «12-» неоднозначно (в некоторых выгрузках
   * это отрицательное число) и не принимается.
   */
  static parseLoose(text: string): Decimal | null {
    // Быстрый путь: обычное число («125,50», «-5», «1 234,56») — как правило, так выглядят все ячейки столбца.
    // Если текст начинается с числа (после необязательного знака и разделителя) и строгий разбор его принял, в нём нет
    // ничего, кроме цифр, разделителей и пробелов, а разбор ниже взял бы всё число целиком — значение то же самое
    // (сверяется с прежней реализацией тестом на 200 000 случайных строк). Без проверки начала «. 7» дало бы 0,7 вместо 7.
    // Перенос миллиона строк тратил на поиск ниже около 15 % времени.
    const trimmed = text.trim();
    if (/^[+-]?[.,]?\d/.test(trimmed)) {
      const plain = Decimal.parse(trimmed);
      if (plain) return plain;
    }
    let t = trimmed;
    let negative = false;
    const paren = t.match(/^\(([^()]*)\)$/);
    if (paren) {
      negative = true;
      t = paren[1];
    }
    const found = [...t.matchAll(/[.,]?\d(?:[\d.,\s  ]*\d)?/g)];
    if (found.length !== 1) return null;
    const token = found[0];
    const start = token.index ?? 0;
    const before = t.slice(0, start);
    if (minuses(t.slice(start + token[0].length)) > 0 || minuses(before) > 1) return null;
    if (minuses(before) === 1) {
      if (negative) return null;
      negative = true;
    }
    const value = Decimal.parse(token[0]);
    return value && (negative ? value.neg() : value);
  }
  static zero = new Decimal(0n, 0);
  isZero() {
    return this.n === 0n;
  }
  isNegative() {
    return this.n < 0n;
  }
  neg() {
    return new Decimal(-this.n, this.s);
  }
  abs() {
    return this.n < 0n ? this.neg() : this;
  }
  private static align(a: Decimal, b: Decimal): [bigint, bigint, number] {
    if (a.s === b.s) return [a.n, b.n, a.s];
    if (a.s > b.s) return [a.n, b.n * pow10(a.s - b.s), a.s];
    return [a.n * pow10(b.s - a.s), b.n, b.s];
  }
  add(o: Decimal) {
    const [x, y, s] = Decimal.align(this, o);
    return new Decimal(x + y, s).normalize();
  }
  sub(o: Decimal) {
    const [x, y, s] = Decimal.align(this, o);
    return new Decimal(x - y, s).normalize();
  }
  mul(o: Decimal) {
    const result = new Decimal(this.n * o.n, this.s + o.s).normalize();
    if (result.s > MAX_SCALE) return result.round(MAX_SCALE);
    return result;
  }
  /** Деление с заданной точностью (знаков после запятой), округление «половина от нуля». */
  div(o: Decimal, places = 8): Decimal | null {
    if (o.n === 0n) return null;
    // this.n * 10^(o.s + places) / (o.n * 10^this.s)
    const num = this.n * pow10(o.s + places);
    const den = o.n * pow10(this.s);
    return new Decimal(roundDiv(num, den), places).normalize();
  }
  mod(o: Decimal): Decimal | null {
    if (o.n === 0n) return null;
    const [x, y, s] = Decimal.align(this, o);
    return new Decimal(x % y, s).normalize();
  }
  /**
   * Остаток как в Excel и Google Sheets: знак результата совпадает со знаком делителя
   * (MOD(-7; 3) = 2, MOD(7; -3) = -2). Оператор % и mod() дают усечённый остаток, как в JavaScript.
   */
  floorMod(o: Decimal): Decimal | null {
    const r = this.mod(o);
    if (!r) return null;
    return !r.isZero() && r.isNegative() !== o.isNegative() ? r.add(o) : r;
  }
  pow(exponent: number): Decimal | null {
    if (!Number.isInteger(exponent) || Math.abs(exponent) > 64) return null;
    if (exponent >= 0) {
      let result: Decimal = Decimal.of(1);
      for (let i = 0; i < exponent; i++) result = result.mul(this);
      return result;
    }
    const positive = this.pow(-exponent);
    return positive ? Decimal.of(1).div(positive, 12) : null;
  }
  /** Округление до places знаков (может быть отрицательным): половина — от нуля, как в Excel. */
  round(places: number): Decimal {
    if (places >= this.s) return this;
    const shift = this.s - places;
    const q = roundDiv(this.n, pow10(shift));
    return places >= 0
      ? new Decimal(q, places).normalize()
      : new Decimal(q * pow10(-places), 0).normalize();
  }
  floor(): Decimal {
    if (this.s === 0) return this;
    const unit = pow10(this.s);
    let q = this.n / unit;
    if (this.n < 0n && this.n % unit !== 0n) q -= 1n;
    return new Decimal(q, 0);
  }
  ceil(): Decimal {
    return this.neg().floor().neg();
  }
  cmp(o: Decimal): number {
    const [x, y] = Decimal.align(this, o);
    return x < y ? -1 : x > y ? 1 : 0;
  }
  equals(o: Decimal) {
    return this.cmp(o) === 0;
  }
  /** Строка без лишних нулей: 12.50 → «12.5», 3 → «3». */
  toString(): string {
    if (this.s === 0) return this.n.toString();
    const negative = this.n < 0n;
    const digits = (negative ? -this.n : this.n)
      .toString()
      .padStart(this.s + 1, "0");
    const whole = digits.slice(0, digits.length - this.s);
    const frac = digits.slice(digits.length - this.s);
    return `${negative ? "-" : ""}${whole}.${frac}`;
  }
  /** Фиксированное число знаков: 12.5 → «12.50». */
  toFixed(places: number): string {
    return this.round(places).padded(places);
  }
  private padded(places: number): string {
    const raw = this.toString();
    if (places <= 0) return raw.includes(".") ? raw.split(".")[0] : raw;
    const [w, f = ""] = raw.split(".");
    return `${w}.${f.padEnd(places, "0")}`;
  }
  /** Для сравнения/диагностики; не использовать для денег. */
  toNumber(): number {
    return Number(this.toString());
  }
}
/** Целочисленное деление с округлением «половина от нуля». */
function roundDiv(num: bigint, den: bigint): bigint {
  const negative = num < 0n !== den < 0n;
  const a = num < 0n ? -num : num;
  const b = den < 0n ? -den : den;
  const q = (2n * a + b) / (2n * b);
  return negative ? -q : q;
}
