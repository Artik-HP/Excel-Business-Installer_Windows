import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Service } from "../src/core/service";
import { attachFiles } from "../src/core/assistant/attachments";
import {
  clearFileEdits,
  continueEdit,
  previewEdit,
  saveEdit,
} from "../src/core/assistant/file-edit";
import { readTableFile } from "../src/core/table/formats";
import {
  chatAttachmentSchema,
  fileEditSchema,
} from "../src/shared/assistant-chat";
import { actions, type Action } from "../src/shared/contracts";
import { capabilityOf, internalActions } from "../src/shared/permissions";

const dirs: string[] = [];
const services: Service[] = [];

afterEach(() => {
  for (const svc of services.splice(0)) {
    svc.workflow.dispose();
    svc.db.close();
  }
  for (const dir of dirs.splice(0))
    fs.rmSync(dir, { recursive: true, force: true });
});

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-revision-"));
  dirs.push(dir);
  const svc = new Service(path.join(dir, "data"));
  services.push(svc);
  const put = (name: string, contents: string) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, contents);
    return file;
  };
  const attach = async (file: string, principal?: string) =>
    (await attachFiles(svc, [file], principal))[0];
  const call = (
    action: Action,
    input: unknown,
    principal?: string,
    file?: string,
  ) =>
    svc.execute(
      action,
      input,
      file,
      undefined,
      undefined,
      undefined,
      principal,
    );
  return { dir, svc, put, attach, call };
}

const edit = (value: unknown) => fileEditSchema.parse(value);
const replacement = (find: string, replace: string) =>
  edit({
    file: "note.md",
    replacements: [
      { find: `${find}\n`, replace: `${replace}\n`, expectedMatches: 1 },
    ],
  });
const snapshot = <T>(value: T): T => JSON.parse(JSON.stringify(value));

describe("Assistant edits continued from in-memory revisions", () => {
  it("composes text replacements, keeps the name and returns distinct numbered attachments without changing the original", async () => {
    const { dir, svc, put, attach } = setup();
    const contents = "a\noriginalotherword\n";
    const source = put("note.md", contents);
    const original = await attach(source);
    const originalSnapshot = snapshot(original);
    const filesBefore = fs.readdirSync(dir).sort();
    const first = replacement("a", "b");
    expect(await previewEdit(svc, original.id!, first)).toMatchObject({
      kind: "text",
      text: "b\noriginalotherword\n",
      replaced: 1,
      revision: 0,
    });
    const revision1 = await continueEdit(svc, original.id!, first);
    expect(revision1).toMatchObject({
      name: "note.md",
      kind: "text",
      text: "b\noriginalotherword",
      revision: 1,
      truncated: false,
    });
    expect(chatAttachmentSchema.safeParse(revision1).success).toBe(true);

    const second = replacement("b", "c");
    expect(await previewEdit(svc, revision1.id!, second)).toMatchObject({
      text: "c\noriginalotherword\n",
      replaced: 1,
      revision: 1,
    });
    const revision2 = await continueEdit(svc, revision1.id!, second);
    expect(revision2).toMatchObject({
      name: original.name,
      text: "c\noriginalotherword",
      revision: 2,
    });
    expect(chatAttachmentSchema.safeParse(revision2).success).toBe(true);
    expect(new Set([original.id, revision1.id, revision2.id]).size).toBe(3);
    expect(fs.readdirSync(dir).sort()).toEqual(filesBefore);

    const target = path.join(dir, "composed.md");
    expect(
      await saveEdit(svc, revision1.id!, second, undefined, target, svc.excel),
    ).toEqual({ file: "composed.md" });
    expect(fs.readFileSync(target, "utf8")).toBe("c\noriginalotherword\n");
    expect(fs.readFileSync(source, "utf8")).toBe(contents);
    expect(original).toEqual(originalSnapshot);
    expect(revision1.text).toBe("b\noriginalotherword");
  });

  it("updates and filters by a column computed in the previous CSV revision and saves both edits", async () => {
    const { dir, svc, put, attach } = setup();
    const contents = "SKU;Price;Status\nA;10;old\nB;20;old\nC;30;old";
    const source = put("items.csv", contents);
    const original = await attach(source);
    const first = edit({
      file: "items.csv",
      ops: [{ op: "compute", name: "Double", expression: "[Price] * 2" }],
    });
    // A direct continuation must also prepare the first result itself.
    const revision1 = await continueEdit(svc, original.id!, first);
    expect(revision1).toMatchObject({
      name: "items.csv",
      kind: "table",
      rows: 3,
      revision: 1,
      preservation: "values",
    });
    const second = edit({
      file: "items.csv",
      ops: [
        {
          op: "updateRows",
          rule: { type: "cond", field: "Double", op: "gte", value: "40" },
          values: { Status: "selected" },
        },
        {
          op: "filter",
          mode: "keep",
          rule: { type: "cond", field: "Double", op: "gte", value: "40" },
        },
      ],
    });
    const rows = [
      ["B", "20", "selected", "40"],
      ["C", "30", "selected", "60"],
    ];
    expect(await previewEdit(svc, revision1.id!, second)).toMatchObject({
      headers: ["SKU", "Price", "Status", "Double"],
      rows,
      before: 3,
      after: 2,
      revision: 1,
    });
    const target = path.join(dir, "composed.csv");
    await saveEdit(svc, revision1.id!, second, undefined, target, svc.excel);
    expect((await readTableFile(target)).sheets[0]).toMatchObject({
      headers: ["SKU", "Price", "Status", "Double"],
      rows,
    });
    const revision2 = await continueEdit(svc, revision1.id!, second);
    expect(revision2).toMatchObject({
      name: "items.csv",
      rows: 2,
      revision: 2,
    });
    expect(new Set([original.id, revision1.id, revision2.id]).size).toBe(3);
    expect(fs.readFileSync(source, "utf8")).toBe(contents);
  });

  it("joins a prepared table with a readonly source revision containing a newly computed column", async () => {
    const { dir, svc, put, attach } = setup();
    const inputPath = put("items.csv", "SKU;Price\n007;1\n7;2");
    const prices = "Code;Price\n007;10\n7;20";
    const pricePath = put("prices.csv", prices);
    const original = await attach(inputPath, "owner");
    const source = await attach(pricePath, "owner");
    const preparedInput = await continueEdit(
      svc,
      original.id!,
      edit({
        file: "items.csv",
        ops: [{ op: "compute", name: "Previous", expression: "[Price] + 1" }],
      }),
      "owner",
    );
    const preparedSource = await continueEdit(
      svc,
      source.id!,
      edit({
        file: "prices.csv",
        ops: [{ op: "compute", name: "NewPrice", expression: "[Price] * 2" }],
      }),
      "owner",
    );
    const sourceSnapshot = snapshot(preparedSource);
    const join = edit({
      file: "items.csv",
      sources: [{ file: "prices.csv", alias: "Prices" }],
      ops: [
        {
          op: "lookup",
          sourceSheet: "Prices",
          key: "SKU",
          sourceKey: "Code",
          columns: [{ from: "NewPrice", to: "Imported" }],
          unmatched: "fail",
        },
      ],
    });
    const rows = [
      ["007", "1", "2", "20"],
      ["7", "2", "3", "40"],
    ];
    expect(
      await previewEdit(svc, preparedInput.id!, join, "owner"),
    ).toMatchObject({
      headers: ["SKU", "Price", "Previous", "Imported"],
      rows,
    });
    const target = path.join(dir, "joined.xlsx");
    await saveEdit(svc, preparedInput.id!, join, "owner", target, svc.excel);
    const saved = await readTableFile(target);
    expect(saved.sheets).toHaveLength(1);
    expect(saved.sheets[0].rows).toEqual(rows);
    expect(preparedSource).toEqual(sourceSnapshot);
    expect(fs.readFileSync(pricePath, "utf8")).toBe(prices);
    expect(fs.readFileSync(inputPath, "utf8")).toBe("SKU;Price\n007;1\n7;2");
  });

  it("keeps the original attachment, earlier preview and revision immutable across later previews and branches", async () => {
    const { dir, svc, put, attach } = setup();
    const source = put("items.csv", "SKU;Price\nA;10\nB;20");
    const original = await attach(source);
    const originalSnapshot = snapshot(original);
    const first = edit({
      file: "items.csv",
      ops: [{ op: "compute", name: "Double", expression: "[Price] * 2" }],
    });
    const preview = await previewEdit(svc, original.id!, first);
    const previewSnapshot = snapshot(preview);
    const revision1 = await continueEdit(svc, original.id!, first);
    const revisionSnapshot = snapshot(revision1);
    const second = edit({
      file: "items.csv",
      ops: [
        {
          op: "updateRows",
          rule: { type: "cond", field: "SKU", op: "eq", value: "A" },
          values: { Double: "999" },
        },
        { op: "compute", name: "Branch", expression: "[Double] + 1" },
      ],
    });
    await previewEdit(svc, revision1.id!, second);
    const revision2 = await continueEdit(svc, revision1.id!, second);
    const noChange = edit({ file: "items.csv", ops: [{ op: "trim" }] });
    expect(await previewEdit(svc, revision1.id!, noChange)).toMatchObject({
      headers: ["SKU", "Price", "Double"],
      rows: [
        ["A", "10", "20"],
        ["B", "20", "40"],
      ],
    });
    const older = path.join(dir, "older.csv");
    await saveEdit(svc, revision1.id!, noChange, undefined, older, svc.excel);
    const newer = path.join(dir, "newer.csv");
    // The older preview has replaced the cache: saving revision 2 must use its own state.
    await saveEdit(svc, revision2.id!, noChange, undefined, newer, svc.excel);
    expect((await readTableFile(older)).sheets[0].rows).toEqual([
      ["A", "10", "20"],
      ["B", "20", "40"],
    ]);
    expect((await readTableFile(newer)).sheets[0]).toMatchObject({
      headers: ["SKU", "Price", "Double", "Branch"],
      rows: [
        ["A", "10", "999", "1000"],
        ["B", "20", "40", "41"],
      ],
    });
    expect(original).toEqual(originalSnapshot);
    expect(preview).toEqual(previewSnapshot);
    expect(revision1).toEqual(revisionSnapshot);
    expect(fs.readFileSync(source, "utf8")).toBe("SKU;Price\nA;10\nB;20");
  });

  it.each(["other", undefined])(
    "denies preview, continuation and save of another principal's revision to %s",
    async (principal) => {
      const { dir, svc, put, attach } = setup();
      const original = await attach(
        put("note.md", "a\noriginalotherword"),
        "owner",
      );
      const revision1 = await continueEdit(
        svc,
        original.id!,
        replacement("a", "b"),
        "owner",
      );
      const revision2 = await continueEdit(
        svc,
        revision1.id!,
        replacement("b", "c"),
        "owner",
      );
      const change = edit({ file: "note.md", append: "\nnext" });
      for (const revision of [revision1, revision2]) {
        const target = path.join(dir, `denied-${revision.revision}.md`);
        await expect(
          previewEdit(svc, revision.id!, change, principal),
        ).rejects.toThrow("не доступен");
        await expect(
          continueEdit(svc, revision.id!, change, principal),
        ).rejects.toThrow("не доступен");
        await expect(
          saveEdit(svc, revision.id!, change, principal, target, svc.excel),
        ).rejects.toThrow("не доступен");
        expect(fs.existsSync(target)).toBe(false);
      }
      expect(
        (await previewEdit(svc, revision2.id!, change, "owner")).text,
      ).toBe("c\noriginalotherword\nnext");
    },
  );

  it("clears only the selected principal's revisions and rejects old IDs instead of falling back to the original", async () => {
    const { dir, svc, put, attach } = setup();
    const original = await attach(
      put("note.md", "a\noriginalotherword"),
      "owner",
    );
    const first = await continueEdit(
      svc,
      original.id!,
      replacement("a", "b"),
      "owner",
    );
    const second = await continueEdit(
      svc,
      first.id!,
      replacement("b", "c"),
      "owner",
    );
    const other = await attach(put("other.md", "other"), "other");
    const otherRevision = await continueEdit(
      svc,
      other.id!,
      edit({ file: "other.md", append: " prepared" }),
      "other",
    );
    // This edit also succeeds on the original, so an unintended fallback would be observable.
    const change = edit({ file: "note.md", append: "\nnext" });
    await previewEdit(svc, second.id!, change, "owner");
    clearFileEdits(svc, "owner");
    for (const revision of [first, second]) {
      const target = path.join(dir, `cleared-${revision.revision}.md`);
      await expect(
        previewEdit(svc, revision.id!, change, "owner"),
      ).rejects.toThrow(/версия недоступна/);
      await expect(
        continueEdit(svc, revision.id!, change, "owner"),
      ).rejects.toThrow(/версия недоступна/);
      await expect(
        saveEdit(svc, revision.id!, change, "owner", target, svc.excel),
      ).rejects.toThrow(/версия недоступна/);
      expect(fs.existsSync(target)).toBe(false);
    }
    expect((await previewEdit(svc, original.id!, change, "owner")).text).toBe(
      "a\noriginalotherword\nnext",
    );
    expect(
      (
        await previewEdit(
          svc,
          otherRevision.id!,
          edit({ file: "other.md", append: "!" }),
          "other",
        )
      ).text,
    ).toBe("other prepared!");
  });

  it("does not fall back to an original readonly source after its revision has been cleared", async () => {
    const { dir, svc, put, attach } = setup();
    const source = await attach(put("prices.csv", "SKU;Price\nA;10"));
    await continueEdit(
      svc,
      source.id!,
      edit({
        file: "prices.csv",
        ops: [
          {
            op: "updateRows",
            rule: { type: "cond", field: "SKU", op: "eq", value: "A" },
            values: { Price: "20" },
          },
        ],
      }),
    );
    const target = await attach(put("items.csv", "SKU;Price\nA;0"));
    const join = edit({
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
    expect((await previewEdit(svc, target.id!, join)).rows).toEqual([
      ["A", "20"],
    ]);
    clearFileEdits(svc);
    await expect(previewEdit(svc, target.id!, join)).rejects.toThrow(
      /версия недоступна/,
    );
    await expect(continueEdit(svc, target.id!, join)).rejects.toThrow(
      /версия недоступна/,
    );
    const output = path.join(dir, "cleared-source.csv");
    await expect(
      saveEdit(svc, target.id!, join, undefined, output, svc.excel),
    ).rejects.toThrow(/версия недоступна/);
    expect(fs.existsSync(output)).toBe(false);
  });
});

describe.each(["prepared preview", "continued revision"] as const)(
  "Pinned dependencies of a %s",
  (stage) => {
    it.each(["input", "readonly source"] as const)(
      "blocks continuation and save after the pinned %s changes, even if reattached",
      async (changed) => {
        const { dir, svc, put, attach } = setup();
        const inputPath = put("items.csv", "SKU;Price\nA;0");
        const sourcePath = put("prices.csv", "SKU;Price\nA;10");
        const original = await attach(inputPath, "owner");
        await attach(sourcePath, "owner");
        const join = edit({
          file: "items.csv",
          sources: [{ file: "prices.csv", alias: "Prices" }],
          ops: [
            {
              op: "lookup",
              sourceSheet: "Prices",
              key: "SKU",
              sourceKey: "SKU",
              columns: [{ from: "Price", to: "Imported" }],
            },
          ],
        });
        expect(
          (await previewEdit(svc, original.id!, join, "owner")).rows,
        ).toEqual([["A", "0", "10"]]);
        const input =
          stage === "continued revision"
            ? await continueEdit(svc, original.id!, join, "owner")
            : original;
        const change =
          stage === "continued revision"
            ? edit({ file: "items.csv", ops: [{ op: "trim" }] })
            : join;
        if (stage === "continued revision")
          await previewEdit(svc, input.id!, change, "owner");
        const changedPath = changed === "input" ? inputPath : sourcePath;
        fs.writeFileSync(changedPath, "SKU;Price\nA;999");
        await attach(changedPath, "owner");
        const target = path.join(dir, "blocked.csv");
        // Check the cached result first: newer attachments must not replace its guards.
        await expect(
          continueEdit(svc, input.id!, change, "owner"),
        ).rejects.toThrow("изменился");
        await expect(
          saveEdit(svc, input.id!, change, "owner", target, svc.excel),
        ).rejects.toThrow("изменился");
        if (stage === "continued revision")
          await expect(
            previewEdit(svc, input.id!, change, "owner"),
          ).rejects.toThrow("изменился");
        expect(fs.existsSync(target)).toBe(false);
        expect(fs.readFileSync(changedPath, "utf8")).toBe("SKU;Price\nA;999");
      },
    );
  },
);

describe("Revision actions at the public service boundary", () => {
  it.each(["assistantEditReview", "assistantEditContinue"] as const)(
    "validates %s strictly and requires the assistant capability",
    (action) => {
      const payload = {
        id: "11111111-1111-4111-8111-111111111111",
        edit: replacement("a", "b"),
      };
      expect(actions[action].safeParse(payload).success).toBe(true);
      for (const invalid of [
        { ...payload, id: "not-a-uuid" },
        { id: payload.id },
        { ...payload, edit: { file: "note.md" } },
        { ...payload, path: "arbitrary.md" },
        { ...payload, principal: "owner" },
        { ...payload, edit: { ...payload.edit, path: "arbitrary.md" } },
      ])
        expect(actions[action].safeParse(invalid).success).toBe(false);
      expect(capabilityOf(action)).toBe("assistant");
      expect(internalActions).not.toContain(action);
    },
  );

  it("reviews, continues and saves through Service handlers, then invalidates revisions on history clear", async () => {
    const { dir, put, attach, call } = setup();
    const original = await attach(
      put("note.md", "a\noriginalotherword"),
      "owner",
    );
    const first = { id: original.id!, edit: replacement("a", "b") };
    expect(await call("assistantEditReview", first, "owner")).toMatchObject({
      text: "b\noriginalotherword",
    });
    const revision = chatAttachmentSchema.parse(
      await call("assistantEditContinue", first, "owner"),
    );
    expect(revision).toMatchObject({ name: "note.md", revision: 1 });
    const second = { id: revision.id!, edit: replacement("b", "c") };
    await expect(call("assistantEditReview", second, "other")).rejects.toThrow(
      "не доступен",
    );
    await expect(
      call("assistantEditContinue", second, "other"),
    ).rejects.toThrow("не доступен");
    expect(await call("assistantEditReview", second, "owner")).toMatchObject({
      text: "c\noriginalotherword",
      revision: 1,
    });
    const target = path.join(dir, "service.md");
    expect(
      await call(
        "assistantEditSave",
        { ...second, name: revision.name },
        "owner",
        target,
      ),
    ).toEqual({ file: "service.md" });
    expect(fs.readFileSync(target, "utf8")).toBe("c\noriginalotherword");
    await call("assistantHistoryClear", {}, "owner");
    const afterClear = {
      id: revision.id!,
      edit: edit({ file: "note.md", append: "!" }),
    };
    await expect(
      call("assistantEditReview", afterClear, "owner"),
    ).rejects.toThrow(/версия недоступна/);
    await expect(
      call("assistantEditContinue", afterClear, "owner"),
    ).rejects.toThrow(/версия недоступна/);
    const blocked = path.join(dir, "after-clear.md");
    await expect(
      call(
        "assistantEditSave",
        { ...afterClear, name: revision.name },
        "owner",
        blocked,
      ),
    ).rejects.toThrow(/версия недоступна/);
    expect(fs.existsSync(blocked)).toBe(false);
  });
});
