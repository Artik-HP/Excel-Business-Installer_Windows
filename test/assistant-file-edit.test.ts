import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { utils, write } from "xlsx";
import { Service } from "../src/core/service";
import { attachFiles } from "../src/core/assistant/attachments";
import { previewEdit, saveEdit } from "../src/core/assistant/file-edit";
import {
  Conversation,
  type ConversationDeps,
} from "../src/core/assistant/conversation";
import {
  askChatModel,
  chatAnswerSchema,
} from "../src/core/integrations/chat-model";
import { readTableFile } from "../src/core/table/formats";
import { decodeAll, encodeText } from "../src/core/table/encoding";
import type { FetchLike } from "../src/core/integrations/http";
import { actions } from "../src/shared/contracts";
import { capabilityOf, internalActions } from "../src/shared/permissions";
import { specFor } from "../src/shared/dialogs";
import {
  ATTACHMENT_CHARS,
  fileEditSchema,
  type ChatAttachment,
  type EditPreview,
  type FileEdit,
} from "../src/shared/assistant-chat";

const dirs: string[] = [];
const services: Service[] = [];
const tmp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-edit-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const s of services.splice(0)) {
    s.workflow.dispose();
    s.db.close();
  }
  for (const dir of dirs.splice(0))
    fs.rmSync(dir, { recursive: true, force: true });
});
function setup() {
  const dir = tmp();
  const svc = new Service(path.join(dir, "data"));
  services.push(svc);
  const put = (name: string, data: string | Buffer) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, data);
    return file;
  };
  const attach = async (file: string, principal?: string) =>
    (await attachFiles(svc, [file], principal))[0];
  return { dir, svc, put, attach };
}
const edit = (value: unknown) => fileEditSchema.parse(value);
const prices = [
  "SKU;Название;Цена",
  ...Array.from({ length: 300 }, (_, i) => `P-${i};Товар ${i};${i}`),
].join("\n");

describe("Workbook workflows and precise text changes", () => {
  it("pins readonly source versions from the preview even after reattachment", async () => {
    const { svc, put, attach, dir } = setup();
    const a = await attach(put("items.csv", "SKU;Price\nP1;0"));
    const price = put("prices.csv", "SKU;Price\nP1;10");
    await attach(price);
    const change = edit({
      file: "items.csv",
      sources: [{ file: "prices.csv", alias: "Prices" }],
      ops: [
        {
          op: "lookup",
          sourceSheet: "Prices",
          key: "SKU",
          sourceKey: "SKU",
          columns: [{ from: "Price", to: "Price" }],
        },
      ],
    });
    expect((await previewEdit(svc, a.id!, change)).rows[0][1]).toBe("10");
    fs.writeFileSync(price, "SKU;Price\nP1;100");
    await attach(price);
    const target = path.join(dir, "changed.xlsx");
    await expect(
      saveEdit(svc, a.id!, change, undefined, target, svc.excel),
    ).rejects.toThrow("изменился");
    expect(fs.existsSync(target)).toBe(false);
  });
  it("counts initial and final rows only once across multiple changes and accepts long source sheet names", async () => {
    const { svc, put, attach } = setup();
    const file = "customer_prices_october_2026_export.csv";
    const a = await attach(put(file, "SKU;Price\nA;1"));
    const sourceName = "customer_prices_october_2026_export";
    const change = edit({
      file,
      changes: [
        {
          action: "modify",
          sheet: sourceName,
          ops: [{ op: "appendRows", rows: [["B", "2"]] }],
        },
        { action: "rename", sheet: sourceName, name: "Data" },
        { action: "create", name: "Temp", headers: ["A"], rows: [["x"]] },
        { action: "delete", sheet: "Temp" },
      ],
    });
    expect(await previewEdit(svc, a.id!, change)).toMatchObject({
      before: 1,
      after: 2,
    });
  });
  it("saves the calculated preview without re-evaluating date expressions", async () => {
    const { svc, put, attach, dir } = setup();
    const a = await attach(put("items.csv", "SKU;Price\nP1;0"));
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
      const change = edit({
        file: "items.csv",
        ops: [{ op: "compute", name: "Date", expression: "TODAY()" }],
      });
      const preview = await previewEdit(svc, a.id!, change);
      vi.setSystemTime(new Date("2026-01-02T12:00:00Z"));
      const target = path.join(dir, "snapshot.csv");
      await saveEdit(svc, a.id!, change, undefined, target, svc.excel);
      expect((await readTableFile(target)).sheets[0].rows[0][2]).toBe(
        preview.rows[0][2],
      );
    } finally {
      vi.useRealTimers();
    }
  });
  it("detects changes even if size and modification time were restored", async () => {
    const { svc, put, attach } = setup();
    const source = put("same.md", "first");
    const time = new Date("2026-01-01T00:00:00Z");
    fs.utimesSync(source, time, time);
    const a = await attach(source);
    fs.writeFileSync(source, "other");
    fs.utimesSync(source, time, time);
    await expect(
      previewEdit(svc, a.id!, edit({ file: "same.md", content: "new" })),
    ).rejects.toThrow("изменился");
  });
  it("joins a second attached file without exporting it, and checks source ownership and freshness", async () => {
    const { svc, put, attach, dir } = setup();
    const a = await attach(
      put("items.csv", "SKU;Name\n007;Tea\n7;Coffee"),
      "owner",
    );
    const pricePath = put("prices.csv", "Code;Price\n007;12.5\n7;20");
    await attach(pricePath, "owner");
    const change = edit({
      file: "items.csv",
      sources: [{ file: "prices.csv", alias: "Prices" }],
      ops: [
        {
          op: "lookup",
          sourceSheet: "Prices",
          key: "SKU",
          sourceKey: "Code",
          columns: [{ from: "Price", to: "New price" }],
          unmatched: "fail",
        },
      ],
    });
    expect((await previewEdit(svc, a.id!, change, "owner")).rows).toEqual([
      ["007", "Tea", "12.5"],
      ["7", "Coffee", "20"],
    ]);
    const target = path.join(dir, "joined.xlsx");
    await saveEdit(svc, a.id!, change, "owner", target, svc.excel);
    expect((await readTableFile(target)).sheets).toHaveLength(1);
    await expect(previewEdit(svc, a.id!, change, "other")).rejects.toThrow(
      "не доступен",
    );
    fs.writeFileSync(pricePath, "Code;Price\n007;9000");
    await expect(previewEdit(svc, a.id!, change, "owner")).rejects.toThrow(
      "изменился",
    );
  });

  it("copies, aggregates, creates and renames sheets in order without modifying the original", async () => {
    const { svc, put, attach, dir } = setup();
    const book = utils.book_new();
    utils.book_append_sheet(
      book,
      utils.aoa_to_sheet([
        ["Category", "Price"],
        ["Tea", "0.1"],
        ["Tea", "0.2"],
        ["Coffee", "4"],
      ]),
      "Data",
    );
    const bytes = write(book, { type: "buffer", bookType: "xlsx" });
    const source = put("book.xlsx", bytes);
    const a = await attach(source);
    const change = edit({
      file: "book.xlsx",
      workbookMode: "values",
      changes: [
        {
          action: "copy",
          sheet: "Data",
          name: "Totals",
          ops: [
            {
              op: "aggregate",
              groupBy: ["Category"],
              metrics: [{ column: "Price", name: "Total", fn: "sum" }],
            },
          ],
        },
        {
          action: "create",
          name: "Notes",
          headers: ["Note"],
          rows: [["Checked"]],
        },
        { action: "rename", sheet: "Data", name: "Original" },
      ],
    });
    const preview = await previewEdit(svc, a.id!, change);
    expect(preview.sheets?.map((s) => s.name)).toEqual([
      "Totals",
      "Notes",
      "Original",
    ]);
    expect(preview.sheets?.[0].rows).toContainEqual(["Tea", "0.3"]);
    const target = path.join(dir, "result.xlsx");
    await saveEdit(svc, a.id!, change, undefined, target, svc.excel);
    const saved = await readTableFile(target);
    expect(saved.sheets.map((s) => s.name)).toEqual([
      "Original",
      "Totals",
      "Notes",
    ]);
    expect(saved.sheets[0].rows).toHaveLength(3);
    expect(fs.readFileSync(source)).toEqual(bytes);
    await expect(
      saveEdit(
        svc,
        a.id!,
        change,
        undefined,
        path.join(dir, "loss.csv"),
        svc.excel,
      ),
    ).rejects.toThrow("XLSX или ODS");
    expect(fs.existsSync(path.join(dir, "loss.csv"))).toBe(false);
  });

  it("rejects duplicate names, an empty workbook and a later invalid step atomically", async () => {
    const { svc, put, attach, dir } = setup();
    const source = put("table.csv", "SKU;Price\nA;1");
    const a = await attach(source);
    const name = (await readTableFile(source)).sheets[0].name;
    for (const changes of [
      [{ action: "copy", sheet: name, name: name.toUpperCase() }],
      [{ action: "delete", sheet: name }],
      [
        { action: "rename", sheet: name, name: "Renamed" },
        { action: "modify", sheet: "Missing", ops: [{ op: "trim" }] },
      ],
    ]) {
      const target = path.join(dir, "invalid.xlsx");
      await expect(
        saveEdit(
          svc,
          a.id!,
          edit({ file: "table.csv", changes }),
          undefined,
          target,
          svc.excel,
        ),
      ).rejects.toThrow();
      expect(fs.existsSync(target)).toBe(false);
    }
    expect(
      fileEditSchema.safeParse({
        file: "table.csv",
        changes: [{ action: "create", name: "bad/name", headers: ["A"] }],
      }).success,
    ).toBe(false);
    expect(fs.readFileSync(source, "utf8")).toBe("SKU;Price\nA;1");
  });

  it("replaces a selected occurrence, checks match counts and treats dollars literally", async () => {
    const { svc, put, attach, dir } = setup();
    const source = put("note.md", "same\r\nsame\r\nsame");
    const a = await attach(source);
    const change = edit({
      file: "note.md",
      replacements: [
        {
          find: "same",
          replace: "$&\r\nnew",
          occurrence: 2,
          expectedMatches: 3,
        },
      ],
    });
    expect((await previewEdit(svc, a.id!, change)).replaced).toBe(1);
    const target = path.join(dir, "new.md");
    await saveEdit(svc, a.id!, change, undefined, target, svc.excel);
    expect(fs.readFileSync(target, "utf8")).toBe("same\r\n$&\r\nnew\r\nsame");
    await expect(
      previewEdit(
        svc,
        a.id!,
        edit({
          file: "note.md",
          replacements: [{ find: "same", replace: "x", expectedMatches: 1 }],
        }),
      ),
    ).rejects.toThrow("совпадений");
    await expect(
      previewEdit(
        svc,
        a.id!,
        edit({
          file: "note.md",
          replacements: [{ find: "same", replace: "x", occurrence: 4 }],
        }),
      ),
    ).rejects.toThrow("вхождение");
  });

  it("adds a prefix and suffix to a truncated file and permits an explicit empty result", async () => {
    const { svc, put, attach, dir } = setup();
    const long = put("long.md", "x".repeat(5000));
    const a = await attach(long);
    const target = path.join(dir, "added.md");
    await saveEdit(
      svc,
      a.id!,
      edit({ file: "long.md", prepend: "BEGIN\n", append: "\nEND" }),
      undefined,
      target,
      svc.excel,
    );
    expect(fs.readFileSync(target, "utf8")).toBe(
      "BEGIN\n" + "x".repeat(5000) + "\nEND",
    );
    const short = await attach(put("short.md", "text"));
    await saveEdit(
      svc,
      short.id!,
      edit({ file: "short.md", content: "" }),
      undefined,
      target,
      svc.excel,
    );
    expect(fs.readFileSync(target, "utf8")).toBe("");
  });

  it("refuses unrepresentable text and exponential replacement growth", async () => {
    const { svc, put, attach } = setup();
    const a = await attach(
      put("legacy.txt", encodeText("Привет", "windows-1251", false)),
    );
    await expect(
      previewEdit(svc, a.id!, edit({ file: "legacy.txt", append: "😀" })),
    ).rejects.toThrow("кодировки");
    const b = await attach(put("short.md", "a"));
    await expect(
      previewEdit(
        svc,
        b.id!,
        edit({
          file: "short.md",
          replacements: Array.from({ length: 5 }, () => ({
            find: "a",
            replace: "a".repeat(100),
          })),
        }),
      ),
    ).rejects.toThrow("10 МБ");
  });
});

describe("Applying model edits to attached files", () => {
  it("applies table steps to the whole file, not only to the part the model saw", async () => {
    const { svc, put, attach, dir } = setup();
    const file = put("prices.csv", prices);
    const a = await attach(file);
    // Модель видит только начало таблицы, но шаги применяются ко всем 300 строкам.
    expect(a.truncated).toBe(true);
    const change = edit({
      file: "prices.csv",
      ops: [
        {
          op: "compute",
          name: "Цена с НДС",
          expression: "ROUND([Цена] * 1.2, 2)",
        },
        {
          op: "filter",
          mode: "keep",
          rule: { type: "cond", field: "Цена", op: "gte", value: "100" },
        },
      ],
    });
    const preview = await previewEdit(svc, a.id!, change);
    expect(preview).toMatchObject({
      kind: "table",
      before: 300,
      after: 200,
      headers: ["SKU", "Название", "Цена", "Цена с НДС"],
    });
    expect(preview.rows).toHaveLength(20);
    expect(preview.rows[0]).toEqual(["P-100", "Товар 100", "100", "120"]);
    expect(preview.steps.map((s) => s.removed)).toEqual([0, 100]);

    const target = path.join(dir, "prices-изменён.xlsx");
    expect(
      await saveEdit(svc, a.id!, change, undefined, target, svc.excel),
    ).toEqual({
      file: "prices-изменён.xlsx",
    });
    const saved = (await readTableFile(target)).sheets[0];
    expect(saved.headers).toEqual(["SKU", "Название", "Цена", "Цена с НДС"]);
    expect(saved.rows).toHaveLength(200);
    expect(saved.rows.at(-1)).toEqual(["P-299", "Товар 299", "299", "358.8"]);
    // Исходный файл не изменился.
    expect(fs.readFileSync(file, "utf8")).toBe(prices);
  });

  it("keeps the other sheets of a workbook and can save one sheet as CSV", async () => {
    const { svc, put, attach, dir } = setup();
    const book = utils.book_new();
    utils.book_append_sheet(
      book,
      utils.aoa_to_sheet([["Код"], ["a-1"]]),
      "Товары",
    );
    utils.book_append_sheet(book, utils.aoa_to_sheet([["Итог"], [5]]), "Итоги");
    const a = await attach(
      put("book.xlsx", write(book, { type: "buffer", bookType: "xlsx" })),
    );
    const change = edit({
      file: "book.xlsx",
      sheet: "Товары",
      ops: [{ op: "case", columns: ["Код"], mode: "upper" }],
    });
    const xlsx = path.join(dir, "book-изменён.xlsx");
    await saveEdit(svc, a.id!, change, undefined, xlsx, svc.excel);
    const sheets = (await readTableFile(xlsx)).sheets;
    expect(sheets.map((s) => s.name)).toEqual(["Товары", "Итоги"]);
    expect(sheets[0].rows).toEqual([["A-1"]]);
    expect(sheets[1].rows).toEqual([["5"]]);
    const csv = path.join(dir, "book-изменён.csv");
    await saveEdit(
      svc,
      a.id!,
      { ...change, workbookMode: "values" },
      undefined,
      csv,
      svc.excel,
    );
    expect(fs.readFileSync(csv, "utf8")).toContain("A-1");
  });

  it("replaces exact text everywhere and keeps the original encoding and line breaks", async () => {
    const { svc, put, attach, dir } = setup();
    const source = "Цена: 10 грн\r\nСкидка: $5\r\nЦена: 10 грн\r\n";
    const a = await attach(
      put("note.txt", encodeText(source, "windows-1251", false)),
    );
    const change = edit({
      file: "note.txt",
      replacements: [
        { find: "10 грн", replace: "12 грн" },
        { find: "$5", replace: "$$7" },
      ],
    });
    const preview = await previewEdit(svc, a.id!, change);
    expect(preview).toMatchObject({
      kind: "text",
      replaced: 3,
      before: 4,
      after: 4,
    });
    expect(preview.text).toBe("Цена: 12 грн\nСкидка: $$7\nЦена: 12 грн\n");
    const target = path.join(dir, "note-изменён.txt");
    await saveEdit(svc, a.id!, change, undefined, target, svc.excel);
    expect(decodeAll(fs.readFileSync(target), "windows-1251")).toBe(
      "Цена: 12 грн\r\nСкидка: $$7\r\nЦена: 12 грн\r\n",
    );
  });

  it("keeps CRLF files consistent when a replacement itself contains line breaks", async () => {
    const { svc, put, attach, dir } = setup();
    const a = await attach(put("lines.txt", "x\r\ny\r\n"));
    const change = edit({
      file: "lines.txt",
      replacements: [{ find: "x", replace: "a\r\nb" }],
    });
    const target = path.join(dir, "lines-изменён.txt");
    await saveEdit(svc, a.id!, change, undefined, target, svc.excel);
    expect(fs.readFileSync(target, "utf8")).toBe("a\r\nb\r\ny\r\n");
  });

  it("never overwrites the source when it is reached through a directory link", async () => {
    const { svc, put, attach, dir } = setup();
    const real = put("short.md", "Привет");
    const link = path.join(dir, "link");
    fs.symlinkSync(dir, link, "junction");
    const a = await attach(path.join(link, "short.md"));
    const whole = edit({ file: "short.md", content: "Новый текст" });
    // Источник открыт по пути через ссылку, а сохранение выбрано по настоящему пути (и наоборот).
    await expect(
      saveEdit(svc, a.id!, whole, undefined, real, svc.excel),
    ).rejects.toThrow("не перезаписывается");
    await expect(
      saveEdit(
        svc,
        a.id!,
        whole,
        undefined,
        path.join(link, "short.md"),
        svc.excel,
      ),
    ).rejects.toThrow("не перезаписывается");
    expect(fs.readFileSync(real, "utf8")).toBe("Привет");
  });

  it("refuses unsafe or impossible edits", async () => {
    const { svc, put, attach, dir } = setup();
    const csv = await attach(put("prices.csv", prices));
    const text = await attach(put("long.md", "строка\n".repeat(1000)));
    const short = await attach(put("short.md", "Привет"));
    await expect(
      previewEdit(
        svc,
        csv.id!,
        edit({
          file: "prices.csv",
          replacements: [{ find: "a", replace: "b" }],
        }),
      ),
    ).rejects.toThrow("шагами обработки");
    await expect(
      previewEdit(
        svc,
        text.id!,
        edit({ file: "long.md", ops: [{ op: "removeEmptyRows" }] }),
      ),
    ).rejects.toThrow("только к таблицам");
    await expect(
      previewEdit(
        svc,
        text.id!,
        edit({ file: "long.md", content: "Новый текст" }),
      ),
    ).rejects.toThrow("только начало файла");
    await expect(
      previewEdit(
        svc,
        short.id!,
        edit({
          file: "short.md",
          replacements: [{ find: "Пока", replace: "x" }],
        }),
      ),
    ).rejects.toThrow("не найден");
    await expect(
      previewEdit(
        svc,
        csv.id!,
        edit({ file: "prices.csv", sheet: "Нет", ops: [{ op: "trim" }] }),
      ),
    ).rejects.toThrow("не найден в файле");
    const whole = edit({ file: "short.md", content: "Новый текст" });
    expect((await previewEdit(svc, short.id!, whole)).text).toBe("Новый текст");
    // Исходник не перезаписывается; рабочую базу не выдать за текст.
    await expect(
      saveEdit(
        svc,
        short.id!,
        whole,
        undefined,
        path.join(dir, "short.md"),
        svc.excel,
      ),
    ).rejects.toThrow("не перезаписывается");
    await expect(
      saveEdit(
        svc,
        short.id!,
        whole,
        undefined,
        path.join(dir, "storeflow.sqlite"),
        svc.excel,
      ),
    ).rejects.toThrow("текстовым расширением");
  });

  it("accepts only the owner's unchanged attachments", async () => {
    const { svc, put, attach } = setup();
    const file = put("short.md", "Привет");
    const a = await attach(file, "owner");
    const change = edit({ file: "short.md", content: "Пока" });
    await expect(previewEdit(svc, a.id!, change, "other")).rejects.toThrow(
      "больше не доступен",
    );
    await expect(
      previewEdit(svc, "00000000-0000-4000-8000-000000000000", change, "owner"),
    ).rejects.toThrow("больше не доступен");
    fs.writeFileSync(file, "Изменено снаружи");
    await expect(previewEdit(svc, a.id!, change, "owner")).rejects.toThrow(
      "изменился или удалён",
    );
  });
});

describe("Edit contracts", () => {
  it("validates edit objects strictly", () => {
    const ok = (value: unknown) => fileEditSchema.safeParse(value).success;
    expect(ok({ file: "a.csv", ops: [{ op: "trim" }] })).toBe(true);
    expect(ok({ file: "a.csv" })).toBe(false);
    expect(ok({ file: "a.csv", ops: [{ op: "trim" }], content: "x" })).toBe(
      false,
    );
    expect(ok({ file: "a.csv", ops: [{ op: "runMacro" }] })).toBe(false);
    expect(
      ok({ file: "a.md", content: "x".repeat(ATTACHMENT_CHARS + 1) }),
    ).toBe(false);
    expect(ok({ file: "a.md", content: "x", path: "C:\\Windows\\a.md" })).toBe(
      false,
    );
    expect(
      chatAnswerSchema.safeParse({
        kind: "edit",
        reply: "Добавлю столбец",
        edit: { file: "a.csv", ops: [{ op: "trim" }] },
      }).success,
    ).toBe(true);
    expect(internalActions).toContain("assistantEditPreview");
    expect(capabilityOf("assistantEditPreview")).toBeUndefined();
    expect(capabilityOf("assistantEditSave")).toBe("assistant");
    expect(
      actions.assistantEditSave.safeParse({
        id: "not-a-uuid",
        name: "a.csv",
        edit: { file: "a.csv", ops: [{ op: "trim" }] },
      }).success,
    ).toBe(false);
  });

  it("offers a new file name in the save dialog; legacy workbooks become XLSX", () => {
    const save = (name: string) => specFor("assistantEditSave", { name })?.save;
    expect(save("Прайс.xls")).toMatchObject({
      defaultName: "Прайс-изменён.xlsx",
    });
    expect(save("note.md")).toMatchObject({
      defaultName: "note-изменён.md",
      filters: [{ extensions: ["md"] }],
    });
    expect(save('a:b"c.csv')?.defaultName).toBe("a_b_c-изменён.csv");
  });

  it("asks the model for edits only when files are attached", async () => {
    const reply = (content: unknown): FetchLike =>
      vi.fn<FetchLike>(
        async () =>
          new Response(
            JSON.stringify({
              choices: [{ message: { content: JSON.stringify(content) } }],
            }),
          ),
      );
    const answer = {
      kind: "edit",
      reply: "Переведу коды в верхний регистр",
      edit: {
        file: "a.csv",
        ops: [{ op: "case", columns: ["Код"], mode: "upper" }],
      },
    };
    const config = {
      baseUrl: "https://openrouter.ai/api/v1",
      model: "openai/gpt-6.1-sol",
    };
    const file: ChatAttachment = {
      name: "a.csv",
      kind: "table",
      text: "Код\nb-1",
      rows: 1,
      truncated: false,
    };
    const withFile = reply(answer);
    const accepted = await askChatModel(
      withFile,
      "secret",
      config,
      [
        {
          role: "user",
          content: "Сделай коды заглавными",
          attachments: [file],
        },
      ],
      "chat",
      "2026-10-25",
      "ru",
    );
    expect(accepted.ok).toBe(true);
    const body = JSON.parse(vi.mocked(withFile).mock.calls[0][1].body!);
    expect(body.max_tokens).toBe(8192);
    expect(body.messages[0].content).toContain('"kind":"edit"');
    const withoutFile = reply(answer);
    const rejected = await askChatModel(
      withoutFile,
      "secret",
      config,
      [{ role: "user", content: "Сделай коды заглавными" }],
      "auto",
      "2026-10-25",
      "ru",
    );
    expect(rejected.ok).toBe(false);
    expect(
      JSON.parse(vi.mocked(withoutFile).mock.calls[0][1].body!).messages[0]
        .content,
    ).not.toContain('"kind":"edit"');
  });

  it("conversation previews an edit, records it without saving and survives a missing file", async () => {
    const file: ChatAttachment = {
      id: "11111111-1111-4111-8111-111111111111",
      name: "a.csv",
      kind: "table",
      text: "Код\nb-1",
      rows: 1,
      truncated: false,
    };
    const change: FileEdit = edit({
      file: "a.csv",
      ops: [{ op: "case", columns: ["Код"], mode: "upper" }],
    });
    const preview: EditPreview = {
      kind: "table",
      headers: ["Код"],
      rows: [["B-1"]],
      before: 1,
      after: 1,
      steps: [{ label: "Регистр", changed: 1, removed: 0, added: 0 }],
    };
    const deps = (): ConversationDeps => ({
      load: vi.fn(async () => ({ messages: [], language: "ru" })),
      save: vi.fn(async () => undefined),
      ask: vi.fn(async () => ({
        ok: true as const,
        answer: { kind: "edit" as const, reply: "Переведу коды", edit: change },
      })),
      plan: vi.fn(),
      editPreview: vi.fn(async () => preview),
      check: vi.fn(),
    });
    const d = deps();
    const result = await new Conversation().send("Коды заглавными", "chat", d, [
      file,
    ]);
    expect(d.editPreview).toHaveBeenCalledWith(file.id, change);
    expect(d.plan).not.toHaveBeenCalled();
    expect(result.edit).toEqual({
      id: file.id,
      name: "a.csv",
      edit: change,
      preview,
    });
    expect(result.messages.at(-1)?.content).toContain("Файл не сохранён.");
    expect(result.messages.at(-1)?.content).toContain("Строк: 1 → 1");

    const lost = deps();
    lost.editPreview = vi.fn(async () => {
      throw new Error(
        "Файл изменился или удалён после прикрепления: прикрепите его снова",
      );
    });
    const failed = await new Conversation().send(
      "Коды заглавными",
      "auto",
      lost,
      [file],
    );
    expect(failed.edit?.preview).toBeNull();
    expect(failed.edit?.error).toContain("изменился");
    expect(failed.messages.at(-1)?.content).toContain("Изменение не применено");
  });
});
