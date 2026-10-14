import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { Action, Progress } from "./shared/contracts.js";
contextBridge.exposeInMainWorld(
  "storeflow",
  Object.freeze({
    call: (action: Action, input: unknown = {}) =>
      ipcRenderer.invoke("storeflow:call", action, input),
    // Путь перетащенного файла (Electron не отдаёт File.path). Main проверяет его перед чтением.
    pathForFile: (file: File) => webUtils.getPathForFile(file),
    onProgress: (callback: (progress: Progress) => void) => {
      const listener = (_event: unknown, progress: Progress) =>
        callback(progress);
      ipcRenderer.on("storeflow:progress", listener);
      return () => ipcRenderer.removeListener("storeflow:progress", listener);
    },
  }),
);
