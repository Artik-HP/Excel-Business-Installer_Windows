import { describe, expect, it } from "vitest";
import {
  checkExcelFormula,
  functionVersions,
  russianFunctionAliases,
} from "../src/shared/excel-compatibility";

// Регрессии проверки формул Excel, найденные независимым аудитом 18.10.2026.
describe("references to whole columns and rows", () => {
  it.each([
    "=VLOOKUP(A1,$A:$B,2,0)",
    "=SUM($A:$A)",
    "=SUM($1:$3)",
    "=SUM(Sheet1!A:A)",
    "=SUM(Sheet1!$A:$B)",
    "=SUM(Sheet1!1:3)",
    "=SUM('Мой лист'!A:C)",
    "=VLOOKUP(A2,Sheet1!A:B,2,0)",
  ])("accepts %s", (formula) => {
    const check = checkExcelFormula(formula, "2007");
    expect(check.issues).toEqual([]);
    expect(check.compatible).toBe(true);
    expect(check.serialized).toBe(formula.slice(1));
  });
  it("still refuses a bare column after a sheet name when it is not a range", () => {
    expect(checkExcelFormula("=Sheet1!A+1", "2007").compatible).toBe(false);
  });
  it.each([
    ["=SUM(ZZZ:ZZZ)", 1],
    ["=SUM(Sheet1!XFE:XFE)", 1],
    ["=SUM(1048577:1048577)", 1],
    ["=SUM(1048577:1048578)", 2],
    ["=SUM($1048577:$1048578)", 2],
    ["=SUM(0:3)", 1],
  ])(
    "refuses %s as outside the worksheet with %i distinct message(s)",
    (formula, messages) => {
      const check = checkExcelFormula(formula, "2007");
      expect(check.compatible).toBe(false);
      expect(check.issues.filter((i) => i.includes("вне листа"))).toHaveLength(
        messages,
      );
    },
  );
  it("accepts the last column and the last row", () => {
    expect(checkExcelFormula("=SUM(XFD:XFD)", "2007").compatible).toBe(true);
    expect(checkExcelFormula("=SUM(1:1048576)", "2007").compatible).toBe(true);
  });
});

describe("Russian syntax", () => {
  it("turns ИСТИНА and ЛОЖЬ into TRUE and FALSE, with and without brackets", () => {
    const bare = checkExcelFormula("=ЕСЛИ(A1>0;ИСТИНА;ЛОЖЬ)", "2007", "ru");
    expect(bare.issues).toEqual([]);
    expect(bare.serialized).toBe("IF(A1>0,TRUE,FALSE)");
    const call = checkExcelFormula("=ЕСЛИ(A1>0;ИСТИНА();ЛОЖЬ())", "2007", "ru");
    expect(call.issues).toEqual([]);
    expect(call.serialized).toBe("IF(A1>0,TRUE(),FALSE())");
  });
  it.each([
    ["=ЕСЛИМН(A1>5;1;ИСТИНА;0)", "2019", "_xlfn.IFS(A1>5,1,TRUE,0)"],
    ['=СЦЕПИТЬ(A1;" ";B1)', "2007", 'CONCATENATE(A1," ",B1)'],
    ['=ПОИСК("а";A1)', "2007", 'SEARCH("а",A1)'],
    ['=НАЙТИ("а";A1)', "2007", 'FIND("а",A1)'],
    ["=ПРОПИСН(A1)&СТРОЧН(A1)&ПРОПНАЧ(A1)", "2007", "UPPER(A1)&LOWER(A1)&PROPER(A1)"],
    ["=СРЗНАЧЕСЛИ(A:A;\">0\";B:B)", "2007", 'AVERAGEIF(A:A,">0",B:B)'],
    ["=ЕЧЁТН(A1)", "2007", "ISEVEN(A1)"],
    ["=ЕЧЕТН(A1)", "2007", "ISEVEN(A1)"],
    ["=СТАНДОТКЛОН.В(A1:A9)", "2010", "_xlfn.STDEV.S(A1:A9)"],
    ["=ПРОМЕЖУТОЧНЫЕ.ИТОГИ(9;A1:A9)", "2007", "SUBTOTAL(9,A1:A9)"],
    ["=ВПР(A2;Лист1!A:B;2;0)", "2007", "VLOOKUP(A2,Лист1!A:B,2,0)"],
  ])("translates %s", (formula, version, serialized) => {
    const check = checkExcelFormula(formula, version as "2007", "ru");
    expect(check.issues).toEqual([]);
    expect(check.serialized).toBe(serialized);
  });
  it("every Russian name points to a function of the catalogue", () => {
    for (const [russian, english] of Object.entries(russianFunctionAliases))
      expect(
        functionVersions[english],
        `${russian} → ${english} отсутствует в каталоге функций`,
      ).toBeGreaterThan(0);
  });
  it("no two Russian names differ only by case, and names are written in capitals", () => {
    const keys = Object.keys(russianFunctionAliases);
    expect(new Set(keys.map((k) => k.toUpperCase())).size).toBe(keys.length);
    for (const key of keys) expect(key).toBe(key.toUpperCase());
  });
  it("an unknown Russian function is not certified silently", () => {
    const check = checkExcelFormula("=НЕСУЩЕСТВУЮЩАЯ(A1)", "2021", "ru");
    expect(check.compatible).toBe(false);
    expect(check.issues[0]).toContain("Функция не проверена");
  });
});
