import { describe, expect, it } from "vitest";
import { excelDays } from "../src/core/table/xlsx-stream";

const iso = (serial: number, date1904 = false) =>
  new Date(Math.round(excelDays(serial, date1904) * 86400000))
    .toISOString()
    .slice(0, 19);

describe("Excel serial dates", () => {
  it("1900 system: numbers 1-59 are shifted by one day (Excel counts 29.02.1900)", () => {
    expect(iso(1)).toBe("1900-01-01T00:00:00");
    expect(iso(59)).toBe("1900-02-28T00:00:00");
    expect(iso(61)).toBe("1900-03-01T00:00:00");
  });
  it("modern dates and fractions are unchanged", () => {
    expect(iso(25569)).toBe("1970-01-01T00:00:00");
    expect(iso(46311)).toBe("2026-10-16T00:00:00");
    expect(iso(46311.5)).toBe("2026-10-16T12:00:00");
  });
  it("refuses the non-existent 29.02.1900", () => {
    expect(() => excelDays(60, false)).toThrow("не существует");
    expect(() => excelDays(60.5, false)).toThrow("не существует");
  });
  it("1904 system has its own epoch", () => {
    expect(iso(0, true)).toBe("1904-01-01T00:00:00");
    expect(iso(1, true)).toBe("1904-01-02T00:00:00");
  });
  it("keeps time-only values (below 1) on the previous behaviour", () => {
    expect(iso(0.25)).toBe("1899-12-30T06:00:00");
  });
});
