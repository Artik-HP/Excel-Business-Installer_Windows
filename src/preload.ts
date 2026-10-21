import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { Action, Progress } from "./shared/contracts.js";
import type { AutomationEvent } from "./shared/workflow.js";
import { stripIpcErrorPrefix } from "./shared/ipc-error.js";
contextBridge.exposeInMainWorld(
  "storeflow",
  Object.freeze({
    // Ошибка действия приходит с технической приставкой Electron; окно получает только текст ошибки.
    call: async (action: Action, input: unknown = {}) => {
      try {
        return await ipcRenderer.invoke("storeflow:call", action, input);
      } catch (e) {
        throw new Error(
          stripIpcErrorPrefix(e instanceof Error ? e.message : String(e)),
        );
      }
    },
    // Путь перетащенного файла (Electron не отдаёт File.path). Main проверяет его перед чтением.
    pathForFile: (file: File) => webUtils.getPathForFile(file),
    onProgress: (callback: (progress: Progress) => void) => {
      const listener = (_event: unknown, progress: Progress) =>
        callback(progress);
      ipcRenderer.on("storeflow:progress", listener);
      return () => ipcRenderer.removeListener("storeflow:progress", listener);
    },
    // События автоматизации: запуск закончился, появилось уведомление.
    onEvent: (callback: (event: AutomationEvent) => void) => {
      const listener = (_event: unknown, event: AutomationEvent) =>
        callback(event);
      ipcRenderer.on("storeflow:event", listener);
      return () => ipcRenderer.removeListener("storeflow:event", listener);
    },
  }),
);
