/** Display metadata shared with the renderer; expression execution stays in core. */
export const functionNames = [
  "UPPER", "LOWER", "PROPER", "TRIM", "CLEAN", "LEN", "LEFT", "RIGHT", "MID",
  "SUBSTITUTE", "CONCAT", "REPT", "PAD", "DIGITS", "NORMALIZE", "CONTAINS",
  "STARTSWITH", "ENDSWITH", "REGEXMATCH", "REGEXEXTRACT", "REGEXREPLACE", "SPLIT",
  "TEXT", "ROUND", "FLOOR", "CEIL", "INT", "ABS", "MOD", "POWER", "MIN", "MAX",
  "SUM", "AVG", "NUM", "IF", "IFERROR", "COALESCE", "AND", "OR", "NOT", "ISBLANK",
  "ISNUMBER", "TODAY", "DATE", "PARSEDATE", "YEAR", "MONTH", "DAY", "ADDDAYS",
  "DATEDIFF", "FORMATDATE",
] as const;
export type ExpressionFunctionName = (typeof functionNames)[number];
