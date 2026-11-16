import { it, expect, afterEach, describe } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { validateDroppedPath } from "../src/core/table/paths";
import { Service } from "../src/core/service";
import { encodeText } from "../src/core/table/encoding";

const dirs: string[] = [];
const services: Service[] = [];
afterEach(() => {
  for (const s of services.splice(0)) s.db.close();
  for (const d of dirs.splice(0))
    fs.rmSync(d, { recursive: true, force: true });
});
function temp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-path-"));
  dirs.push(dir);
  return dir;
}

describe("Dropped file path validation", () => {
  it("accepts a local file of a supported type and returns its real path", async () => {
    const dir = temp();
    const file = path.join(dir, "Прайс 2026.csv");
    fs.writeFileSync(file, "a;b\n1;2\n");
    expect((await validateDroppedPath(file)).toLowerCase()).toBe(
      fs.realpathSync.native(file).toLowerCase(),
    );
    // forward slashes are normalised
    expect(await validateDroppedPath(file.replaceAll("\\", "/"))).toBeTruthy();
  });
  it.each([
    ["UNC share", "\\\\server\\share\\a.csv"],
    ["device namespace", "\\\\?\\C:\\a.csv"],
    ["device path", "\\\\.\\C:\\a.csv"],
    ["relative path", "relative\\a.csv"],
    ["drive-relative", "C:a.csv"],
    ["NUL byte", "C:\\a\0b.csv"],
  ])("rejects %s before touching the file system", async (_name, input) => {
    await expect(validateDroppedPath(input)).rejects.toThrow();
  });
  it("rejects unsupported types, missing files and directories", async () => {
    const dir = temp();
    const exe = path.join(dir, "evil.exe");
    fs.writeFileSync(exe, "MZ");
    await expect(validateDroppedPath(exe)).rejects.toThrow("не поддерживается");
    await expect(
      validateDroppedPath(path.join(dir, "missing.csv")),
    ).rejects.toThrow("не найден");
    const folder = path.join(dir, "folder.csv");
    fs.mkdirSync(folder);
    await expect(validateDroppedPath(folder)).rejects.toThrow("не найден");
  });
});

describe("Re-reading an opened file with another encoding", () => {
  it("re-opens the stored source (never a renderer path) and replaces the token", async () => {
    const dir = temp();
    const svc = new Service(dir);
    services.push(svc);
    const file = path.join(dir, "p.csv");
    // cp1251 bytes forced to be read as UTF-8 first to show the difference
    fs.writeFileSync(
      file,
      encodeText("SKU;Название\nA1;Чай\n", "windows-1251", false),
    );
    const first = (await svc.execute(
      "excelOpen",
      { encoding: "utf-8" },
      file,
    )) as {
      token: string;
      sheets: { headers: string[] }[];
      encoding: string;
    };
    expect(first.encoding).toBe("utf-8");
    expect(first.sheets[0].headers[1]).not.toBe("Название"); // mojibake
    const second = (await svc.execute("excelReopen", {
      token: first.token,
      encoding: "windows-1251",
      delimiter: "auto",
    })) as {
      token: string;
      sheets: { headers: string[]; rows: string[][] }[];
      encoding: string;
    };
    expect(second.encoding).toBe("windows-1251");
    expect(second.sheets[0].headers).toEqual(["SKU", "Название"]);
    expect(second.sheets[0].rows[0]).toEqual(["A1", "Чай"]);
    expect(second.token).not.toBe(first.token);
    expect(svc.excel.files.has(first.token)).toBe(false);
    await expect(
      svc.execute("excelReopen", {
        token: first.token,
        encoding: "auto",
        delimiter: "auto",
      }),
    ).rejects.toThrow("повторно");
  });
  it("excelOpenPath does nothing without a path chosen by main", async () => {
    const svc = new Service(temp());
    services.push(svc);
    expect(
      await svc.execute("excelOpenPath", { path: "C:\\x.csv" }),
    ).toBeNull();
  });
});
