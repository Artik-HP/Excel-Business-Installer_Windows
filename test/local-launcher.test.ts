import {afterEach, beforeEach, describe, expect, test} from "vitest";
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";

const project = process.cwd();
const fixtureParent = path.join(project, "local-work", "launcher-tests");
const powershell = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const runtime = ["chrome_100_percent.pak", "chrome_200_percent.pak", "resources.pak", "icudtl.dat", "ffmpeg.dll", "snapshot_blob.bin", "v8_context_snapshot.bin", "d3dcompiler_47.dll", "dxcompiler.dll", "dxil.dll", "vk_swiftshader.dll", "vk_swiftshader_icd.json", "vulkan-1.dll", "locales/ru.pak"];
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
let root: string;
const file = (relative: string) => path.join(root, relative);
function write(relative: string, value: string | Buffer) {
  fs.mkdirSync(path.dirname(file(relative)), {recursive: true});
  fs.writeFileSync(file(relative), value);
}
function config(patch: Record<string, unknown> = {}) {
  const value = {...JSON.parse(fs.readFileSync(file("local-work/CURRENT.json"), "utf8")), ...patch};
  write("local-work/CURRENT.json", JSON.stringify(value));
}
function makeBundle(name: string) {
  for (const relative of ["StoreFlow Business Manager.exe", "resources/app.asar", ...runtime]) write(`${name}/win-unpacked/${relative}`, `synthetic ${name} ${relative}`);
  write(`${name}/Setup.exe`, `synthetic ${name} installer`);
  const files = ["win-unpacked/StoreFlow Business Manager.exe", "win-unpacked/resources/app.asar", "Setup.exe"].map(relative => {
    const bytes = fs.readFileSync(file(`${name}/${relative}`));
    return {file: relative, bytes: bytes.length, sha256: sha(bytes)};
  });
  write(`${name}/manifest.json`, JSON.stringify({version: "fixture", files}));
}
function manifest(edit: (value: {files: {file: string; bytes: number; sha256: string}[]}) => void, name = "new") {
  const value = JSON.parse(fs.readFileSync(file(`${name}/manifest.json`), "utf8"));
  edit(value);
  write(`${name}/manifest.json`, JSON.stringify(value));
}
function run(script: string, args: string[] = []) {
  return spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file(script), ...args], {cwd: root, encoding: "utf8", windowsHide: true, timeout: 45000});
}
const select = (args: string[] = []) => run("SELECT_STOREFLOW_BUILD.ps1", ["-Bundle", "new", "-Manifest", "new/manifest.json", ...args]);
function snapshot() {
  return fs.readdirSync(root, {recursive: true}).map(String).filter(relative => fs.statSync(file(relative)).isFile()).sort().map(relative => ({relative, bytes: sha(fs.readFileSync(file(relative))), mtime: fs.statSync(file(relative)).mtimeMs}));
}
function successful(result: ReturnType<typeof run>) {
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
  return JSON.parse(result.stdout.replace(/^\uFEFF/, ""));
}

describe.skipIf(process.platform !== "win32")("local StoreFlow launch and build selection in Windows PowerShell 5.1", { timeout: 60000 }, () => {
  beforeEach(() => {
    fs.mkdirSync(fixtureParent, {recursive: true});
    root = fs.mkdtempSync(path.join(fixtureParent, "case-"));
    for (const relative of ["OPEN_STOREFLOW.ps1", "SELECT_STOREFLOW_BUILD.ps1", "scripts/storeflow-local.ps1"]) write(relative, fs.readFileSync(path.join(project, relative)));
    makeBundle("old");
    makeBundle("new");
    write("local-work/profiles/main/storeflow.sqlite", "main data sentinel, never opened");
    write("local-work/profiles/example/storeflow.sqlite", "example data sentinel, never opened");
    write("local-work/CURRENT.json", JSON.stringify({bundle: "old", manifest: "old/manifest.json", profile: "local-work/profiles/main", exampleProfile: "local-work/profiles/example", retained: {text: "Прежняя работа", number: 7}}));
  });
  afterEach(() => {
    if (path.dirname(root) !== fixtureParent || !path.basename(root).startsWith("case-")) throw new Error("Unsafe fixture cleanup");
    fs.rmSync(root, {recursive: true, force: true});
  });

  test("-Check validates the main profile without any file writes", () => {
    const before = snapshot();
    const value = successful(run("OPEN_STOREFLOW.ps1", ["-Check"]));
    expect(value.profile).toBe(file("local-work/profiles/main"));
    expect(value.manifestFilesHashed).toBe(2);
    expect(snapshot()).toEqual(before);
  });
  test("-Example -Check selects a different existing profile without file writes", () => {
    const before = snapshot();
    const value = successful(run("OPEN_STOREFLOW.ps1", ["-Example", "-Check"]));
    expect(value.profile).toBe(file("local-work/profiles/example"));
    expect(snapshot()).toEqual(before);
  });
  test("a missing profile is rejected and never created", () => {
    config({profile: "local-work/profiles/typo"});
    const before = snapshot();
    expect(run("OPEN_STOREFLOW.ps1", ["-Check"]).status).toBe(1);
    expect(fs.existsSync(file("local-work/profiles/typo"))).toBe(false);
    expect(snapshot()).toEqual(before);
  });
  test("an empty existing profile directory cannot replace saved work", () => {
    fs.unlinkSync(file("local-work/profiles/main/storeflow.sqlite"));
    expect(run("OPEN_STOREFLOW.ps1", ["-Check"]).status).toBe(1);
  });
  test("main and example cannot silently share one profile", () => {
    config({exampleProfile: "local-work/profiles/main"});
    expect(run("OPEN_STOREFLOW.ps1", ["-Check"]).status).toBe(1);
  });
  test("missing demo material does not prevent opening an existing main profile", () => {
    config({exampleProfile: "local-work/profiles/missing-demo", exampleInput: "missing.xlsx", exampleOutput: "missing-output"});
    expect(successful(run("OPEN_STOREFLOW.ps1", ["-Check"])).profile).toBe(file("local-work/profiles/main"));
    expect(run("OPEN_STOREFLOW.ps1", ["-Example", "-Check"]).status).toBe(1);
    expect(fs.existsSync(file("local-work/profiles/missing-demo"))).toBe(false);
  });
  test.each(["../outside", "C:/outside", "", "old:stream"])("rejects invalid bundle path %j", bundle => {
    const before = fs.readFileSync(file("local-work/CURRENT.json"));
    const result = run("SELECT_STOREFLOW_BUILD.ps1", ["-Bundle", bundle, "-Manifest", "new/manifest.json", "-Check"]);
    expect(result.status).not.toBe(0);
    expect(fs.readFileSync(file("local-work/CURRENT.json"))).toEqual(before);
  });
  test("a nested runtime junction cannot bypass the project boundary", () => {
    fs.rmSync(file("old/win-unpacked/resources"), {recursive: true});
    fs.symlinkSync(file("new/win-unpacked/resources"), file("old/win-unpacked/resources"), "junction");
    const result = run("OPEN_STOREFLOW.ps1", ["-Check"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("junction");
    fs.unlinkSync(file("old/win-unpacked/resources"));
  });
  test("a profile junction is refused", () => {
    fs.symlinkSync(file("local-work/profiles/main"), file("local-work/profiles/link"), "junction");
    config({profile: "local-work/profiles/link"});
    expect(run("OPEN_STOREFLOW.ps1", ["-Check"]).status).toBe(1);
    fs.unlinkSync(file("local-work/profiles/link"));
  });
  test("a missing Electron component is caught before launch", () => {
    fs.unlinkSync(file("old/win-unpacked/icudtl.dat"));
    expect(run("OPEN_STOREFLOW.ps1", ["-Check"]).status).toBe(1);
  });
  test.each(["win-unpacked/StoreFlow Business Manager.exe", "win-unpacked/resources/app.asar"])("rejects a corrupted %s", relative => {
    write(`old/${relative}`, "corrupted");
    expect(run("OPEN_STOREFLOW.ps1", ["-Check"]).status).toBe(1);
  });
  test.each(["win-unpacked\\resources\\app.asar", "win-unpacked/./resources/app.asar"])("hashes critical files even when manifest uses equivalent spelling %s", spelling => {
    manifest(value => {value.files[1].file = spelling;}, "old");
    expect(successful(run("OPEN_STOREFLOW.ps1", ["-Check"])).manifestFilesHashed).toBe(2);
    write("old/win-unpacked/resources/app.asar", "corruption must still be detected");
    expect(run("OPEN_STOREFLOW.ps1", ["-Check"]).status).toBe(1);
  });
  test("selector -Check hashes every manifest file and writes nothing", () => {
    const before = snapshot();
    const value = successful(select(["-Check"]));
    expect(value.selection.manifestFilesHashed).toBe(3);
    expect(value.applied).toBe(false);
    expect(snapshot()).toEqual(before);
  });
  test("a corrupted installer also prevents selection", () => {
    write("new/Setup.exe", "corrupted installer");
    const before = fs.readFileSync(file("local-work/CURRENT.json"));
    expect(select().status).toBe(1);
    expect(fs.readFileSync(file("local-work/CURRENT.json"))).toEqual(before);
  });
  test.each(["duplicate", "bad hash", "missing required", "wrong size", "escape"])("rejects %s in manifest without changing the selection", problem => {
    manifest(value => {
      if (problem === "duplicate") value.files.push({...value.files[0], file: "win-unpacked/./StoreFlow Business Manager.exe"});
      if (problem === "bad hash") value.files[0].sha256 = "invalid";
      if (problem === "missing required") value.files.splice(1, 1);
      if (problem === "wrong size") value.files[0].bytes++;
      if (problem === "escape") value.files[0].file = "../old/win-unpacked/StoreFlow Business Manager.exe";
    });
    const before = fs.readFileSync(file("local-work/CURRENT.json"));
    expect(select().status).toBe(1);
    expect(fs.readFileSync(file("local-work/CURRENT.json"))).toEqual(before);
  });
  test("invalid CURRENT JSON does not trigger default profiles", () => {
    write("local-work/CURRENT.json", "{broken");
    expect(run("OPEN_STOREFLOW.ps1", ["-Check"]).status).toBe(1);
  });
  test("an empty manifest is refused", () => {
    write("new/manifest.json", "{}");
    expect(select(["-Check"]).status).toBe(1);
  });
  test("selection saves the exact previous configuration and preserves both profiles and extra fields", () => {
    const before = fs.readFileSync(file("local-work/CURRENT.json"));
    const main = fs.readFileSync(file("local-work/profiles/main/storeflow.sqlite"));
    const example = fs.readFileSync(file("local-work/profiles/example/storeflow.sqlite"));
    const value = successful(select());
    expect(value.applied).toBe(true);
    expect(fs.readFileSync(file(value.backup))).toEqual(before);
    const current = JSON.parse(fs.readFileSync(file("local-work/CURRENT.json"), "utf8"));
    expect(current).toMatchObject({bundle: "new", manifest: "new/manifest.json", profile: "local-work/profiles/main", exampleProfile: "local-work/profiles/example", retained: {text: "Прежняя работа", number: 7}});
    expect(fs.readFileSync(file("local-work/profiles/main/storeflow.sqlite"))).toEqual(main);
    expect(fs.readFileSync(file("local-work/profiles/example/storeflow.sqlite"))).toEqual(example);
    expect(fs.readdirSync(file("local-work")).some(name => name.endsWith(".tmp"))).toBe(false);
  });
  test("the same selection is a no-op without extra history", () => {
    successful(select());
    const before = snapshot();
    const result = successful(select());
    expect(result.applied).toBe(false);
    expect(snapshot()).toEqual(before);
  });
  test("equivalent path spelling does not create a false build change", () => {
    const value = successful(run("SELECT_STOREFLOW_BUILD.ps1", ["-Bundle", "old/", "-Manifest", "old/./manifest.json", "-Check"]));
    expect(value.changed).toBe(false);
  });
  test("a concurrent selection lock refuses the change without touching CURRENT", () => {
    write("local-work/selection.lock", "");
    write("hold-lock.ps1", "$held = [IO.File]::Open((Join-Path $PSScriptRoot 'local-work/selection.lock'), 'Open', 'ReadWrite', 'None')\n& (Join-Path $PSScriptRoot 'SELECT_STOREFLOW_BUILD.ps1') -Bundle new -Manifest new/manifest.json\nexit $LASTEXITCODE\n");
    const before = fs.readFileSync(file("local-work/CURRENT.json"));
    expect(run("hold-lock.ps1").status).toBe(1);
    expect(fs.readFileSync(file("local-work/CURRENT.json"))).toEqual(before);
  });
  test("failed atomic replacement leaves the previous selection intact and removes its temporary file", () => {
    write("hold-current.ps1", "$held = [IO.File]::Open((Join-Path $PSScriptRoot 'local-work/CURRENT.json'), 'Open', 'Read', 'Read')\n& (Join-Path $PSScriptRoot 'SELECT_STOREFLOW_BUILD.ps1') -Bundle new -Manifest new/manifest.json\nexit $LASTEXITCODE\n");
    const before = fs.readFileSync(file("local-work/CURRENT.json"));
    expect(run("hold-current.ps1").status).toBe(1);
    expect(fs.readFileSync(file("local-work/CURRENT.json"))).toEqual(before);
    expect(fs.readdirSync(file("local-work")).some(name => name.endsWith(".tmp"))).toBe(false);
    expect(fs.readdirSync(file("local-work/selection-history"))).toHaveLength(0);
  });
  test("missing required configuration fields cannot select a default profile", () => {
    write("local-work/CURRENT.json", JSON.stringify({bundle: "old", manifest: "old/manifest.json"}));
    const before = snapshot();
    expect(run("OPEN_STOREFLOW.ps1", ["-Check"]).status).toBe(1);
    expect(snapshot()).toEqual(before);
  });
  test("previous selection is checked and restored while retaining present-day profiles", () => {
    successful(select());
    const before = snapshot();
    expect(successful(run("SELECT_STOREFLOW_BUILD.ps1", ["-Previous", "-Check"])).selection.bundle).toBe(file("old"));
    expect(snapshot()).toEqual(before);
    write("local-work/profiles/later/storeflow.sqlite", "newer user data");
    config({profile: "local-work/profiles/later"});
    const value = successful(run("SELECT_STOREFLOW_BUILD.ps1", ["-Previous"]));
    expect(value.selection.bundle).toBe(file("old"));
    expect(value.selection.profile).toBe(file("local-work/profiles/later"));
    expect(fs.readFileSync(file("local-work/profiles/later/storeflow.sqlite"), "utf8")).toBe("newer user data");
  });
  test("rollback rejects a damaged old build and keeps the current selection", () => {
    successful(select());
    write("old/win-unpacked/resources/app.asar", "corrupt old build");
    const before = fs.readFileSync(file("local-work/CURRENT.json"));
    expect(run("SELECT_STOREFLOW_BUILD.ps1", ["-Previous"]).status).toBe(1);
    expect(fs.readFileSync(file("local-work/CURRENT.json"))).toEqual(before);
  });
  test("previous selection with no history gives an error without file writes in check mode", () => {
    const before = snapshot();
    expect(run("SELECT_STOREFLOW_BUILD.ps1", ["-Previous", "-Check"]).status).toBe(1);
    expect(snapshot()).toEqual(before);
  });
});
