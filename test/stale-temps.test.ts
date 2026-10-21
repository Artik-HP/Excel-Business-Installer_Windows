import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  STALE_TEMP_AGE_MS,
  isWriteLeftover,
  removeStaleSiblingTemps,
  removeStaleWriteLeftovers,
} from "../src/core/table/stale-temps";
import { createTableWriter } from "../src/core/table/formats";
import { runTransfer } from "../src/core/table/transfer";
import { transferDefSchema } from "../src/shared/transfer";
import { ExcelEngine } from "../src/core/excel";
import { saveBook } from "../src/core/trading/workbook";
import ExcelJS from "exceljs";

// Проход 3 аудита (20.10.2026): после жёсткой остановки процесса посреди записи в папке пользователя оставались
// служебные файлы «.<uuid>.staged.xlsx.<uuid>.tmp» и «<имя>.<uuid>.tmp» (проба crash-transfer: 1–2 из 12 остановок).
// Теперь они убираются при следующей записи в ту же папку — только свои и только старые.

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const tempDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-stale-"));
  dirs.push(dir);
  return dir;
};
/** Файл с временем изменения в прошлом (на `ageMs` назад). */
const put = (dir: string, name: string, ageMs: number) => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, "x");
  const when = new Date(Date.now() - ageMs);
  fs.utimesSync(file, when, when);
  return file;
};
const OLD = STALE_TEMP_AGE_MS + 60_000;
const FRESH = 5_000;

describe("isWriteLeftover: узнаёт только собственные следы программы", () => {
  const id = randomUUID();
  const id2 = randomUUID();
  it.each([
    `.${id}.staged.xlsx`,
    `.${id}.staged.csv`,
    `.${id}.staged`,
    `.${id}.staged.xlsx.${id2}.tmp`,
    `.${id.toUpperCase()}.staged.XLSX`,
  ])("файл переноса: %s", (name) => {
    expect(isWriteLeftover(name)).toBe(true);
  });
  it("временная копия выбранного файла: отчёт.xlsx.<uuid>.tmp", () => {
    expect(isWriteLeftover(`отчёт.xlsx.${id}.tmp`, ["отчёт.xlsx"])).toBe(true);
    // без имени цели такие файлы не узнаются: чужой «.tmp» рядом с другим файлом не трогается
    expect(isWriteLeftover(`отчёт.xlsx.${id}.tmp`)).toBe(false);
    expect(isWriteLeftover(`отчёт.xlsx.${id}.tmp`, ["другой.xlsx"])).toBe(false);
  });
  it.each([
    "отчёт.xlsx",
    "отчёт.xlsx.tmp",
    "отчёт.xlsx.backup.tmp",
    ".staged.xlsx",
    `${id}.staged.xlsx`,
    `.${id.slice(0, 30)}.staged.xlsx`,
    `.${id}.staged.xlsx.tmp`,
    `.${id}.staged.xlsx.${id2}.tmp.bak`,
    `отчёт.xlsx.${id}.tmp.xlsx`,
  ])("не след программы: %s", (name) => {
    expect(isWriteLeftover(name, ["отчёт.xlsx"])).toBe(false);
  });
  it("специальные символы в имени цели не превращаются в шаблон", () => {
    expect(isWriteLeftover(`a+b (1).xlsx.${id}.tmp`, ["a+b (1).xlsx"])).toBe(true);
    expect(isWriteLeftover(`aab (1).xlsx.${id}.tmp`, ["a+b (1).xlsx"])).toBe(false);
  });
});

describe("removeStaleWriteLeftovers", () => {
  it("убирает старые следы, оставляет свежие, чужие файлы и папки", async () => {
    const dir = tempDir();
    const oldStaged = `.${randomUUID()}.staged.xlsx`;
    const oldStagedTmp = `.${randomUUID()}.staged.xlsx.${randomUUID()}.tmp`;
    const freshStaged = `.${randomUUID()}.staged.xlsx`;
    put(dir, oldStaged, OLD);
    put(dir, oldStagedTmp, OLD);
    put(dir, freshStaged, FRESH);
    put(dir, "отчёт.xlsx", OLD);
    put(dir, "заметки.tmp", OLD);
    fs.mkdirSync(path.join(dir, `.${randomUUID()}.staged.xlsx`)); // папка с «нашим» именем — не трогается
    const removed = await removeStaleWriteLeftovers(dir);
    expect(removed.sort()).toEqual([oldStaged, oldStagedTmp].sort());
    const left = fs.readdirSync(dir);
    expect(left).toContain(freshStaged);
    expect(left).toContain("отчёт.xlsx");
    expect(left).toContain("заметки.tmp");
    expect(left).toHaveLength(4);
  });
  it("граница возраста: ровно предел — убирается, на секунду моложе — нет", async () => {
    const dir = tempDir();
    const a = put(dir, `.${randomUUID()}.staged.csv`, 0);
    const b = put(dir, `.${randomUUID()}.staged.csv`, 0);
    const now = Date.now();
    const at = (file: string, ms: number) => fs.utimesSync(file, new Date(ms), new Date(ms));
    at(a, now - STALE_TEMP_AGE_MS);
    at(b, now - STALE_TEMP_AGE_MS + 1_000);
    const removed = await removeStaleWriteLeftovers(dir, { now });
    expect(removed).toEqual([path.basename(a)]);
    expect(fs.existsSync(b)).toBe(true);
  });
  it("нет папки — пустой результат, без исключения", async () => {
    await expect(removeStaleWriteLeftovers(path.join(os.tmpdir(), `sf-none-${randomUUID()}`))).resolves.toEqual([]);
  });
  it("removeStaleSiblingTemps убирает временные копии только этого файла", async () => {
    const dir = tempDir();
    const target = path.join(dir, "Прайс 2026.xlsx");
    const own = put(dir, `Прайс 2026.xlsx.${randomUUID()}.tmp`, OLD);
    const other = put(dir, `Остатки.xlsx.${randomUUID()}.tmp`, OLD);
    await removeStaleSiblingTemps(target);
    expect(fs.existsSync(own)).toBe(false);
    expect(fs.existsSync(other)).toBe(true);
  });
});

describe("запись файлов пользователя убирает следы прошлых прерванных записей", () => {
  it("createTableWriter: старый «<файл>.<uuid>.tmp» исчезает, файл записан", async () => {
    const dir = tempDir();
    const file = path.join(dir, "выгрузка.csv");
    const stale = put(dir, `выгрузка.csv.${randomUUID()}.tmp`, OLD);
    const fresh = put(dir, `выгрузка.csv.${randomUUID()}.tmp`, FRESH);
    const writer = await createTableWriter(file, ["A"], { delimiter: ";" });
    await writer.write(["1"]);
    await writer.close();
    expect(fs.existsSync(stale)).toBe(false);
    expect(fs.existsSync(fresh)).toBe(true); // мог принадлежать записи, которая идёт сейчас
    expect(fs.readFileSync(file, "utf8")).toContain("A");
  });

  it("выгрузка XLSX модуля Excel и сохранение книги «Торговых таблиц» тоже убирают свои старые «.tmp»", async () => {
    const dir = tempDir();
    const report = path.join(dir, "отчёт.xlsx");
    const staleReport = put(dir, `отчёт.xlsx.${randomUUID()}.tmp`, OLD);
    await new ExcelEngine(null as never).write(report, ["Товар", "Кол-во"], [["Чай", 3]]);
    expect(fs.existsSync(staleReport)).toBe(false);
    expect(fs.statSync(report).size).toBeGreaterThan(0);

    const plan = path.join(dir, "план.xlsx");
    const stalePlan = put(dir, `план.xlsx.${randomUUID()}.tmp`, OLD);
    const book = new ExcelJS.Workbook();
    book.addWorksheet("Лист1").addRow(["A"]);
    await saveBook(plan, book);
    expect(fs.existsSync(stalePlan)).toBe(false);
    expect(fs.existsSync(plan)).toBe(true);
    expect(fs.readdirSync(dir).sort()).toEqual(["отчёт.xlsx", "план.xlsx"]);
  });

  const transfer = (dir: string, dryRun: boolean) => {
    const src = path.join(dir, "src.csv");
    fs.writeFileSync(src, "SKU;Кол-во\nA-1;5\nA-2;7\n");
    return runTransfer({
      def: transferDefSchema.parse({ mode: "copy", columns: [{ source: "SKU", target: "SKU" }, { source: "Кол-во", target: "Кол-во" }] }),
      sources: [{ id: "s", name: "src.csv", path: src }],
      dryRun,
      hooks: { cancelled: () => false, progress: () => {} },
      output: { file: path.join(dir, "out", "результат.xlsx"), backupDir: path.join(dir, "backup") },
    });
  };
  it("перенос: старые следы прерванного переноса в папке результата убраны, свежие остались", async () => {
    const dir = tempDir();
    const out = path.join(dir, "out");
    fs.mkdirSync(out);
    const oldStaged = put(out, `.${randomUUID()}.staged.xlsx`, OLD);
    const oldTmp = put(out, `.${randomUUID()}.staged.xlsx.${randomUUID()}.tmp`, OLD);
    const fresh = put(out, `.${randomUUID()}.staged.xlsx`, FRESH);
    const user = put(out, "мой файл.xlsx", OLD);
    const result = await transfer(dir, false);
    expect(result.outputs).toHaveLength(1);
    expect(fs.existsSync(oldStaged)).toBe(false);
    expect(fs.existsSync(oldTmp)).toBe(false);
    expect(fs.existsSync(fresh)).toBe(true);
    expect(fs.existsSync(user)).toBe(true);
    // кроме результата и свежего следа — ничего нового: сам перенос своих следов не оставил
    expect(fs.readdirSync(out).sort()).toEqual([path.basename(fresh), "мой файл.xlsx", "результат.xlsx"].sort());
  });
  it("пробный прогон ничего не убирает и не пишет", async () => {
    const dir = tempDir();
    const out = path.join(dir, "out");
    fs.mkdirSync(out);
    const oldStaged = put(out, `.${randomUUID()}.staged.xlsx`, OLD);
    await transfer(dir, true);
    expect(fs.existsSync(oldStaged)).toBe(true);
    expect(fs.readdirSync(out)).toEqual([path.basename(oldStaged)]);
  });
});
