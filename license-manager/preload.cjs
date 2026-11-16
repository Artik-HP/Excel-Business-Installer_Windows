const { contextBridge, ipcRenderer } = require("electron");
const allowed = new Set(["state", "initialize", "unlock", "lock", "issue", "list", "clients", "history", "copy", "edit", "replace", "password", "publicExport", "csvExport", "backup", "restore", "openDirectory", "guide"]);
contextBridge.exposeInMainWorld("licenseManager", Object.freeze({ call(action, input = {}) { if (!allowed.has(action)) return Promise.reject(new Error("Операция не разрешена")); return ipcRenderer.invoke("license-manager:request", action, input); } }));
