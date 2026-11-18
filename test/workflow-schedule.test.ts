import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  dailyDue,
  fillTemplate,
  intervalDue,
  nextDailySlot,
  safeFileName,
  slotOf,
  uniqueFile,
  wildcardMatch,
} from "../src/core/workflow/schedule";

const at = (day: number, hour: number, minute = 0, month = 10) =>
  new Date(2026, month - 1, day, hour, minute);
const everyDay = [0, 1, 2, 3, 4, 5, 6];

describe("Schedule", () => {
  it("explains a due slot and finds the next scheduled weekday in local time", () => {
    expect(nextDailySlot(at(14, 8), null, "09:05", [3])).toEqual(at(14, 9, 5));
    expect(nextDailySlot(at(14, 12), null, "09:05", [3])).toEqual(at(14, 12));
    expect(nextDailySlot(at(14, 12), at(14, 9, 5), "09:05", [3])).toEqual(at(21, 9, 5));
  });
  it("builds the local time of a slot", () => {
    const slot = slotOf(at(14, 15, 30), "09:05");
    expect([slot.getFullYear(), slot.getMonth(), slot.getDate()]).toEqual([
      2026, 9, 14,
    ]);
    expect([slot.getHours(), slot.getMinutes()]).toEqual([9, 5]);
  });

  it("starts a daily run once the time has come and not before", () => {
    expect(dailyDue(at(14, 8, 59), null, "09:00", everyDay)).toBe(false);
    expect(dailyDue(at(14, 9, 0), null, "09:00", everyDay)).toBe(true);
    expect(dailyDue(at(14, 18, 0), null, "09:00", everyDay)).toBe(true);
  });

  it("does not repeat a daily run that has already happened", () => {
    expect(dailyDue(at(14, 9, 30), at(14, 9, 0), "09:00", everyDay)).toBe(
      false,
    );
    expect(dailyDue(at(14, 9, 30), at(14, 9, 20), "09:00", everyDay)).toBe(
      false,
    );
    // enabled shortly before the time: the first run is still ahead
    expect(dailyDue(at(14, 9, 0), at(14, 8, 59), "09:00", everyDay)).toBe(true);
  });

  it("catches up once after the program was closed", () => {
    // вчерашний запуск был, сегодня 09:40 — наверстываем один раз
    expect(dailyDue(at(14, 9, 40), at(13, 9, 0), "09:00", everyDay)).toBe(true);
    // не работало три дня: всё равно один запуск за сегодняшний слот
    expect(dailyDue(at(14, 9, 40), at(11, 9, 0), "09:00", everyDay)).toBe(true);
    expect(dailyDue(at(14, 9, 41), at(14, 9, 40), "09:00", everyDay)).toBe(
      false,
    );
    // следующий день до времени запуска — рано
    expect(dailyDue(at(15, 8, 0), at(14, 9, 40), "09:00", everyDay)).toBe(
      false,
    );
  });

  it("honours the weekdays", () => {
    // 14.10.2026 — среда (3)
    expect(at(14, 12).getDay()).toBe(3);
    expect(dailyDue(at(14, 12), null, "09:00", [1])).toBe(false);
    expect(dailyDue(at(14, 12), null, "09:00", [1, 3])).toBe(true);
    expect(at(18, 12).getDay()).toBe(0);
    expect(dailyDue(at(18, 12), null, "09:00", [0])).toBe(true); // воскресенье
  });

  it("handles an interval from a clean start and from the last run", () => {
    expect(intervalDue(at(14, 9), null, 15)).toBe(true);
    expect(intervalDue(at(14, 9, 14), at(14, 9, 0), 15)).toBe(false);
    expect(intervalDue(at(14, 9, 15), at(14, 9, 0), 15)).toBe(true);
    expect(intervalDue(at(15, 9), at(14, 9), 24 * 60)).toBe(true);
  });
});

describe("File masks", () => {
  it("matches names by * and ? ignoring case", () => {
    expect(wildcardMatch("Price.XLSX", "*.xlsx")).toBe(true);
    expect(wildcardMatch("price-2026.csv", "price*.csv")).toBe(true);
    expect(wildcardMatch("myprice.csv", "price*.csv")).toBe(false);
    expect(wildcardMatch("a.csv", "?.csv")).toBe(true);
    expect(wildcardMatch("ab.csv", "?.csv")).toBe(false);
    expect(wildcardMatch("anything", "*")).toBe(true);
    expect(wildcardMatch("", "*")).toBe(true);
    expect(wildcardMatch("", "?")).toBe(false);
    expect(wildcardMatch("aXbYc", "a*b*c")).toBe(true);
    expect(wildcardMatch("aXbY", "a*b*c")).toBe(false);
    expect(wildcardMatch("файл.xlsx", "ФАЙЛ.*")).toBe(true);
    // точка и скобки — обычные символы, а не регулярное выражение
    expect(wildcardMatch("priceXcsv", "price.csv")).toBe(false);
    expect(wildcardMatch("a(1).csv", "a(1).csv")).toBe(true);
  });

  it("does not explode on a hostile mask", () => {
    const started = Date.now();
    expect(wildcardMatch("a".repeat(5000), "*a*a*a*a*a*a*a*a*b")).toBe(false);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe("Templates and file names", () => {
  it("fills known placeholders and keeps the rest", () => {
    expect(
      fillTemplate("{what}-{date}", { what: "sales", date: "2026-10-14" }),
    ).toBe("sales-2026-10-14");
    expect(fillTemplate("{what}-{unknown}", { what: "x" })).toBe("x-{unknown}");
    expect(fillTemplate("n={count}", { count: 5 })).toBe("n=5");
    // подстановки не достают до свойств объекта
    expect(fillTemplate("{constructor}{toString}", {})).toBe(
      "{constructor}{toString}",
    );
  });

  it("makes a safe file name", () => {
    expect(safeFileName('a/b\\c:d*e?f"g<h>i|j')).toBe("a_b_c_d_e_f_g_h_i_j");
    expect(safeFileName("..hidden..")).toBe("hidden");
    expect(safeFileName("  spaced   out  ")).toBe("spaced out");
    expect(safeFileName("")).toBe("file");
    expect(safeFileName("...")).toBe("file");
    expect(safeFileName("a\u0000b")).toBe("a_b");
    expect(safeFileName("x".repeat(300))).toHaveLength(100);
    // имена, зарезервированные в Windows
    expect(safeFileName("CON")).toBe("_CON");
    expect(safeFileName("nul.txt")).toBe("_nul.txt");
    expect(safeFileName("COM1")).toBe("_COM1");
    expect(safeFileName("console")).toBe("console");
    // путь из шаблона не может выйти из папки
    expect(safeFileName("../../Windows/system32")).not.toContain("/");
    expect(safeFileName("..\\..\\x")).not.toContain("\\");
  });
});

describe("Unique output file", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0))
      fs.rmSync(d, { recursive: true, force: true });
  });
  it("never reuses an existing file", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-wf-"));
    dirs.push(dir);
    const first = uniqueFile(dir, "report", "xlsx");
    expect(first).toBe(path.join(dir, "report.xlsx"));
    fs.writeFileSync(first, "old");
    const second = uniqueFile(dir, "report", "xlsx");
    expect(second).toBe(path.join(dir, "report (2).xlsx"));
    fs.writeFileSync(second, "old");
    expect(uniqueFile(dir, "report", "xlsx")).toBe(
      path.join(dir, "report (3).xlsx"),
    );
    expect(fs.readFileSync(first, "utf8")).toBe("old");
    // имя из шаблона очищается и остаётся в папке
    const odd = uniqueFile(dir, "../../evil", "csv");
    expect(path.dirname(odd)).toBe(dir);
  });
});
