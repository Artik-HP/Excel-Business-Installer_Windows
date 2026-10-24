import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { Action, Progress } from "./shared/contracts.js";
import type { AutomationEvent } from "./shared/workflow.js";
import { stripIpcErrorPrefix } from "./shared/ipc-error.js";
contextBridge.exposeInMainWorld(
  "storeflow",
  Object.freeze({
    onPrepareClose: (callback: () => Promise<boolean>) => {
      let active: string | undefined;
      const listener = (_event: unknown, token: string) => {
        if (active === token) return;
        active=token;
        void Promise.resolve().then(callback).then(
          ok => {if(active===token){if(ok) document.documentElement.inert=true;ipcRenderer.send("storeflow:closeReply", token, ok);}},
          () => {if(active===token)ipcRenderer.send("storeflow:closeReply", token, false);},
        );
      };
      const resume=(_event:unknown,token:string)=>{if(active===token){active=undefined;document.documentElement.inert=false;}};
      ipcRenderer.on("storeflow:prepareClose", listener);
      ipcRenderer.on("storeflow:resumeClose", resume);
      ipcRenderer.send("storeflow:closeReady", true);
      return () => {active=undefined;document.documentElement.inert=false;ipcRenderer.removeListener("storeflow:prepareClose", listener);ipcRenderer.removeListener("storeflow:resumeClose", resume);ipcRenderer.send("storeflow:closeReady", false);};
    },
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
