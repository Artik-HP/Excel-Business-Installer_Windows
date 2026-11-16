import { describe, expect, it } from "vitest";
import { formatDate, parseDate } from "../src/core/table/dates";
import { compile } from "../src/core/table/expr";

// Аудит 18.10 (O3): шаблон «dd.mm.yyyy» в стиле Excel давал «dd.00.yyyy», потому что «mm» считалось минутами.
const stamp = parseDate("2026-03-05 07:08:09")!;
const dateOnly = parseDate("2026-03-05")!;

describe("FORMATDATE: шаблоны", () => {
  it("прежние заглавные шаблоны дают прежний результат", () => {
    expect(formatDate(stamp, "DD.MM.YYYY")).toBe("05.03.2026");
    expect(formatDate(stamp, "YYYY-MM-DD HH:mm:SS")).toBe("2026-03-05 07:08:09");
    expect(formatDate(stamp, "DD/MM/YY")).toBe("05/03/26");
    expect(formatDate(stamp, "ДД.ММ.ГГГГ ЧЧ:мм:СС")).toBe("05.03.2026 07:08:09");
  });
  it("запись Excel в нижнем регистре понимается: mm — месяц, если рядом нет часов и секунд", () => {
    expect(formatDate(stamp, "dd.mm.yyyy")).toBe("05.03.2026");
    expect(formatDate(stamp, "yyyy-mm-dd")).toBe("2026-03-05");
    expect(formatDate(stamp, "dd.mm.yy")).toBe("05.03.26");
    expect(formatDate(stamp, "дд.мм.гггг")).toBe("05.03.2026");
  });
  it("mm — минуты рядом с часами и секундами, при любых разделителях", () => {
    expect(formatDate(stamp, "hh:mm")).toBe("07:08");
    expect(formatDate(stamp, "hh:mm:ss")).toBe("07:08:09");
    expect(formatDate(stamp, "mm:ss")).toBe("08:09");
    expect(formatDate(stamp, "dd.mm.yyyy hh:mm")).toBe("05.03.2026 07:08");
    expect(formatDate(stamp, "yyyy-mm-dd hh-mm")).toBe("2026-03-05 07-08");
    expect(formatDate(stamp, "чч:мм")).toBe("07:08");
  });
  it("заглавное MM остаётся месяцем даже рядом с часами", () => {
    expect(formatDate(stamp, "HH:MM")).toBe("07:03");
  });
  it("прочий текст выводится как есть; даты без времени дают нули", () => {
    expect(formatDate(stamp, "Дата: dd.mm.yyyy г.")).toBe("Дата: 05.03.2026 г.");
    expect(formatDate(dateOnly, "dd.mm.yyyy hh:mm")).toBe("05.03.2026 00:00");
    expect(formatDate(dateOnly, "без токенов")).toBe("без токенов");
    expect(formatDate(dateOnly, "")).toBe("");
  });
  it("работает и в формуле FORMATDATE", () => {
    const run = (pattern: string) =>
      compile(`FORMATDATE([d], "${pattern}")`, ["d"]).evaluateText(["2026-03-05"]);
    expect(run("dd.mm.yyyy")).toBe("05.03.2026");
    expect(run("DD.MM.YYYY")).toBe("05.03.2026");
    expect(run("yyyy/mm/dd")).toBe("2026/03/05");
  });
});
