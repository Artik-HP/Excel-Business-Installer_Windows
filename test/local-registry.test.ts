import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LocalRegistry } from "../src/core/local-registry";

const dirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const registry = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-registry-"));
  dirs.push(dir);
  const file = path.join(dir, "workflow-folders.json");
  return { file, list: new LocalRegistry(file, (v) => v.toLowerCase()) };
};

describe("Values that belong to this computer (trusted folders, approved transfers)", () => {
  it("starts empty without a file and keeps what was added", () => {
    const { list } = registry();
    expect(list.exists()).toBe(false);
    expect(list.has("D:\\Входящие")).toBe(false);
    list.add("D:\\Входящие");
    list.add("D:\\Выгрузка");
    expect(list.has("d:\\входящие")).toBe(true);
    expect(list.snapshot()).toEqual(["d:\\входящие", "d:\\выгрузка"]);
  });
  it("does not forget the other entries when the file cannot be read for a moment", () => {
    const { list } = registry();
    list.add("D:\\Входящие");
    list.add("D:\\Выгрузка");
    const spy = vi.spyOn(fs, "readFileSync").mockImplementationOnce(() => {
      throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
    });
    expect(() => list.add("D:\\Новая")).toThrow(/списо?к папок/);
    spy.mockRestore();
    expect(list.snapshot()).toEqual(["d:\\входящие", "d:\\выгрузка"]);
    list.add("D:\\Новая");
    expect(list.snapshot()).toEqual(["d:\\входящие", "d:\\выгрузка", "d:\\новая"]);
  });
  it("trusts nothing from a damaged file (folders are confirmed by choosing them again)", () => {
    const { file, list } = registry();
    fs.writeFileSync(file, "{ not json");
    expect(list.has("d:\\входящие")).toBe(false);
    list.add("D:\\Входящие");
    expect(list.snapshot()).toEqual(["d:\\входящие"]);
  });
});
