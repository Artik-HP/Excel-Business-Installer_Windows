import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Service } from "../src/core/service";
import { fitText } from "../src/shared/text-fit";

// Проход 2, 19.10.2026 (N-11): уведомления в программе (заголовок до 200 знаков, текст до 1000) и сообщения Telegram (до 4000)
// обрезались молча. Теперь обрезанный текст заканчивается пометкой, а текст ровно на пределе не меняется.
const dirs: string[] = [];
const services: Service[] = [];
afterEach(() => {
  for (const svc of services.splice(0)) {
    svc.workflow.dispose();
    svc.db.close();
  }
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("fitText", () => {
  it("до предела включительно текст не меняется", () => {
    expect(fitText("", 5)).toBe("");
    expect(fitText("12345", 5)).toBe("12345");
    expect(fitText("а".repeat(1000), 1000)).toBe("а".repeat(1000));
  });
  it("на знак длиннее — ровно предел, с пометкой в конце", () => {
    const cut = fitText("123456", 5);
    expect(cut).toBe("1234…");
    expect(cut.length).toBe(5);
    const long = fitText("б".repeat(1001), 1000);
    expect(long.length).toBe(1000);
    expect(long.endsWith("…")).toBe(true);
    expect(long.startsWith("б".repeat(999))).toBe(true);
  });
  it("своя пометка учитывается в пределе; пара суррогатов на границе не разрывается", () => {
    expect(fitText("абвгдежзик", 8, " [..]")).toBe("абв [..]");
    const emoji = fitText("аб😀вг", 4); // «аб» + эмодзи занимает 4 знака; предел 4 с пометкой «…» оставляет место для 3
    expect(emoji).toBe("аб…");
    expect(/[\ud800-\udbff](?![\udc00-\udfff])/.test(emoji)).toBe(false);
  });
  it("предел не меньше пометки: не уходит в отрицательную длину", () => {
    expect(fitText("абвгд", 1, "…")).toBe("…");
    expect(fitText("абвгд", 0, "…")).toBe("…");
  });
});

describe("уведомления в программе", () => {
  it("заголовок 200 и текст 1000 знаков хранятся как есть, длиннее — с пометкой «…»", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-notify-"));
    dirs.push(dir);
    const svc = new Service(dir);
    services.push(svc);
    svc.workflow.notify("info", "т".repeat(200), "п".repeat(1000));
    svc.workflow.notify("warn", "т".repeat(201), "п".repeat(1001));
    const rows = svc.db.all<{ title: string; body: string }>("SELECT title,body FROM notifications ORDER BY rowid");
    expect(rows).toHaveLength(2);
    expect(rows[0].title).toBe("т".repeat(200));
    expect(rows[0].body).toBe("п".repeat(1000));
    expect(rows[1].title.length).toBe(200);
    expect(rows[1].title.endsWith("…")).toBe(true);
    expect(rows[1].body.length).toBe(1000);
    expect(rows[1].body.endsWith("…")).toBe(true);
  });
});
