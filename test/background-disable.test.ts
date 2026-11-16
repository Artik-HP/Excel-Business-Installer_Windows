import { afterEach, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BackgroundSettings } from "../src/core/background";

// Выключение автозапуска не должно зависеть ни от языка сообщений Windows, ни от того, что
// задачу кто-то уже удалил, ни от того, что файл настроек потерян.
const dirs: string[] = [];
const tmp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-bg-off-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0))
    fs.rmSync(dir, { recursive: true, force: true });
});

/** Подставной «Планировщик»: хранит одну задачу и отвечает ошибкой, как schtasks, когда её нет. */
function scheduler() {
  const state = { exists: false, deleted: 0 };
  const command = async (exe: string, args: string[]) => {
    if (exe === "whoami.exe") return "DOMAIN\\Test";
    if (args[0] === "/Create") {
      state.exists = true;
      return "OK";
    }
    if (args[0] === "/Query") {
      if (!state.exists) throw new Error("ОШИБКА: Не удается найти указанный файл.");
      return "OK";
    }
    if (args[0] === "/Delete") {
      if (!state.exists) throw new Error("ОШИБКА: Не удается найти указанный файл.");
      state.exists = false;
      state.deleted++;
      return "OK";
    }
    return "";
  };
  return { state, command };
}
const make = (dir: string, command: ReturnType<typeof scheduler>["command"]) =>
  new BackgroundSettings(dir, "C:\\Apps\\StoreFlow.exe", true, command);

it("turns the setting off even when the task was already deleted by hand", async () => {
  const { state, command } = scheduler();
  const settings = make(tmp(), command);
  await settings.set(true);
  state.exists = false; // пользователь удалил задачу в «Планировщике заданий»
  await expect(settings.set(false)).resolves.toMatchObject({ enabled: false });
  expect(settings.enabled).toBe(false);
});

it("still removes a leftover task when the settings file was lost", async () => {
  const { state, command } = scheduler();
  const dir = tmp();
  await make(dir, command).set(true);
  fs.rmSync(path.join(dir, "background.json"));
  const fresh = make(dir, command);
  expect(fresh.enabled).toBe(false);
  await fresh.set(false);
  expect(state.exists).toBe(false);
  expect(state.deleted).toBe(1);
});

it("does nothing when neither the setting nor a task exists", async () => {
  const { state, command } = scheduler();
  const settings = make(tmp(), command);
  await expect(settings.set(false)).resolves.toMatchObject({ enabled: false });
  expect(state.deleted).toBe(0);
});

it("a real failure to delete an existing task is still reported and keeps the setting", async () => {
  const { state, command } = scheduler();
  const settings = make(tmp(), async (exe, args) => {
    if (args[0] === "/Delete") throw new Error("Access denied");
    return command(exe, args);
  });
  await settings.set(true);
  await expect(settings.set(false)).rejects.toThrow("denied");
  expect(settings.enabled).toBe(true);
  expect(state.exists).toBe(true);
});
