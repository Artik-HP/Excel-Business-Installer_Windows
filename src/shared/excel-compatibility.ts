import { z } from "zod";

export const excelVersions = [
  "2007",
  "2010",
  "2013",
  "2016",
  "2019",
  "2021",
  "365",
] as const;
export type ExcelVersion = (typeof excelVersions)[number];
export const excelProfiles: Record<
  ExcelVersion,
  { label: string; applicationVersion: string }
> = {
  "2007": { label: "Excel 2007", applicationVersion: "12.0" },
  "2010": { label: "Excel 2010", applicationVersion: "14.0" },
  "2013": { label: "Excel 2013", applicationVersion: "15.0" },
  "2016": { label: "Excel 2016", applicationVersion: "16.0" },
  "2019": { label: "Excel 2019", applicationVersion: "16.0" },
  "2021": { label: "Excel 2021", applicationVersion: "16.0" },
  // Подписка, а не бессрочный выпуск: получает новые функции по мере выхода, поэтому в справочнике ей доступно всё
  // известное (см. versionRank). Основной номер тот же, 16.0, что у Excel 2016–2021.
  "365": { label: "Microsoft 365", applicationVersion: "16.0" },
};
/**
 * Порядковый номер выпуска для сравнения с порогом функции (functionVersions). У бессрочных выпусков это год;
 * у подписки Microsoft 365 — наибольшее число: «365» нельзя сравнивать как число (365 < 2007).
 */
export const versionRank = (version: ExcelVersion): number =>
  version === "365" ? Number.MAX_SAFE_INTEGER : Number(version);
/** Порог функции для показа: всё, что новее Excel 2021, в справочнике относится к Microsoft 365. */
export const sinceLabel = (since: number): string =>
  since > 2021 ? "Microsoft 365" : `Excel ${since}+`;
export const formulaProviders = {
  oreate: {
    name: "OreateAI",
    url: "https://www.oreateai.com/home/chat/agentSkill/53ce927239174d1cd926ca5d",
  },
  kooko: {
    name: "Kooko",
    url: "https://kooko.ai/home/index/ru?fr=GGSEMAGENTKK",
  },
} as const;
export type FormulaProvider = keyof typeof formulaProviders;
export type FormulaSyntax = "en" | "ru";

// Conservative, explicit catalogue. Unknown/add-in functions are never silently certified.
// Version references: https://support.microsoft.com/en-us/excel/excel-functions-alphabetical
export const functionVersions: Record<string, number> = {};
for (const name of (
  "ABS AND AVERAGE AVERAGEIF AVERAGEIFS CEILING CHAR CHOOSE CLEAN CODE COLUMN COLUMNS " +
  "COUNT COUNTA COUNTBLANK COUNTIF COUNTIFS CONCATENATE DATE DATEVALUE DAY DAYS360 EDATE EOMONTH EXACT EXP " +
  "FIND FIXED FLOOR HLOOKUP HOUR IF IFERROR INDEX INT ISBLANK ISERR ISERROR ISEVEN ISLOGICAL ISNA " +
  "ISNONTEXT ISNUMBER ISODD ISREF ISTEXT LARGE LEFT LEN LN LOG LOG10 LOOKUP LOWER MATCH MAX MEDIAN " +
  "MID MIN MINUTE MOD MONTH MROUND N NA NETWORKDAYS NOT NOW OR PI POWER PRODUCT PROPER RAND RANDBETWEEN " +
  "RANK REPLACE REPT RIGHT ROUND ROUNDDOWN ROUNDUP ROW ROWS SEARCH SECOND SIGN SMALL SQRT STDEV STDEVP " +
  "SUBSTITUTE SUBTOTAL SUM SUMIF SUMIFS SUMPRODUCT SUMSQ TEXT TIME TIMEVALUE TODAY TRIM TRUE FALSE " +
  "TRUNC UPPER VALUE VAR VARP VLOOKUP WEEKDAY WEEKNUM WORKDAY YEAR YEARFRAC"
).split(/\s+/))
  functionVersions[name] = 2007;
for (const name of [
  "AGGREGATE",
  "NETWORKDAYS.INTL",
  "WORKDAY.INTL",
  "STDEV.S",
  "STDEV.P",
  "VAR.S",
  "VAR.P",
  "RANK.EQ",
  "RANK.AVG",
])
  functionVersions[name] = 2010;
for (const name of [
  "IFNA",
  "DAYS",
  "FORMULATEXT",
  "ISFORMULA",
  "SHEET",
  "SHEETS",
  "XOR",
  "NUMBERVALUE",
  "UNICODE",
  "UNICHAR",
  "CEILING.MATH",
  "FLOOR.MATH",
])
  functionVersions[name] = 2013;
functionVersions["FORECAST.LINEAR"] = 2016;
for (const name of ["CONCAT", "TEXTJOIN", "IFS", "SWITCH", "MAXIFS", "MINIFS"])
  functionVersions[name] = 2019;
for (const name of [
  "XLOOKUP",
  "XMATCH",
  "FILTER",
  "SORT",
  "SORTBY",
  "UNIQUE",
  "SEQUENCE",
  "RANDARRAY",
  "LET",
])
  functionVersions[name] = 2021;
for (const name of [
  "LAMBDA",
  "TEXTSPLIT",
  "TEXTBEFORE",
  "TEXTAFTER",
  "VSTACK",
  "HSTACK",
  "TAKE",
  "DROP",
  "CHOOSECOLS",
  "CHOOSEROWS",
  "MAP",
  "REDUCE",
  "SCAN",
  "BYROW",
  "BYCOL",
  // Остальные функции динамических массивов и текстовые новинки: в файле хранятся с префиксом _xlfn.
  "EXPAND",
  "TOCOL",
  "TOROW",
  "WRAPCOLS",
  "WRAPROWS",
  "MAKEARRAY",
  "ISOMITTED",
  "ARRAYTOTEXT",
  "VALUETOTEXT",
])
  functionVersions[name] = 2024;
// GROUPBY, PIVOTBY, PERCENTOF, TRIMRANGE и REGEX* в справочник не внесены: по доступным сведениям они выходят
// поэтапно (сначала бета-канал). Неподтверждённая функция не получает «совместимо» (см. O8).
/**
 * Функции, которые возвращают массив: в Excel 2021 и Microsoft 365 такая формула «разливается» на соседние ячейки,
 * но только если сохранена как формула динамического массива.
 */
const spillFunctions = new Set([
  "FILTER", "SORT", "SORTBY", "UNIQUE", "SEQUENCE", "RANDARRAY", "TEXTSPLIT", "VSTACK", "HSTACK", "TOCOL", "TOROW",
  "WRAPCOLS", "WRAPROWS", "CHOOSECOLS", "CHOOSEROWS", "TAKE", "DROP", "EXPAND", "MAKEARRAY", "MAP", "SCAN", "BYROW", "BYCOL",
]);
/** Функции, которые передают массив из аргумента наружу: формула =IFERROR(FILTER(…),"") тоже возвращает массив. */
const passThroughFunctions = new Set(["IF", "IFERROR", "IFNA", "IFS", "SWITCH", "CHOOSE"]);

/** Русские имена функций → английские (экспортируется для проверки согласованности таблицы). */
export const russianFunctionAliases: Record<string, string> = {
  ЕСЛИ: "IF",
  ЕСЛИОШИБКА: "IFERROR",
  ЕСНД: "IFNA",
  СУММ: "SUM",
  СУММЕСЛИ: "SUMIF",
  СУММЕСЛИМН: "SUMIFS",
  СЧЁТ: "COUNT",
  СЧЕТ: "COUNT",
  СЧЁТЗ: "COUNTA",
  СЧЕТЗ: "COUNTA",
  СЧЁТЕСЛИ: "COUNTIF",
  СЧЕТЕСЛИ: "COUNTIF",
  СЧЁТЕСЛИМН: "COUNTIFS",
  СЧЕТЕСЛИМН: "COUNTIFS",
  СРЗНАЧ: "AVERAGE",
  МАКС: "MAX",
  МИН: "MIN",
  ОКРУГЛ: "ROUND",
  ОКРУГЛВВЕРХ: "ROUNDUP",
  ОКРУГЛВНИЗ: "ROUNDDOWN",
  ЦЕЛОЕ: "INT",
  ОСТАТ: "MOD",
  ВПР: "VLOOKUP",
  ГПР: "HLOOKUP",
  ИНДЕКС: "INDEX",
  ПОИСКПОЗ: "MATCH",
  ПРОСМОТРX: "XLOOKUP",
  И: "AND",
  ИЛИ: "OR",
  НЕ: "NOT",
  ЕПУСТО: "ISBLANK",
  ЕЧИСЛО: "ISNUMBER",
  ЕТЕКСТ: "ISTEXT",
  ДЛСТР: "LEN",
  ЛЕВСИМВ: "LEFT",
  ПРАВСИМВ: "RIGHT",
  ПСТР: "MID",
  СЖПРОБЕЛЫ: "TRIM",
  ТЕКСТ: "TEXT",
  ДАТА: "DATE",
  СЕГОДНЯ: "TODAY",
  ТДАТА: "NOW",
  ГОД: "YEAR",
  МЕСЯЦ: "MONTH",
  ДЕНЬ: "DAY",
  ПОДСТАВИТЬ: "SUBSTITUTE",
  СУММПРОИЗВ: "SUMPRODUCT",
  ФИЛЬТР: "FILTER",
  УНИК: "UNIQUE",
  СОРТ: "SORT",
  // Логические константы пишутся и как функции: ИСТИНА(), ЛОЖЬ().
  ИСТИНА: "TRUE",
  ЛОЖЬ: "FALSE",
  ЕСЛИМН: "IFS",
  ПЕРЕКЛЮЧ: "SWITCH",
  СЦЕПИТЬ: "CONCATENATE",
  СЦЕП: "CONCAT",
  ОБЪЕДИНИТЬ: "TEXTJOIN",
  ПОИСК: "SEARCH",
  НАЙТИ: "FIND",
  ЗАМЕНИТЬ: "REPLACE",
  ПРОПИСН: "UPPER",
  СТРОЧН: "LOWER",
  ПРОПНАЧ: "PROPER",
  ПОВТОР: "REPT",
  СИМВОЛ: "CHAR",
  КОДСИМВ: "CODE",
  ПЕЧСИМВ: "CLEAN",
  СОВПАД: "EXACT",
  ЗНАЧЕН: "VALUE",
  ФИКСИРОВАННЫЙ: "FIXED",
  СРЗНАЧЕСЛИ: "AVERAGEIF",
  СРЗНАЧЕСЛИМН: "AVERAGEIFS",
  МАКСЕСЛИ: "MAXIFS",
  МИНЕСЛИ: "MINIFS",
  МЕДИАНА: "MEDIAN",
  НАИБОЛЬШИЙ: "LARGE",
  НАИМЕНЬШИЙ: "SMALL",
  ПРОИЗВЕД: "PRODUCT",
  КОРЕНЬ: "SQRT",
  СТЕПЕНЬ: "POWER",
  ЗНАК: "SIGN",
  ПИ: "PI",
  ВЫБОР: "CHOOSE",
  ПРОСМОТР: "LOOKUP",
  СТОЛБЕЦ: "COLUMN",
  СТРОКА: "ROW",
  ЧИСЛСТОЛБ: "COLUMNS",
  ЧСТРОК: "ROWS",
  ОКРВВЕРХ: "CEILING",
  ОКРВНИЗ: "FLOOR",
  ОКРУГЛТ: "MROUND",
  ОТБР: "TRUNC",
  ЧАС: "HOUR",
  МИНУТЫ: "MINUTE",
  СЕКУНДЫ: "SECOND",
  ВРЕМЯ: "TIME",
  ВРЕМЗНАЧ: "TIMEVALUE",
  ДАТАЗНАЧ: "DATEVALUE",
  ДАТАМЕС: "EDATE",
  КОНМЕСЯЦА: "EOMONTH",
  ДНЕЙ360: "DAYS360",
  ДЕНЬНЕД: "WEEKDAY",
  НОМНЕДЕЛИ: "WEEKNUM",
  РАБДЕНЬ: "WORKDAY",
  ЧИСТРАБДНИ: "NETWORKDAYS",
  ДОЛЯГОДА: "YEARFRAC",
  СЛЧИС: "RAND",
  СЛУЧМЕЖДУ: "RANDBETWEEN",
  РАНГ: "RANK",
  ДИСП: "VAR",
  СТАНДОТКЛОН: "STDEV",
  "ПРОМЕЖУТОЧНЫЕ.ИТОГИ": "SUBTOTAL",
  СУММКВ: "SUMSQ",
  НД: "NA",
  Ч: "N",
  ЕНД: "ISNA",
  ЕОШ: "ISERR",
  ЕОШИБКА: "ISERROR",
  ЕЧЁТН: "ISEVEN",
  ЕЧЕТН: "ISEVEN",
  ЕНЕЧЁТ: "ISODD",
  ЕНЕЧЕТ: "ISODD",
  ЕЛОГИЧ: "ISLOGICAL",
  ЕНЕТЕКСТ: "ISNONTEXT",
  ЕССЫЛКА: "ISREF",
  СЧИТАТЬПУСТОТЫ: "COUNTBLANK",
  "СТАНДОТКЛОН.В": "STDEV.S",
  "СТАНДОТКЛОН.Г": "STDEV.P",
  "ДИСП.В": "VAR.S",
  "ДИСП.Г": "VAR.P",
  "РАНГ.РВ": "RANK.EQ",
  "РАНГ.СР": "RANK.AVG",
  АГРЕГАТ: "AGGREGATE",
  "ЧИСТРАБДНИ.МЕЖД": "NETWORKDAYS.INTL",
  "РАБДЕНЬ.МЕЖД": "WORKDAY.INTL",
  ИСКЛИЛИ: "XOR",
  ДНИ: "DAYS",
  ЧЗНАЧ: "NUMBERVALUE",
  "Ф.ТЕКСТ": "FORMULATEXT",
  ЕФОРМУЛА: "ISFORMULA",
  ЛИСТ: "SHEET",
  ЛИСТЫ: "SHEETS",
  "ОКРВВЕРХ.МАТ": "CEILING.MATH",
  "ОКРВНИЗ.МАТ": "FLOOR.MATH",
  СОРТПО: "SORTBY",
  ПОИСКПОЗX: "XMATCH",
};
/** Русские логические константы без скобок: в файле Excel они всегда хранятся как TRUE/FALSE. */
const russianConstants: Record<string, string> = {
  ИСТИНА: "TRUE",
  ЛОЖЬ: "FALSE",
};

export type FormulaCheck = {
  normalized: string;
  serialized: string;
  compatible: boolean;
  functions: { name: string; since: number | null }[];
  /** Блокирует вставку: формула несовместима с выбранной версией или не разобрана. */
  issues: string[];
  /** Не блокирует вставку: на что обратить внимание (например, формула возвращает массив). */
  notes: string[];
};
type Token = {
  value: string;
  kind: "number" | "string" | "name" | "sheet" | "symbol";
};
const canonical = (name: string) =>
  name
    .toUpperCase()
    .replace(/^_XLFN\./, "")
    .replace(/^_XLWS\./, "");

export function inspectFormulaFunctions(
  formula: string,
  version: ExcelVersion,
) {
  const code = formula.replace(/"(?:[^"]|"")*"|'(?:[^']|'')*'/g, "");
  const names = [
    ...new Set(
      [...code.matchAll(/([\p{L}_][\p{L}\p{N}_.]*)\s*\(/gu)].map((m) =>
        canonical(m[1]),
      ),
    ),
  ];
  return names.map((name) => ({
    name,
    since: functionVersions[name] ?? null,
    supported: functionVersions[name]
      ? functionVersions[name] <= versionRank(version)
      : null,
  }));
}
export type WorkbookCompatibility = {
  version: ExcelVersion;
  formulaCount: number;
  unsupported: { sheet: string; cell: string; name: string; since: number }[];
  unknown: string[];
  truncated: boolean;
};

/** Lexical normalization never touches text literals or quoted sheet names. No evaluation. */
function tokenize(input: string, syntax: FormulaSyntax): Token[] {
  const tokens: Token[] = [];
  let rest = input;
  while (rest.length) {
    if (/^\s/.test(rest)) {
      rest = rest.slice(1);
      continue;
    }
    const quote = rest[0];
    if (quote === '"' || quote === "'") {
      let end = 1,
        closed = false;
      while (end < rest.length) {
        if (rest[end++] !== quote) continue;
        if (rest[end] === quote) {
          end++;
          continue;
        }
        closed = true;
        break;
      }
      if (!closed) throw new Error("Не закрыты кавычки / Unterminated quote");
      tokens.push({
        value: rest.slice(0, end),
        kind: quote === '"' ? "string" : "sheet",
      });
      rest = rest.slice(end);
      continue;
    }
    const number = rest.match(
      syntax === "ru"
        ? /^(?:\d+(?:,\d+)?|\.\d+)(?:[Ee][+-]?\d+)?/
        : /^(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?/,
    );
    if (number) {
      tokens.push({ value: number[0].replace(",", "."), kind: "number" });
      rest = rest.slice(number[0].length);
      continue;
    }
    const name = rest.match(/^[\p{L}_$][\p{L}\p{N}_.$]*/u);
    if (name) {
      tokens.push({ value: name[0], kind: "name" });
      rest = rest.slice(name[0].length);
      continue;
    }
    const op = rest.match(/^(?:<=|>=|<>|[+\-*/^&%=<>:,();!])/);
    if (!op)
      throw new Error(
        "Недопустимый символ / Unsupported character: " + rest[0],
      );
    if (op[0] === ";" && syntax === "en")
      throw new Error(
        "Для английского синтаксиса используйте запятые / Use commas in English syntax",
      );
    tokens.push({ value: op[0] === ";" ? "," : op[0], kind: "symbol" });
    rest = rest.slice(op[0].length);
  }
  return tokens;
}

export function checkExcelFormula(
  formula: string,
  version: ExcelVersion,
  syntax: FormulaSyntax = "en",
): FormulaCheck {
  const issues: string[] = [],
    notes: string[] = [],
    used = new Set<string>();
  const result: FormulaCheck = {
    normalized: "",
    serialized: "",
    compatible: false,
    functions: [],
    issues,
    notes,
  };
  try {
    let text = formula.trim();
    const fenced = text.match(/^```(?:excel|formula)?\s*\n([\s\S]*?)\n```$/i);
    if (fenced) text = fenced[1].trim();
    if (
      !text.startsWith("=") ||
      text.length > 8192 ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)
    )
      throw new Error(
        "Нужна одна формула с =, до 8192 символов / One formula starting with =, up to 8192 characters",
      );
    const tokens = tokenize(text.slice(1), syntax);
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.kind === "name" && tokens[i + 1]?.value === "(") {
        const name = canonical(t.value);
        t.value = syntax === "ru" ? (russianFunctionAliases[name] ?? name) : name;
        used.add(t.value);
      } else if (t.kind === "name" && syntax === "ru") {
        // ИСТИНА / ЛОЖЬ без скобок — константы; в файле они должны быть английскими.
        const constant = russianConstants[canonical(t.value)];
        if (constant) t.value = constant;
      }
    }
    let index = 0,
      depth = 0;
    const precedence: Record<string, number> = {
      "=": 1,
      "<>": 1,
      "<": 1,
      ">": 1,
      "<=": 1,
      ">=": 1,
      "&": 2,
      "+": 3,
      "-": 3,
      "*": 4,
      "/": 4,
      "^": 5,
      ":": 6,
    };
    const need = (value: string) => {
      if (tokens[index++]?.value !== value)
        throw new Error("Ожидается / Expected: " + value);
    };
    const expression = (minimum = 0): void => {
      if (++depth > 64)
        throw new Error(
          "Слишком глубокая формула / Formula nesting exceeds 64",
        );
      const token = tokens[index++];
      if (!token) throw new Error("Неполная формула / Incomplete formula");
      if (token.value === "+" || token.value === "-") expression(5);
      else if (token.value === "(") {
        expression();
        need(")");
      } else if (token.kind === "name" && tokens[index]?.value === "(") {
        index++;
        let args = 0;
        if (tokens[index]?.value !== ")") {
          expression();
          args++;
          while (tokens[index]?.value === ",") {
            index++;
            expression();
            args++;
          }
        }
        need(")");
        const arity: Record<string, [number, number]> = {
          IF: [2, 3],
          IFERROR: [2, 2],
          IFNA: [2, 2],
          ROUND: [2, 2],
          ROUNDUP: [2, 2],
          ROUNDDOWN: [2, 2],
          VLOOKUP: [3, 4],
          HLOOKUP: [3, 4],
          MATCH: [2, 3],
          XLOOKUP: [3, 6],
          SUM: [1, 255],
          AND: [1, 255],
          OR: [1, 255],
          NOT: [1, 1],
          TODAY: [0, 0],
          NOW: [0, 0],
        };
        const bounds = arity[token.value];
        if (bounds && (args < bounds[0] || args > bounds[1]))
          throw new Error("Число аргументов / Argument count: " + token.value);
      } else if (
        token.kind === "sheet" ||
        (token.kind === "name" && tokens[index]?.value === "!")
      ) {
        if (/[\[\]:\\/|]/.test(token.value))
          throw new Error(
            "Внешние ссылки запрещены / External references are not allowed",
          );
        need("!");
        const cell = tokens[index++];
        // После имени листа допустимы ячейка (A1), а также целые столбцы (A:B) и строки (1:3) — только как диапазон.
        const range = tokens[index]?.value === ":";
        if (
          !cell ||
          !(
            /^\$?[A-Z]{1,3}\$?[1-9]\d*$/i.test(cell.value) ||
            (range &&
              (/^\$?[A-Z]{1,3}$/i.test(cell.value) ||
                /^\$?[1-9]\d*$/.test(cell.value)))
          )
        )
          throw new Error(
            "После имени листа нужна ссылка A1 / Sheet reference needs A1 address",
          );
      } else if (!["name", "string", "number"].includes(token.kind))
        throw new Error(
          "Ожидается значение / Expected a value: " + token.value,
        );
      while (tokens[index]?.value === "%") index++;
      while (
        tokens[index] &&
        precedence[tokens[index].value] !== undefined &&
        precedence[tokens[index].value] >= minimum
      ) {
        const priority = precedence[tokens[index++].value];
        expression(priority + 1);
      }
      depth--;
    };
    expression();
    if (index !== tokens.length)
      throw new Error(
        "Лишний фрагмент формулы / Unexpected formula fragment: " +
          tokens[index].value,
      );
    for (const name of used) {
      const since = functionVersions[name];
      result.functions.push({ name, since: since ?? null });
      if (!since)
        issues.push("Функция не проверена / Function not verified: " + name);
      else if (since > versionRank(version))
        issues.push(
          `${name}: ${sinceLabel(since)}; выбран / selected ${excelProfiles[version].label}`,
        );
    }
    // Формула, возвращающая массив, записывается обычной, без метаданных динамического массива: Excel 2021 и
    // Microsoft 365 откроют её с оператором @ и вернут одно значение. Это не ошибка, но результат не тот, что ждут.
    const call = tokens[0]?.kind === "name" && tokens[1]?.value === "(" ? tokens[0].value : "";
    let closing = -1;
    if (call) {
      let level = 0;
      for (let i = 1; i < tokens.length; i++) {
        if (tokens[i].value === "(") level++;
        else if (tokens[i].value === ")" && --level === 0) {
          closing = i;
          break;
        }
      }
    }
    const wholeFormulaIsOneCall = !!call && closing === tokens.length - 1;
    const arrayAvailable = (name: string) => spillFunctions.has(name) && (functionVersions[name] ?? Infinity) <= versionRank(version);
    if (
      wholeFormulaIsOneCall &&
      (arrayAvailable(call) || (passThroughFunctions.has(call) && [...used].some(arrayAvailable)))
    )
      notes.push(
        "Формула возвращает массив. StoreFlow сохраняет её как обычную формулу, без метаданных динамического массива: Excel 2021/365 покажет её с оператором @ и вернёт одно значение, без разлива. Чтобы получить разлив, введите эту формулу в ячейку в самом Excel. / The formula returns an array. StoreFlow saves it as an ordinary formula without dynamic-array metadata: Excel 2021/365 shows it with the @ operator and returns a single value, with no spill. To get the spill, enter this formula in the cell in Excel itself.",
      );
    const columnNumber = (letters: string) =>
      [...letters.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      const beside = tokens[i - 1]?.value === ":" || tokens[i + 1]?.value === ":";
      // Целые строки (1:3) рядом с двоеточием: номер должен быть в пределах листа.
      if (t.kind === "number" && beside && /^\d+$/.test(t.value)) {
        if (Number(t.value) < 1 || Number(t.value) > 1048576)
          issues.push("Ссылка вне листа / Cell outside worksheet: " + t.value);
        continue;
      }
      if (t.kind !== "name") continue;
      // Целые столбцы (A:B, $A:$B) и абсолютные строки ($1:$3): проверяются границы листа.
      const wholeColumn = t.value.match(/^\$?([A-Z]{1,3})$/i);
      const wholeRow = t.value.match(/^\$([1-9]\d*)$/);
      if (beside && (wholeColumn || wholeRow)) {
        if (
          (wholeColumn && columnNumber(wholeColumn[1]) > 16384) ||
          (wholeRow && Number(wholeRow[1]) > 1048576)
        )
          issues.push("Ссылка вне листа / Cell outside worksheet: " + t.value);
        continue;
      }
      const m = t.value.match(/^\$?([A-Z]{1,3})\$?(\d+)$/i);
      if (m) {
        const col = [...m[1].toUpperCase()].reduce(
          (n, c) => n * 26 + c.charCodeAt(0) - 64,
          0,
        );
        if (col > 16384 || Number(m[2]) < 1 || Number(m[2]) > 1048576)
          issues.push("Ссылка вне листа / Cell outside worksheet: " + t.value);
      } else if (
        tokens[i + 1]?.value !== "(" &&
        tokens[i + 1]?.value !== "!" &&
        !["TRUE", "FALSE"].includes(t.value.toUpperCase()) &&
        !(
          // Целые столбцы (A:B, $A:$B) и строки ($1:$3) рядом с двоеточием — не именованные диапазоны.
          /^\$?[A-Z]{1,3}$/i.test(t.value) &&
          (tokens[i - 1]?.value === ":" || tokens[i + 1]?.value === ":")
        ) &&
        !(
          /^\$[1-9]\d*$/.test(t.value) &&
          (tokens[i - 1]?.value === ":" || tokens[i + 1]?.value === ":")
        )
      )
        issues.push(
          "Именованный диапазон требует ручной проверки / Named range needs review: " +
            t.value,
        );
    }
    result.normalized = "=" + tokens.map((t) => t.value).join("");
    result.serialized = tokens
      .map((t, i) =>
        t.kind === "name" &&
        tokens[i + 1]?.value === "(" &&
        (functionVersions[t.value] ?? 0) > 2007
          ? "_xlfn." +
            (["FILTER", "SORT"].includes(t.value) ? "_xlws." : "") +
            t.value
          : t.value,
      )
      .join("");
    // Одно и то же замечание (например, ссылка вне листа в обоих концах диапазона) показывается один раз.
    const unique = [...new Set(issues)];
    issues.length = 0;
    issues.push(...unique);
    result.compatible = !issues.length;
  } catch (e) {
    issues.push(e instanceof Error ? e.message : String(e));
  }
  return result;
}

export function buildFormulaPrompt(input: {
  version: ExcelVersion;
  task: string;
  headers: string[];
}): string {
  const profile = excelProfiles[input.version];
  const subscription = input.version === "365";
  return [
    `Create one ${profile.label.startsWith("Microsoft") ? "" : "Microsoft "}${profile.label} worksheet formula.`,
    `Target: Excel ${input.version}, application version ${profile.applicationVersion}, ${subscription ? "Microsoft 365 subscription for Windows (Current Channel)" : "perpetual Windows edition"}.`,
    "Use English function names, comma argument separators, dot decimal separator and A1 references. Start with =.",
    "Use only functions available in this exact Excel edition. For older versions prefer INDEX/MATCH or VLOOKUP instead of XLOOKUP, and IF/IFERROR instead of IFS/IFNA when unavailable.",
    ...(subscription
      ? [
          "Dynamic array functions (XLOOKUP, FILTER, UNIQUE, SORT, TEXTSPLIT and others) are available, but the formula is saved into ONE cell as an ordinary formula without spill: prefer a formula that returns a single value (wrap array results in TEXTJOIN, SUM, INDEX and the like). Do not use LET or LAMBDA: the checker cannot verify their parameter names.",
        ]
      : []),
    "Do not use macros, external workbook links, web/network functions, add-ins or DDE. Return one formula, then explain required input cells and assumptions. Do not invent input values.",
    "Task: " + input.task.trim(),
    input.headers.length
      ? "Column headers, in order (no data rows): " +
        JSON.stringify(input.headers)
      : "No workbook data supplied. State the required cells explicitly.",
  ].join("\n");
}
const version = z.enum(excelVersions).default("2007");
const formula = z.string().min(1).max(9000);
const syntax = z.enum(["en", "ru"]).default("en");
export const formulaActions = {
  excelFormulaCopy: z.object({ prompt: z.string().min(1).max(70000) }),
  excelFormulaCheck: z.object({ version, formula, syntax }),
  excelFormulaPrompt: z.object({
    version,
    task: z.string().trim().min(1).max(4000),
    headers: z.array(z.string().max(300)).max(200).default([]),
  }),
  excelFormulaProviderOpen: z.object({ provider: z.enum(["oreate", "kooko"]) }),
  excelFormulaExport: z.object({
    version,
    formula,
    syntax,
    cell: z.string().regex(/^[A-Za-z]{1,3}[1-9]\d{0,5}$/),
    token: z.string().uuid().optional(),
    sheet: z.string().max(31).optional(),
    confirm: z.literal(true),
  }),
};
