import { describe, expect, it } from "vitest";
import { checkExcelFormula, excelVersions } from "../src/shared/excel-compatibility";

// O8 (проход 2, 19.10.2026): функции, результат которых проверка не может подтвердить, не получают «совместимо» ни в одном
// профиле Excel и ни в одном синтаксисе: ссылки по тексту (INDIRECT, OFFSET), сетевые и ссылочные функции (HYPERLINK, WEBSERVICE)
// и функции с переменными (LET, LAMBDA). «Не проверено» честнее ложного «совместимо»; ограничение не снимается ради зелёной проверки.
describe("функции, которые проверка не может подтвердить", () => {
  const formulas: [string, string][] = [
    ["INDIRECT", '=INDIRECT("A"&ROW())'],
    ["OFFSET", "=OFFSET(A1,1,1)"],
    ["HYPERLINK", '=HYPERLINK("https://example.com","сайт")'],
    ["WEBSERVICE", '=WEBSERVICE("https://example.com")'],
    ["LET", "=LET(x,A1*2,x+1)"],
    ["LET", "=LET(rate,0.2,price,B2,price*(1+rate))"],
    ["LAMBDA", "=LAMBDA(x,x+1)(2)"],
    ["LAMBDA", "=MAP(A1:A5,LAMBDA(x,x*2))"],
  ];
  it.each(excelVersions.flatMap((version) => formulas.map(([name, formula]) => [version, name, formula] as const)))(
    "Excel %s: %s — %s не помечается как совместимая",
    (version, _name, formula) => {
      const result = checkExcelFormula(formula, version);
      expect(result.compatible, formula).toBe(false);
      expect(result.issues.length, formula).toBeGreaterThan(0);
    },
  );

  it("в замечании названа сама функция, а не безликая ошибка (кроме ошибок разбора)", () => {
    for (const name of ["INDIRECT", "OFFSET", "HYPERLINK", "WEBSERVICE"]) {
      const formula = name === "OFFSET" ? "=OFFSET(A1,1,1)" : name === "INDIRECT" ? '=INDIRECT("A1")' : `=${name}("https://example.com")`;
      const result = checkExcelFormula(formula, "2021");
      expect(result.issues.join(" "), name).toContain(`Function not verified: ${name}`);
    }
  });

  it("русские названия ДВССЫЛ, СМЕЩ, ГИПЕРССЫЛКА тоже не получают «совместимо»", () => {
    for (const formula of ['=ДВССЫЛ("A1")', "=СМЕЩ(A1;1;1)", '=ГИПЕРССЫЛКА("https://example.com";"сайт")'])
      expect(checkExcelFormula(formula, "2021", "ru").compatible, formula).toBe(false);
  });

  it("обычные функции по-прежнему проходят: запрет не стал слепым отказом", () => {
    for (const formula of ["=SUM(A1:A5)", '=IF(A1>5,"много","мало")', "=ROUND(A1*1.15,2)", "=VLOOKUP(A1,B:C,2,0)"])
      expect(checkExcelFormula(formula, "2007").compatible, formula).toBe(true);
    expect(checkExcelFormula("=XLOOKUP(A1,B1:B3,C1:C3)", "2021").compatible).toBe(true);
  });
});
