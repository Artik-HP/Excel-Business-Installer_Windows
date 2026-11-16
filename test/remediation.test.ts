import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { readXmlMatrix } from "../src/core/table/xml";
import { runTransfer } from "../src/core/table/transfer";
import { transferDefSchema } from "../src/shared/transfer";
import { Service } from "../src/core/service";
import {
  compileSafeRegex,
  safeTest,
  safeExec,
  safeReplace,
} from "../src/core/table/safe-regex";
import {
  writeTableFile,
  readTableFile,
  createTableWriter,
} from "../src/core/table/formats";
import * as XLSX from "xlsx";

const roots: string[] = [];
const services: Service[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const svc of services.splice(0)) {
    svc.workflow.dispose();
    svc.db.close();
  }
  for (const root of roots.splice(0))
    fs.rmSync(root, { recursive: true, force: true });
});
const temp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-remediation-"));
  roots.push(dir);
  return dir;
};
const def = transferDefSchema.parse({
  mode: "copy",
  splitBy: "Group",
  columns: [
    { source: "SKU", target: "SKU" },
    { source: "Group", target: "Group" },
  ],
});
const hooks = { cancelled: () => false, progress: () => {} };

describe("AUD-02 XML parent fields", () => {
  it("preserves the single parent's key and repeated children", () => {
    expect(
      readXmlMatrix(
        "<root><item><id>001</id><part><n>10</n></part><part><n>20</n></part></item></root>",
      ),
    ).toEqual([
      ["id", "part[1].n", "part[2].n"],
      ["001", "10", "20"],
    ]);
  });
  it("keeps multiple records and unequal child arrays", () => {
    expect(
      readXmlMatrix(
        "<root><item><id>001</id><part><n>10</n></part><part><n>20</n></part></item><item><id>002</id><part><n>30</n></part></item></root>",
      )[1][0],
    ).toBe("001");
    expect(
      readXmlMatrix(
        '<root><item id="007"><part><n>10</n></part><part><n>20</n></part></item></root>',
      )[0],
    ).toContain("id");
  });
});

describe("AUD-01 transactional file publication", () => {
  it.each(["original", "replacement"])(
    "keeps original rollback authority after a failed restore at %s rename",
    async (failure) => {
      const dir = temp(),
        source = path.join(dir, "source.csv"),
        first = path.join(dir, "out - A.csv");
      fs.writeFileSync(source, "SKU;Group\n001;A\n");
      fs.writeFileSync(first, "ORIGINAL");
      const svc = new Service(path.join(dir, "data"));
      services.push(svc);
      const opened = (await svc.execute(
        "transferOpen",
        { role: "source" },
        undefined,
        undefined,
        [source],
      )) as { session: string; files: { id: string }[] };
      const result = (await svc.execute(
        "transferRun",
        { session: opened.session, sources: [{ id: opened.files[0].id }], def },
        path.join(dir, "out.csv"),
      )) as { runId: string };
      const incoming = new Service(path.join(dir, "incoming"));
      services.push(incoming);
      const backup = path.join(dir, "incoming.sqlite");
      await incoming.db.backupTo(backup);
      const target = svc.db.file,
        rename = fs.renameSync;
      const spy = vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
        if (
          (failure === "original" &&
            String(from) === target &&
            String(to).includes(".previous-")) ||
          (failure === "replacement" &&
            String(from).includes(".restore-") &&
            String(to) === target)
        )
          throw new Error("INJECTED_RESTORE_RENAME");
        return rename(from, to);
      });
      await expect(svc.restore(backup)).rejects.toThrow(
        "INJECTED_RESTORE_RENAME",
      );
      spy.mockRestore();
      expect(svc.localTransfers.has(result.runId)).toBe(true);
      await svc.execute("transferRollback", { id: result.runId });
      expect(fs.readFileSync(first, "utf8")).toBe("ORIGINAL");
    },
  );
  it("can retry rollback after one original was already restored", async () => {
    const dir = temp(),
      source = path.join(dir, "source.csv"),
      first = path.join(dir, "out - A.csv"),
      second = path.join(dir, "out - B.csv");
    fs.writeFileSync(source, "SKU;Group\n001;A\n002;B\n");
    fs.writeFileSync(first, "ORIGINAL A");
    fs.writeFileSync(second, "ORIGINAL B");
    const svc = new Service(path.join(dir, "data"));
    services.push(svc);
    const opened = (await svc.execute(
      "transferOpen",
      { role: "source" },
      undefined,
      undefined,
      [source],
    )) as { session: string; files: { id: string }[] };
    const result = (await svc.execute(
      "transferRun",
      { session: opened.session, sources: [{ id: opened.files[0].id }], def },
      path.join(dir, "out.csv"),
    )) as { runId: string };
    const rename = fsp.rename;
    const spy = vi.spyOn(fsp, "rename").mockImplementation(async (from, to) => {
      if (String(to) === first) throw new Error("INJECTED_ROLLBACK");
      return rename(from, to);
    });
    await expect(
      svc.execute("transferRollback", { id: result.runId }),
    ).rejects.toThrow("INJECTED");
    expect(fs.readFileSync(second, "utf8")).toBe("ORIGINAL B");
    spy.mockRestore();
    await svc.execute("transferRollback", { id: result.runId });
    expect(fs.readFileSync(first, "utf8")).toBe("ORIGINAL A");
    expect(fs.readFileSync(second, "utf8")).toBe("ORIGINAL B");
  });
  it.each(["sql", "html"])(
    "keeps the final semantic filename in %s output",
    async (extension) => {
      const dir = temp(),
        source = path.join(dir, "in.csv"),
        file = path.join(dir, `Human Export.${extension}`);
      fs.writeFileSync(source, "SKU;Group\n001;A\n");
      await runTransfer({
        def: { ...def, splitBy: undefined },
        sources: [{ id: "s", name: "in.csv", path: source }],
        dryRun: false,
        hooks,
        output: { file, backupDir: path.join(dir, "backup") },
      });
      expect(fs.readFileSync(file, "utf8")).toContain("Human Export");
      expect(fs.readFileSync(file, "utf8")).not.toContain(".staged");
    },
  );
  it.each([false, true])(
    "compensates a second rename failure, existing originals=%s",
    async (existing) => {
      const dir = temp(),
        source = path.join(dir, "source.csv"),
        first = path.join(dir, "out - A.csv"),
        second = path.join(dir, "out - B.csv");
      fs.writeFileSync(source, "SKU;Group\n001;A\n002;B\n");
      if (existing) {
        fs.writeFileSync(first, "ORIGINAL A");
        fs.writeFileSync(second, "ORIGINAL B");
      }
      const rename = fsp.rename;
      vi.spyOn(fsp, "rename").mockImplementation(async (from, to) => {
        if (String(to) === second) throw new Error("INJECTED_SECOND_RENAME");
        return rename(from, to);
      });
      await expect(
        runTransfer({
          def,
          sources: [{ id: "s", name: "source.csv", path: source }],
          dryRun: false,
          hooks,
          output: {
            file: path.join(dir, "out.csv"),
            backupDir: path.join(dir, "backups"),
          },
        }),
      ).rejects.toThrow("INJECTED");
      expect(fs.readFileSync(source, "utf8")).toBe("SKU;Group\n001;A\n002;B\n");
      expect(
        existing ? fs.readFileSync(first, "utf8") : fs.existsSync(first),
      ).toBe(existing ? "ORIGINAL A" : false);
      expect(
        existing ? fs.readFileSync(second, "utf8") : fs.existsSync(second),
      ).toBe(existing ? "ORIGINAL B" : false);
      expect(fs.readdirSync(dir).filter((f) => f.includes("staged"))).toEqual(
        [],
      );
    },
  );
  it.each([false, true])(
    "recovers a real terminated process; rejects post-crash edits=%s",
    async (modified) => {
      const dir = temp(),
        first = path.join(dir, "out - A.csv"),
        second = path.join(dir, "out - B.csv");
      fs.writeFileSync(
        path.join(dir, "source.csv"),
        "SKU;Group\n001;A\n002;B\n",
      );
      fs.writeFileSync(first, "ORIGINAL A");
      fs.writeFileSync(second, "ORIGINAL B");
      const code = `import fsp from 'node:fs/promises'; import path from 'node:path';
      import { Service } from ${JSON.stringify(pathToFileURL(path.resolve("src/core/service.ts")).href)};
      const dir=process.argv[1],s=new Service(path.join(dir,'data'));
      const opened=await s.execute('transferOpen',{role:'source'},undefined,undefined,[path.join(dir,'source.csv')]);
      const rename=fsp.rename; fsp.rename=async(from,to)=>{await rename(from,to);if(String(to)===path.join(dir,'out - A.csv'))process.exit(17);};
      await s.execute('transferRun',{session:opened.session,sources:[{id:opened.files[0].id}],def:${JSON.stringify(def)}},path.join(dir,'out.csv'));`;
      const child = spawnSync(
        process.execPath,
        ["--import=tsx", "--input-type=module", "-e", code, dir],
        { encoding: "utf8", windowsHide: true, timeout: 15000 },
      );
      expect(child.status, child.stderr).toBe(17);
      const svc = new Service(path.join(dir, "data"));
      services.push(svc);
      const runs = (await svc.execute("transferRuns", {})) as {
        id: string;
        recoveryPending: boolean;
      }[];
      expect(runs[0].recoveryPending).toBe(true);
      if (modified) {
        fs.writeFileSync(first, "USER EDIT");
        await expect(
          svc.execute("transferRollback", { id: runs[0].id }),
        ).rejects.toThrow("изменён");
        expect(fs.readFileSync(first, "utf8")).toBe("USER EDIT");
      } else {
        await svc.execute("transferRollback", { id: runs[0].id });
        expect(fs.readFileSync(first, "utf8")).toBe("ORIGINAL A");
        expect(
          (
            (await svc.execute("transferRuns", {})) as {
              recoveryPending: boolean;
            }[]
          )[0].recoveryPending,
        ).toBe(false);
      }
      expect(fs.readFileSync(second, "utf8")).toBe("ORIGINAL B");
    },
  );
});

it("a real exit during database replacement cannot retain transfer authority or imported queued jobs", async () => {
  const dir = temp(),
    id = randomUUID(),
    victim = path.join(dir, "victim.txt");
  fs.writeFileSync(victim, "KEEP");
  const code = `import fs from 'node:fs';import path from 'node:path';import {createHash,randomUUID} from 'node:crypto';
    import {Service} from ${JSON.stringify(pathToFileURL(path.resolve("src/core/service.ts")).href)};
    const root=process.argv[1],id=process.argv[2],target=new Service(path.join(root,'target')),incoming=new Service(path.join(root,'incoming'));
    target.localTransfers.add(id);const out=path.join(root,'out');fs.mkdirSync(out);target.workflow.registerFolder(out);
    const folder=incoming.workflow.registerFolder(out);
    const job=incoming.workflow.save(undefined,{name:'Imported',enabled:true,trigger:{kind:'interval',minutes:5},steps:[{id:randomUUID(),kind:'backup',folder:folder.id,retries:0,retryDelaySec:60}]});
    incoming.db.run("INSERT INTO workflow_runs(id,workflow,name,trigger_kind,created,status,def) VALUES(?,?,?,'manual',?,'queued',?)",randomUUID(),job.id,'Imported',new Date().toISOString(),JSON.stringify(job.def));
    incoming.db.run("INSERT INTO transfer_runs(id,created,finished,mode,template,status,summary,sources,outputs,backup,log,error) VALUES(?,?,?,'copy',NULL,'done','{}','[]',?,NULL,'{}',NULL)",id,new Date().toISOString(),new Date().toISOString(),JSON.stringify([{role:'output',file:path.join(root,'victim.txt'),rows:1,bytes:4,hash:createHash('sha256').update('KEEP').digest('hex')}]));
    const copy=path.join(root,'copy.sqlite');await incoming.db.backupTo(copy);
    const rename=fs.renameSync;fs.renameSync=(from,to)=>{rename(from,to);if(String(from).includes('.restore-')&&String(to).endsWith('storeflow.sqlite'))process.exit(17);};
    await target.restore(copy);`;
  const child = spawnSync(
    process.execPath,
    ["--import=tsx", "--input-type=module", "-e", code, dir, id],
    { encoding: "utf8", windowsHide: true, timeout: 15000 },
  );
  expect(child.status, child.stderr).toBe(17);
  const svc = new Service(path.join(dir, "target"));
  services.push(svc);
  expect(svc.localTransfers.has(id)).toBe(false);
  await expect(svc.execute("transferRollback", { id })).rejects.toThrow(
    "не на этом компьютере",
  );
  expect(svc.workflow.list()[0].enabled).toBe(false);
  expect(svc.workflow.status().pending).toBe(0);
  svc.workflow.tick();
  await svc.workflow.settle();
  expect(fs.readdirSync(path.join(dir, "out"))).toEqual([]);
  expect(fs.readFileSync(victim, "utf8")).toBe("KEEP");
});

describe("Planned spreadsheet capabilities", () => {
  async function openedBook() {
    const dir = temp(),
      source = path.join(dir, "source.xlsx");
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      book,
      XLSX.utils.aoa_to_sheet([
        ["SKU", "Price", "Active"],
        ["007", 12.5, true],
        ["008", 15, false],
      ]),
      "Data",
    );
    fs.writeFileSync(
      source,
      XLSX.write(book, { type: "buffer", bookType: "xlsx" }),
    );
    const svc = new Service(path.join(dir, "data"));
    services.push(svc);
    const preview = await svc.excel.open(source);
    return { svc, source, dir, token: preview.token, sheet: "Data" };
  }
  it("writes real ODS with text identifiers, XML characters, numeric and boolean cells", async () => {
    const file = path.join(temp(), "export.ods");
    await writeTableFile(
      file,
      ["SKU", "Name", "Price", "On"],
      [["007", "A<&>", 12.5, true]],
    );
    const book = XLSX.read(fs.readFileSync(file), { type: "buffer" });
    const sheet = book.Sheets[book.SheetNames[0]];
    expect(sheet.A2.v).toBe("007");
    expect(sheet.C2.v).toBe(12.5);
    expect(sheet.D2.v).toBe(true);
    expect((await readTableFile(file)).sheets[0].rows[0].slice(0, 3)).toEqual([
      "007",
      "A<&>",
      "12.5",
    ]);
  });
  it("refuses ODS overflow before touching an existing destination", async () => {
    const file = path.join(temp(), "export.ods");
    fs.writeFileSync(file, "KEEP");
    const writer = await createTableWriter(file, ["n"]);
    for (let i = 0; i < 50000; i++) await writer.write([i]);
    await expect(writer.write([50000])).rejects.toThrow("лимит");
    await writer.abort();
    expect(fs.readFileSync(file, "utf8")).toBe("KEEP");
  });
  it("edits a rectangle atomically and restores native types through undo/redo", async () => {
    const { svc, token, sheet } = await openedBook();
    await svc.execute("excelEditRange", {
      token,
      sheet,
      row: 0,
      column: 0,
      values: [
        ["009", "18.5"],
        ["010", "20"],
      ],
    });
    expect(svc.excel.files.get(token)!.sheets[0].rows[0]).toEqual([
      "009",
      "18.5",
      "true",
    ]);
    await expect(
      svc.execute("excelEditRange", {
        token,
        sheet,
        row: 1,
        column: 1,
        values: [
          ["x", "y"],
          ["a", "b"],
        ],
      }),
    ).rejects.toThrow("вне");
    await svc.execute("excelUndo", { token, sheet });
    expect(
      svc.excel.transform({
        token,
        sheet,
        filter: "",
        deduplicate: false,
        priceColumn: "",
        pricePercent: 0,
      }).rows[0],
    ).toEqual(["007", 12.5, true]);
    await svc.execute("excelRedo", { token, sheet });
    expect(svc.excel.files.get(token)!.sheets[0].rows[0][0]).toBe("009");
  });
  it.each(["xlsx", "ods"])(
    "renames, duplicates, reorders and exports all sheets to %s",
    async (extension) => {
      const { svc, token, sheet, dir, source } = await openedBook();
      await svc.execute("excelSheet", {
        token,
        sheet,
        operation: "rename",
        name: "Renamed",
      });
      await svc.execute("excelSheet", {
        token,
        sheet: "Renamed",
        operation: "duplicate",
        name: "Copy",
      });
      await svc.execute("excelSheet", {
        token,
        sheet: "Copy",
        operation: "move",
        position: 0,
      });
      await expect(
        svc.execute("excelSheet", {
          token,
          sheet: "Copy",
          operation: "rename",
          name: "renamed",
        }),
      ).rejects.toThrow("уникальное");
      await expect(
        svc.execute("excelSheet", {
          token,
          sheet: "Copy",
          operation: "rename",
          name: "bad/name",
        }),
      ).rejects.toThrow("допустимое");
      await expect(
        svc.execute("excelExportBook", { token }, source),
      ).rejects.toThrow("исходную");
      const exported = path.join(dir, `output.${extension}`);
      await svc.execute("excelExportBook", { token }, exported);
      const book = XLSX.read(fs.readFileSync(exported), { type: "buffer" });
      expect(book.SheetNames).toEqual(["Copy", "Renamed"]);
      expect(book.Sheets.Copy.B2.v).toBe(12.5);
      expect(book.Sheets.Copy.C2.v).toBe(true);
      expect(
        XLSX.read(fs.readFileSync(source), { type: "buffer" }).SheetNames,
      ).toEqual(["Data"]);
    },
  );
  it("humanizes synchronous and async database errors at the Service boundary", async () => {
    const svc = new Service(temp());
    services.push(svc);
    await svc.execute("productSave", { sku: "S", name: "First" });
    await expect(
      svc.execute("productSave", { sku: "S", name: "Duplicate" }),
    ).rejects.toThrow("Артикул (SKU) уже существует");
  });
});

describe("AUDIT-REGEX-01 bounded repetition", () => {
  it.each([
    safeTest,
    safeExec,
    (re: RegExp, text: string) => safeReplace(re, text, "x"),
  ])("interrupts a bounded ambiguous pattern for every operation", (op) => {
    const start = Date.now();
    expect(() =>
      op(compileSafeRegex("(a|aa){1000}$"), "a".repeat(1000) + "!"),
    ).toThrow("слишком долго");
    expect(Date.now() - start).toBeLessThan(2000);
  });
  it("preserves ordinary bounded matches and captured replacements", () => {
    expect(safeTest(compileSafeRegex("^AB\\d{2}$"), "AB12")).toBe(true);
    expect(
      safeReplace(compileSafeRegex("(\\d{2})", "gu"), "AB12", "[$1]"),
    ).toBe("AB[12]");
  });
});
