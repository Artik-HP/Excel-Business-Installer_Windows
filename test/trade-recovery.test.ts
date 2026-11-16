import { afterEach, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { TradeRecoveryStore } from "../src/core/trading/recovery";
import {
  openTradeFiles,
  tradeView,
  editColumn,
  undoTrade,
} from "../src/core/trading/workbook";
import {
  writePreparedTradeSession,
  prepareTradeSession,
} from "../src/core/trading/session-file";
import {
  allocationRuleSchema,
  type TradeDraft,
  type TradeView,
  type TradeRecoveryOpened,
} from "../src/shared/trading";
import { Service } from "../src/core/service";
import { capabilityOf } from "../src/shared/permissions";

const dirs: string[] = [],
  services: Service[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const s of services.splice(0)) {
    s.workflow.dispose();
    s.db.close();
  }
  for (const d of dirs.splice(0)) {
    const target = path.resolve(d);
    if (
      path.dirname(target).toLowerCase() !==
        path.resolve(os.tmpdir()).toLowerCase() ||
      !path.basename(target).startsWith("sf-recovery-")
    )
      throw new Error("Unsafe test cleanup");
    await fs.rm(target, { recursive: true, force: true });
  }
});
const draft = (v: TradeView): TradeDraft => ({
  selected: v.tables.map((t) => t.id),
  table: v.tables[0].id,
  mapping: {},
  rules: [allocationRuleSchema.parse({ name: "1" })],
  blankNumbers: "reject",
  scope: "store",
  excelVersion: "2007",
  search: "001",
  onlyPurchase: true,
});
async function fixture() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-recovery-"));
  dirs.push(dir);
  const book = new ExcelJS.Workbook(),
    sheet = book.addWorksheet("Data");
  sheet.addRows([
    ["SKU", "Store", "Stock", "Flag", "Date", "Formula"],
    [
      "001",
      "A",
      8,
      true,
      new Date("2026-10-20T00:00:00Z"),
      { formula: "SUM(C2:C2)", result: 8 },
    ],
  ]);
  sheet.getCell("E2").numFmt = "dd.mm.yyyy";
  const file = path.join(dir, "source.xlsx");
  await book.xlsx.writeFile(file);
  const session = await openTradeFiles([file]),
    state = draft(tradeView(session));
  const profile = path.join(dir, "profile");
  await fs.mkdir(profile);
  return { dir, file, profile, session, state, id: randomUUID() };
}
async function generationFiles(root: string): Promise<string[]> {
  const result: string[] = [];
  for (const e of await fs.readdir(root, { withFileTypes: true })) {
    const p = path.join(root, e.name);
    if (e.isDirectory()) result.push(...(await generationFiles(p)));
    else if (e.name.endsWith(".sftsession")) result.push(p);
  }
  return result.sort();
}

it("restores exact data/settings, five undo and hidden columns without former sources, with no manual destination", async () => {
  const f = await fixture(),
    store = new TradeRecoveryStore(f.profile),
    table = f.session.tables[0].id;
  for (let i = 0; i < 5; i++)
    editColumn(f.session, table, { operation: "add", name: `Added${i}` });
  editColumn(f.session, table, { operation: "hide", column: "Store" });
  const before = JSON.stringify(f.session.tables),
    undo = f.session.undo.length;
  expect(undo).toBe(5);
  await store.checkpoint("alice", false, f.id, f.session, f.state);
  await fs.unlink(f.file);
  const opened = await new TradeRecoveryStore(f.profile).restore(
    "alice",
    false,
    f.id,
  );
  expect(JSON.stringify(opened.session.tables)).toBe(before);
  expect(opened.draft).toEqual(f.state);
  expect(opened.session.id).not.toBe(f.session.id);
  expect(opened.session.document).toBeUndefined();
  expect(opened.session.plan).toBeUndefined();
  expect(opened.session.undo).toHaveLength(undo);
  expect(opened.session.hidden.get(table)?.has("Store")).toBe(true);
  undoTrade(opened.session);
  expect(opened.session.hidden.get(table)?.has("Store") ?? false).toBe(false);
  for (let i = 0; i < 4; i++) undoTrade(opened.session);
  expect(
    opened.session.tables[0].headers.filter((h) => h.startsWith("Added")),
  ).toEqual(["Added0"]);
  expect(opened.session.undo).toHaveLength(0);
});
it("retains two immutable generations, validates fallback and leaves all damaged copies available", async () => {
  const f = await fixture(),
    store = new TradeRecoveryStore(f.profile);
  for (let i = 0; i < 3; i++)
    await store.checkpoint("alice", false, f.id, f.session, {
      ...f.state,
      search: String(i),
    });
  expect((await store.list("alice", false))[0].generations).toBe(2);
  const files = await generationFiles(store.root);
  await fs.writeFile(files.at(-1)!, "damaged");
  const restored = await store.restore("alice", false, f.id);
  expect(restored.fallback).toBe(true);
  expect(restored.draft.search).toBe("1");
  await fs.writeFile(files[0], "damaged too");
  await expect(store.restore("alice", false, f.id)).rejects.toThrow(
    "Пригодная",
  );
  expect(await generationFiles(store.root)).toHaveLength(2);
});
it("treats temps and unknown metadata as non-checkpoints and rebuilds its index by enumeration", async () => {
  const f = await fixture(),
    store = new TradeRecoveryStore(f.profile);
  await store.checkpoint("alice", false, f.id, f.session, f.state);
  const [file] = await generationFiles(store.root);
  await fs.writeFile(path.join(path.dirname(file), "index.json"), "not JSON");
  await fs.writeFile(file + `.${randomUUID()}.tmp`, "partial");
  expect(
    await new TradeRecoveryStore(f.profile).list("alice", false),
  ).toHaveLength(1);
  expect((await store.restore("alice", false, f.id)).fallback).toBe(false);
});
it.each(["ENOSPC", "EACCES", "rename"])(
  "preserves the previous complete generation on %s and never deletes a foreign temp",
  async (kind) => {
    const f = await fixture(),
      store = new TradeRecoveryStore(f.profile);
    await store.checkpoint("alice", false, f.id, f.session, f.state);
    const [old] = await generationFiles(store.root),
      before = await fs.readFile(old),
      foreign = path.join(path.dirname(old), "someone-else.tmp");
    await fs.writeFile(foreign, "foreign");
    const failing = new TradeRecoveryStore(f.profile, {
      write: async () => {
        throw Object.assign(new Error(kind), { code: kind });
      },
    });
    await expect(
      failing.checkpoint("alice", false, f.id, f.session, {
        ...f.state,
        search: "new",
      }),
    ).rejects.toThrow(kind);
    expect(await fs.readFile(old)).toEqual(before);
    expect(await fs.readFile(foreign, "utf8")).toBe("foreign");
    expect((await store.restore("alice", false, f.id)).draft.search).toBe(
      "001",
    );
  },
);
it("survives interruption after durable publication without an index update", async () => {
  const f = await fixture(),
    store = new TradeRecoveryStore(f.profile);
  await store.checkpoint("alice", false, f.id, f.session, f.state);
  const failing = new TradeRecoveryStore(f.profile, {
    write: async (p, out) => {
      await writePreparedTradeSession(p, out);
      throw new Error("process stopped after commit");
    },
  });
  await expect(
    failing.checkpoint("alice", false, f.id, f.session, {
      ...f.state,
      search: "published",
    }),
  ).rejects.toThrow();
  expect(
    (await new TradeRecoveryStore(f.profile).restore("alice", false, f.id))
      .draft.search,
  ).toBe("published");
});
it("does not delete a foreign file when exclusive temporary creation fails", async () => {
  const f = await fixture(),
    output = path.join(f.dir, "manual.sftsession"),
    prepared = prepareTradeSession(f.session, f.state),
    open = fs.open.bind(fs);
  let collision = "";
  vi.spyOn(fs, "open").mockImplementationOnce(async (file, flags, mode) => {
    collision = String(file);
    await fs.writeFile(collision, "foreign collision");
    return open(file, flags, mode);
  });
  await expect(writePreparedTradeSession(prepared, output)).rejects.toThrow();
  expect(await fs.readFile(collision, "utf8")).toBe("foreign collision");
});
it("reserves exact staging bytes across owners before writing and preserves both old generations", async () => {
  const f = await fixture(),
    store = new TradeRecoveryStore(f.profile);
  await store.checkpoint("alice", false, f.id, f.session, f.state);
  await store.checkpoint("alice", false, f.id, f.session, f.state);
  const files = await generationFiles(store.root),
    sizes = await Promise.all(files.map((x) => fs.stat(x))),
    used = sizes.reduce((n, s) => n + s.size, 0),
    next = prepareTradeSession(f.session, f.state).bytes;
  const blocked = new TradeRecoveryStore(f.profile, { quota: used + next - 1 });
  await expect(
    blocked.checkpoint("bob", false, randomUUID(), f.session, f.state),
  ).rejects.toThrow("квоте");
  expect(await generationFiles(store.root)).toEqual(files);
  expect(await blocked.list("bob", false)).toEqual([]);
});
it("does not silently evict the third nonexpired work for a fourth", async () => {
  const f = await fixture(),
    store = new TradeRecoveryStore(f.profile);
  for (let i = 0; i < 3; i++)
    await store.checkpoint("alice", false, randomUUID(), f.session, f.state);
  await expect(
    store.checkpoint("alice", false, randomUUID(), f.session, f.state),
  ).rejects.toThrow("предел");
  expect(await store.list("alice", false)).toHaveLength(3);
});
it("expires only inactive owned generations and preserves unknown files", async () => {
  const f = await fixture();
  let now = Date.now();
  const store = new TradeRecoveryStore(f.profile, { now: () => now });
  await store.checkpoint("alice", false, f.id, f.session, f.state);
  now += 8 * 86400000;
  expect(await store.list("alice", false)).toHaveLength(1);
  store.release("alice", false, f.id);
  const [file] = await generationFiles(store.root),
    unknown = path.join(path.dirname(file), "foreign.tmp");
  await fs.writeFile(unknown, "keep");
  expect(await store.list("alice", false)).toEqual([]);
  expect(await fs.readFile(unknown, "utf8")).toBe("keep");
});
it("separates owners, anonymous and demo; deletion affects only the selected namespace", async () => {
  const f = await fixture(),
    store = new TradeRecoveryStore(f.profile);
  for (const [owner, demo] of [
    ["alice", false],
    ["bob", false],
    ["anonymous", false],
    ["alice", true],
  ] as const)
    await store.checkpoint(owner, demo, f.id, f.session, f.state);
  await store.remove("alice", false, f.id);
  expect(await store.list("alice", false)).toEqual([]);
  for (const [owner, demo] of [
    ["bob", false],
    ["anonymous", false],
    ["alice", true],
  ] as const)
    expect(await store.list(owner, demo)).toHaveLength(1);
});
it.each([
  "../outside",
  "C:\\outside",
  "\\\\host\\share",
  "https://example.test",
  "NUL",
])("rejects untrusted recovery identifiers %s", async (id) => {
  const f = await fixture(),
    store = new TradeRecoveryStore(f.profile);
  await expect(store.restore("alice", false, id)).rejects.toThrow();
  await expect(store.remove("alice", false, id)).rejects.toThrow();
});
it("refuses a junction root and leaves its outside destination untouched", async () => {
  const f = await fixture(),
    store = new TradeRecoveryStore(f.profile),
    outside = path.join(f.dir, "outside");
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, "keep"), "private");
  await fs.symlink(outside, store.root, "junction");
  await expect(store.list("alice", false)).rejects.toThrow("Небезопасный");
  expect(await fs.readFile(path.join(outside, "keep"), "utf8")).toBe("private");
});
it("refuses a hardlinked generation before reading or deleting its external target", async () => {
  const f = await fixture(),
    store = new TradeRecoveryStore(f.profile);
  await store.checkpoint("alice", false, f.id, f.session, f.state);
  const [file] = await generationFiles(store.root),
    outside = path.join(f.dir, "external.sftsession");
  await fs.rename(file, outside);
  await fs.link(outside, file);
  const original = await fs.readFile(outside);
  await expect(store.restore("alice", false, f.id)).rejects.toThrow(
    "Небезопасный",
  );
  await expect(store.remove("alice", false, f.id)).rejects.toThrow(
    "Небезопасный",
  );
  expect(await fs.readFile(outside)).toEqual(original);
});
it("serializes concurrent checkpoints and refuses invalid state before publication", async () => {
  const f = await fixture(),
    store = new TradeRecoveryStore(f.profile);
  await Promise.all([
    store.checkpoint("alice", false, f.id, f.session, f.state),
    store.checkpoint("alice", false, f.id, f.session, {
      ...f.state,
      search: "latest",
    }),
  ]);
  expect((await store.restore("alice", false, f.id)).draft.search).toBe(
    "latest",
  );
  f.session.tables[0].rows[0][2] = Infinity;
  await expect(
    store.checkpoint("alice", false, f.id, f.session, f.state),
  ).rejects.toThrow();
  expect((await store.restore("alice", false, f.id)).draft.search).toBe(
    "latest",
  );
});
it("enforces trusted principal/data at core, deduplicates unchanged snapshots and restores fresh without Apply authority", async () => {
  const f = await fixture(),
    svc = new Service(f.profile);
  services.push(svc);
  const view = (await svc.execute(
    "tradeOpen",
    {},
    undefined,
    undefined,
    [f.file],
    ["data"],
    "alice",
  )) as TradeView;
  const state = draft(view),
    input = { session: view.session, revision: view.revision, draft: state };
  for (const [caps, owner] of [
    [undefined, undefined],
    [[], "alice"],
    [["read"], "alice"],
    [["data"], "bob"],
  ] as const)
    await expect(
      svc.execute(
        "tradeRecoveryWrite",
        input,
        undefined,
        undefined,
        undefined,
        caps,
        owner,
      ),
    ).rejects.toThrow("прав");
  const call = (action: Parameters<Service["execute"]>[0], input: unknown) =>
    svc.execute(
      action,
      input,
      undefined,
      undefined,
      undefined,
      ["data"],
      "alice",
    );
  const first = await call("tradeRecoveryWrite", input);
  expect(await call("tradeRecoveryWrite", input)).toEqual(first);
  const listed = (await call("tradeRecoveryList", {})) as {
    id: string;
    generations: number;
  }[];
  expect(listed).toHaveLength(1);
  expect(listed[0].generations).toBe(1);
  await call("tradeRecoveryWrite", {
    ...input,
    draft: { ...state, search: "draft-only" },
  });
  const restored = (await call("tradeRecoveryRestore", {
    id: listed[0].id,
    replace: view.session,
    revision: view.revision,
  })) as TradeRecoveryOpened;
  expect(restored.view.session).not.toBe(view.session);
  expect(restored.draft.search).toBe("draft-only");
  expect(
    await call("tradeSessionSave", {
      session: restored.view.session,
      revision: restored.view.revision,
      draft: restored.draft,
    }),
  ).toBeNull();
  await expect(call("tradeRecoveryList", { ownerId: "bob" })).rejects.toThrow();
  await expect(
    call("tradeApply", { session: restored.view.session, plan: randomUUID() }),
  ).rejects.toThrow();
  expect(capabilityOf("tradeRecoveryDelete", {})).toBe("data");
});
