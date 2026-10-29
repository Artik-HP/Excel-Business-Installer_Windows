import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import {
  checkExcelFormula,
  excelVersions,
  excelProfiles,
  formulaProviders,
  buildFormulaPrompt,
  inspectFormulaFunctions,
  sinceLabel,
  versionRank,
} from "../src/shared/excel-compatibility";
import { actions, type Preview } from "../src/shared/contracts";
import { patchWorkbook } from "../src/core/trading/ooxml";
import {
  openTradeFiles,
  inspectTradeCompatibility,
  exportOriginal,
} from "../src/core/trading/workbook";
import { Service } from "../src/core/service";

const dirs: string[] = [],
  services: Service[] = [];
afterEach(async () => {
  for (const svc of services.splice(0)) {
    svc.workflow.dispose();
    svc.db.close();
  }
  for (const dir of dirs.splice(0)) {
    const real = await fs.realpath(dir),
      temp = await fs.realpath(os.tmpdir());
    if (
      !real.startsWith(temp + path.sep) ||
      !path.basename(real).startsWith("sf-compat-")
    )
      throw new Error("Unexpected test directory");
    await fs.rm(real, { recursive: true, force: true });
  }
});
async function root() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-compat-"));
  dirs.push(dir);
  return dir;
}
async function fixture() {
  const book = new ExcelJS.Workbook(),
    sheet = book.addWorksheet("Data");
  sheet.addRows([
    ["SKU", "Stock", "Order"],
    ["007", 3, { formula: "B2*2", result: 6 }],
  ]);
  sheet.getCell("C2").numFmt = "0.00";
  return Buffer.from(await book.xlsx.writeBuffer());
}
const example = "=IFERROR(ROUNDUP(MAX(0,10-3),0),0)";
it.each(excelVersions)(
  "accepts the portable example for Excel %s",
  (version) => {
    const result = checkExcelFormula(example, version);
    expect(result.compatible).toBe(true);
    expect(result.serialized).toBe(example.slice(1));
  },
);
it.each([
  ["2007", "=AGGREGATE(9,0,A1:A3)", false],
  ["2010", "=AGGREGATE(9,0,A1:A3)", true],
  ["2010", "=IFNA(A1,0)", false],
  ["2013", "=IFNA(A1,0)", true],
  ["2013", "=FORECAST.LINEAR(A1,B1:B3,C1:C3)", false],
  ["2016", "=FORECAST.LINEAR(A1,B1:B3,C1:C3)", true],
  ["2016", '=TEXTJOIN(",",TRUE,A1:A3)', false],
  ["2019", '=TEXTJOIN(",",TRUE,A1:A3)', true],
  ["2019", "=XLOOKUP(A1,B1:B3,C1:C3)", false],
  ["2021", "=XLOOKUP(A1,B1:B3,C1:C3)", true],
  ["2021", '=TEXTSPLIT(A1,",")', false],
] as const)("filters version %s / %s", (version, formula, supported) => {
  expect(checkExcelFormula(formula, version).compatible).toBe(supported);
});
it.each(excelVersions.filter((v) => v !== "2021" && v !== "365"))(
  "rejects XLOOKUP in perpetual Excel %s",
  (version) => {
    expect(
      checkExcelFormula("=XLOOKUP(A1,B1:B3,C1:C3)", version).compatible,
    ).toBe(false);
  },
);
it.each([
  '=WEBSERVICE("https://example.com")',
  '=HYPERLINK("https://example.com")',
  '=RTD("x","","x")',
  '=CALL("x")',
  "=cmd|' /C calc'!A0",
  "='[external.xlsx]Sheet1'!A1",
  "='https://example.com/sheet'!A1",
  "=[external.xlsx]Sheet1!A1",
  "=SUM(1+)",
  "=SUM(1,2",
  "=IF(A1)",
  "=IFERROR(1)",
  "=A1 B1",
  "=1;2",
  "=FOOBAR(A1)",
  "=UndefinedName+1",
  "=ZZZ1",
  "=A1048577",
  "=A0",
  '=SUM("unclosed)',
  "=SUM(A1)#",
  "=1\u0000",
])("rejects unsafe, unsupported or malformed formula %s", (formula) => {
  expect(checkExcelFormula(formula, "2021").compatible).toBe(false);
});
it("normalizes Russian syntax without changing literals, sheet names or numeric meaning", () => {
  const result = checkExcelFormula(
    "=ЕСЛИОШИБКА(ОКРУГЛ(1,5+'O''Brien'!A2;0);\"текст;1,5\")",
    "2007",
    "ru",
  );
  expect(result.compatible).toBe(true);
  expect(result.normalized).toBe(
    "=IFERROR(ROUND(1.5+'O''Brien'!A2,0),\"текст;1,5\")",
  );
});
it("ignores function-looking text in literals and preserves future-function prefixes for XLSX", () => {
  expect(inspectFormulaFunctions('IF(A1,"XLOOKUP(A1)",0)', "2007")).toEqual([
    { name: "IF", since: 2007, supported: true },
  ]);
  expect(
    checkExcelFormula("=_xlfn._xlws.FILTER(A1:B3,A1:A3>0)", "2021").serialized,
  ).toBe("_xlfn._xlws.FILTER(A1:B3,A1:A3>0)");
  expect(
    checkExcelFormula("=XLOOKUP(A1,B1:B3,C1:C3)", "2021").serialized,
  ).toContain("_xlfn.XLOOKUP");
});
describe("Microsoft 365 profile", () => {
  const modern: [string, string][] = [
    ["XLOOKUP", "=XLOOKUP(A1,B1:B3,C1:C3)"],
    ["FILTER", "=FILTER(A1:B3,A1:A3>0)"],
    ["TEXTSPLIT", '=TEXTSPLIT(A1,",")'],
    ["TEXTBEFORE", '=TEXTBEFORE(A1,"-")'],
    ["TEXTAFTER", '=TEXTAFTER(A1,"-")'],
    ["VSTACK", "=VSTACK(A1:A3,B1:B3)"],
    ["HSTACK", "=HSTACK(A1:A3,B1:B3)"],
    ["TAKE", "=TAKE(A1:A9,3)"],
    ["DROP", "=DROP(A1:A9,1)"],
    ["CHOOSECOLS", "=CHOOSECOLS(A1:C3,1)"],
    ["CHOOSEROWS", "=CHOOSEROWS(A1:C3,1)"],
    ["TOCOL", "=TOCOL(A1:B3)"],
    ["TOROW", "=TOROW(A1:B3)"],
    ["WRAPCOLS", "=WRAPCOLS(A1:A9,3)"],
    ["WRAPROWS", "=WRAPROWS(A1:A9,3)"],
    ["EXPAND", "=EXPAND(A1:B2,3,3)"],
    ["ARRAYTOTEXT", "=ARRAYTOTEXT(A1:A3)"],
    ["VALUETOTEXT", "=VALUETOTEXT(A1)"],
  ];
  it("is the last profile, behaves as the newest and is not a number to compare as 365 < 2007", () => {
    expect(excelVersions.at(-1)).toBe("365");
    expect(excelProfiles["365"]).toEqual({ label: "Microsoft 365", applicationVersion: "16.0" });
    for (const version of excelVersions.filter((v) => v !== "365"))
      expect(versionRank("365")).toBeGreaterThan(versionRank(version));
    expect(versionRank("2007")).toBe(2007);
    expect(actions.excelFormulaCheck.safeParse({ version: "365", formula: "=1", syntax: "en" }).success).toBe(true);
    // «360» и прочее, чего нет в списке профилей, схема не принимает
    for (const wrong of ["360", "2022", "M365", "Excel 365"])
      expect(actions.excelFormulaCheck.safeParse({ version: wrong, formula: "=1", syntax: "en" }).success, wrong).toBe(false);
  });
  it.each(modern)("accepts %s", (_name, formula) => {
    const result = checkExcelFormula(formula, "365");
    expect(result.issues, formula).toEqual([]);
    expect(result.compatible, formula).toBe(true);
  });
  it.each(modern.filter(([name]) => name !== "XLOOKUP" && name !== "FILTER"))(
    "%s is refused by Excel 2021 and older and the message names Microsoft 365",
    (name, formula) => {
      for (const version of ["2007", "2016", "2019", "2021"] as const) {
        const result = checkExcelFormula(formula, version);
        expect(result.compatible, `${version} ${formula}`).toBe(false);
        expect(result.issues.join(" ")).toContain(`${name}: Microsoft 365; выбран / selected Excel ${version}`);
      }
    },
  );
  it("keeps the old wording for functions of perpetual editions", () => {
    expect(checkExcelFormula("=XLOOKUP(A1,B1:B3,C1:C3)", "2019").issues).toEqual([
      "XLOOKUP: Excel 2021+; выбран / selected Excel 2019",
    ]);
  });
  it("does not lift the limits for unverified or variable-based functions", () => {
    for (const formula of [
      "=LET(x,A1*2,x+1)",
      "=LAMBDA(x,x+1)(2)",
      "=MAP(A1:A5,LAMBDA(x,x*2))",
      "=GROUPBY(A1:A9,B1:B9,SUM)",
      "=PIVOTBY(A1:A9,B1:B9,C1:C9,SUM)",
      '=REGEXTEST(A1,"a")',
      '=WEBSERVICE("https://example.com")',
      '=INDIRECT("A1")',
      "=STOCKHISTORY(A1,B1)",
    ])
      expect(checkExcelFormula(formula, "365").compatible, formula).toBe(false);
    expect(checkExcelFormula("=GROUPBY(A1:A9,B1:B9,SUM)", "365").issues.join(" ")).toContain("Function not verified: GROUPBY");
  });
  it("serializes modern functions with the prefixes a workbook file needs", () => {
    const cases: [string, string][] = [
      ["=XLOOKUP(A1,B1:B3,C1:C3)", "_xlfn.XLOOKUP(A1,B1:B3,C1:C3)"],
      ["=FILTER(A1:B3,A1:A3>0)", "_xlfn._xlws.FILTER(A1:B3,A1:A3>0)"],
      ["=SORT(A1:A9)", "_xlfn._xlws.SORT(A1:A9)"],
      ["=SORTBY(A1:A9,B1:B9)", "_xlfn.SORTBY(A1:A9,B1:B9)"],
      ['=TEXTSPLIT(A1,",")', '_xlfn.TEXTSPLIT(A1,",")'],
      ["=TOCOL(A1:B3)", "_xlfn.TOCOL(A1:B3)"],
      ["=EXPAND(A1:B2,3,3)", "_xlfn.EXPAND(A1:B2,3,3)"],
      ["=ARRAYTOTEXT(A1:A3)", "_xlfn.ARRAYTOTEXT(A1:A3)"],
    ];
    for (const [formula, serialized] of cases) expect(checkExcelFormula(formula, "365").serialized, formula).toBe(serialized);
  });
  it("warns that a formula returning an array is saved without a spill, and only when that is really so", () => {
    const note = (formula: string, version: "2019" | "2021" | "365" = "365", syntax: "en" | "ru" = "en") =>
      checkExcelFormula(formula, version, syntax).notes;
    expect(note("=FILTER(A1:B3,A1:A3>0)")).toHaveLength(1);
    expect(note("=FILTER(A1:B3,A1:A3>0)")[0]).toContain("@");
    expect(note("=FILTER(A1:B3,A1:A3>0)")[0]).toContain("no spill");
    expect(note('=IFERROR(FILTER(A1:B3,A1:A3>0),"")')).toHaveLength(1);
    expect(note("=UNIQUE(A1:A9)", "2021")).toHaveLength(1);
    expect(note("=ФИЛЬТР(A1:B3;A1:A3>0)", "365", "ru")).toHaveLength(1);
    // скаляр или массив уходит внутрь функции, принимающей массив: разлива нет, замечание было бы ложной тревогой
    for (const formula of [
      "=SUM(FILTER(A1:A9,B1:B9>0))",
      '=TEXTJOIN(",",TRUE,UNIQUE(A1:A9))',
      "=XLOOKUP(A1,B1:B3,C1:C3)",
      "=IFERROR(A1,0)",
      "=SUM(A1:A3)",
    ])
      expect(note(formula), formula).toEqual([]);
    // функции нет в выбранной версии: это уже ошибка, лишнего замечания не добавляется
    expect(checkExcelFormula("=FILTER(A1:B3,A1:A3>0)", "2019").notes).toEqual([]);
    expect(checkExcelFormula("=FILTER(A1:B3,A1:A3>0)", "2019").compatible).toBe(false);
    // замечание не блокирует вставку
    expect(checkExcelFormula("=FILTER(A1:B3,A1:A3>0)", "365").compatible).toBe(true);
    expect(checkExcelFormula("=SUM(", "365").notes).toEqual([]);
  });
  it("prepares a prompt for the subscription without calling it a perpetual edition", () => {
    const prompt = buildFormulaPrompt({ version: "365", task: "Sum stock", headers: [] });
    expect(prompt).toContain("Create one Microsoft 365 worksheet formula.");
    expect(prompt).not.toContain("Microsoft Microsoft");
    expect(prompt).toContain("application version 16.0, Microsoft 365 subscription for Windows");
    expect(prompt).not.toContain("perpetual");
    expect(prompt).toContain("without spill");
    expect(prompt).toContain("Do not use LET or LAMBDA");
    const perpetual = buildFormulaPrompt({ version: "2019", task: "Sum stock", headers: [] });
    expect(perpetual).toContain("Create one Microsoft Excel 2019 worksheet formula.");
    expect(perpetual).toContain("perpetual Windows edition");
    expect(perpetual).not.toContain("without spill");
  });
  it("labels functions newer than Excel 2021 as Microsoft 365 and keeps the year for older ones", () => {
    expect(sinceLabel(2013)).toBe("Excel 2013+");
    expect(sinceLabel(2021)).toBe("Excel 2021+");
    expect(sinceLabel(2024)).toBe("Microsoft 365");
  });
});
it("prepares a version-specific prompt without workbook rows, and only opens fixed sites", () => {
  const prompt = buildFormulaPrompt({
    version: "2013",
    task: "Calculate order",
    headers: ["SKU", "Stock"],
  });
  expect(prompt).toContain("application version 15.0");
  expect(prompt).toContain("no data rows");
  expect(
    actions.excelFormulaProviderOpen.safeParse({
      provider: "https://evil.example",
    }).success,
  ).toBe(false);
  expect(new URL(formulaProviders.oreate.url).hostname).toBe(
    "www.oreateai.com",
  );
  expect(new URL(formulaProviders.kooko.url).hostname).toBe("kooko.ai");
  expect(excelProfiles["2019"].applicationVersion).toBe("16.0");
  expect(excelProfiles["2021"].applicationVersion).toBe("16.0");
});
it.each([true, false])(
  "preserves calculation properties on an edited original, paired=%s",
  async (paired) => {
    const zip = await JSZip.loadAsync(await fixture());
    let xml = await zip.file("xl/workbook.xml")!.async("string");
    const attributes =
      'calcMode="manual" iterate="1" iterateCount="500" iterateDelta="0.0001" fullPrecision="0"';
    xml = xml.replace(
      /<calcPr\b[^>]*\/>/,
      paired ? `<calcPr ${attributes}></calcPr>` : `<calcPr ${attributes}/>`,
    );
    zip.file("xl/workbook.xml", xml);
    const bytes = await patchWorkbook(
      await zip.generateAsync({ type: "nodebuffer" }),
      [{ sheet: "Data", row: 2, column: 1, value: 4 }],
    );
    const out = await JSZip.loadAsync(bytes),
      result = await out.file("xl/workbook.xml")!.async("string");
    for (const attr of attributes.split(" ")) expect(result).toContain(attr);
    expect(result).toContain('fullCalcOnLoad="1"');
    expect(result).toContain('forceFullCalc="1"');
    const book = new ExcelJS.Workbook();
  await book.xlsx.load(Uint8Array.from(bytes).buffer);
    expect(book.getWorksheet("Data")!.getCell("C2").formula).toBe("B2*2");
    expect(book.getWorksheet("Data")!.getCell("C2").result).toBeUndefined();
  },
);
it("inserts calcPr before extension elements and removes the stale chain consistently", async () => {
  const zip = await JSZip.loadAsync(await fixture());
  let xml = (await zip.file("xl/workbook.xml")!.async("string")).replace(
    /<calcPr\b[^>]*\/>/,
    "",
  );
  xml = xml.replace(
    "</workbook>",
    '<extLst><ext uri="audit"><a:test xmlns:a="urn:test"/></ext></extLst></workbook>',
  );
  zip.file("xl/workbook.xml", xml);
  zip.file(
    "xl/_rels/workbook.xml.rels",
    (await zip.file("xl/_rels/workbook.xml.rels")!.async("string")).replace(
      "</Relationships>",
      '<Relationship Id="calc" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/calcChain" Target="customChain.xml"/></Relationships>',
    ),
  );
  zip.file(
    "xl/customChain.xml",
    '<calcChain xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><c r="C2" i="1"/></calcChain>',
  );
  zip.file(
    "[Content_Types].xml",
    (await zip.file("[Content_Types].xml")!.async("string")).replace(
      "</Types>",
      '<Override PartName="/xl/customChain.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml"/></Types>',
    ),
  );
  const result = await JSZip.loadAsync(
    await patchWorkbook(await zip.generateAsync({ type: "nodebuffer" }), [
      { sheet: "Data", row: 2, column: 1, value: 4 },
    ]),
  );
  const out = await result.file("xl/workbook.xml")!.async("string");
  expect(out.indexOf("<calcPr")).toBeLessThan(out.indexOf("<extLst"));
  expect(result.file("xl/customChain.xml")).toBeNull();
  expect(
    await result.file("xl/_rels/workbook.xml.rels")!.async("string"),
  ).not.toContain('Id="calc"');
  expect(
    await result.file("[Content_Types].xml")!.async("string"),
  ).not.toContain("customChain.xml");
});
it("reports newer source formulas and prevents an incompatible original export", async () => {
  const dir = await root(),
    source = path.join(dir, "modern.xlsx"),
    book = new ExcelJS.Workbook();
  book.addWorksheet("Data").addRows([
    ["SKU", "Formula"],
    ["007", { formula: "_xlfn.XLOOKUP(A2,A2:A2,A2:A2)", result: "007" }],
  ]);
  await book.xlsx.writeFile(source);
  const session = await openTradeFiles([source]),
    id = session.tables[0].id;
  expect(
    inspectTradeCompatibility(session, "2019", id).unsupported[0],
  ).toMatchObject({ name: "XLOOKUP", since: 2021 });
  await expect(
    exportOriginal(session, id, path.join(dir, "old.xlsx"), "2007"),
  ).rejects.toThrow(/2021/);
  await exportOriginal(session, id, path.join(dir, "new.xlsx"), "2021");
  expect(await fs.readFile(path.join(dir, "new.xlsx"))).toEqual(
    await fs.readFile(source),
  );
});
it("exports an actual formula, keeps source formatting and existing formulas, and protects sources", async () => {
  const dir = await root(),
    source = path.join(dir, "source.xlsx"),
    output = path.join(dir, "out.xlsx"),
    before = await fixture();
  await fs.writeFile(source, before);
  const svc = new Service(path.join(dir, "data"));
  services.push(svc);
  const opened = await svc.excel.open(source);
  const input = {
    version: "2007",
    formula: example,
    cell: "D2",
    token: opened.token,
    sheet: "Data",
    confirm: true,
  };
  expect(
    actions.excelFormulaExport.safeParse({ ...input, confirm: false }).success,
  ).toBe(false);
  await svc.execute("excelFormulaExport", input, output);
  const result = new ExcelJS.Workbook();
  await result.xlsx.readFile(output);
  expect(result.getWorksheet("Data")!.getCell("D2").formula).toBe(
    example.slice(1),
  );
  expect(result.getWorksheet("Data")!.getCell("C2").formula).toBe("B2*2");
  expect(result.getWorksheet("Data")!.getCell("C2").numFmt).toBe("0.00");
  expect(result.getWorksheet("Data")!.getCell("A2").value).toBe("007");
  const zip = await JSZip.loadAsync(await fs.readFile(output));
  expect(await zip.file("xl/worksheets/sheet1.xml")!.async("string")).toContain(
    'ref="A1:D2"',
  );
  expect(await fs.readFile(source)).toEqual(before);
  await expect(
    svc.execute("excelFormulaExport", input, source),
  ).rejects.toThrow(/исходн|защищ/i);
  await expect(
    svc.execute(
      "excelFormulaExport",
      { ...input, cell: "C2" },
      path.join(dir, "overwrite-formula.xlsx"),
    ),
  ).rejects.toThrow(/формул/);
  await expect(
    svc.execute(
      "excelFormulaExport",
      { ...input, formula: "=XLOOKUP(A1,A1:A2,B1:B2)" },
      path.join(dir, "unsupported.xlsx"),
    ),
  ).rejects.toThrow(/2021/);
});
it("exports from a CSV working copy without turning other text into formulas", async () => {
  const dir = await root(),
    source = path.join(dir, "table.csv"),
    output = path.join(dir, "out.xlsx");
  await fs.writeFile(source, "SKU;Stock;Text\n007;3;=1+1\n");
  const svc = new Service(path.join(dir, "data"));
  services.push(svc);
  const p = (await svc.execute(
    "excelOpenPath",
    { path: source },
    source,
  )) as Preview;
  await svc.execute(
    "excelFormulaExport",
    {
      version: "2013",
      formula: "=IFNA(B2,0)",
      cell: "D2",
      token: p.token,
      sheet: p.sheets[0].name,
      confirm: true,
    },
    output,
  );
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(output);
  expect(book.worksheets[0].getCell("C2").value).toBe("=1+1");
  expect(book.worksheets[0].getCell("D2").formula).toBe("_xlfn.IFNA(B2,0)");
});
