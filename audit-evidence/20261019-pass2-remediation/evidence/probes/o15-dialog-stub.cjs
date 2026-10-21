// O15 (проход 2): подмена родных диалогов ОС на запись в файл. Подключается ключом `electron -r <этот файл> .` и выполняется
// в основном процессе раньше кода приложения, поэтому окно ошибки запуска не блокирует проверку и его текст можно прочитать.
const { dialog } = require("electron");
const fs = require("node:fs");
const log = process.env.SF_DIALOG_LOG;
const calls = [];
const save = () => {
  if (log) fs.writeFileSync(log, JSON.stringify(calls, null, 1));
};
dialog.showErrorBox = (title, content) => {
  calls.push({ api: "showErrorBox", at: Date.now(), title, content });
  save();
};
dialog.showMessageBox = async (...args) => {
  const options = args.find((a) => a && typeof a === "object" && "message" in a) ?? {};
  calls.push({ api: "showMessageBox", at: Date.now(), message: options.message, detail: options.detail, buttons: options.buttons });
  save();
  return { response: 0, checkboxChecked: false };
};
dialog.showOpenDialog = async () => (calls.push({ api: "showOpenDialog", at: Date.now() }), save(), { canceled: true, filePaths: [] });
dialog.showSaveDialog = async () => (calls.push({ api: "showSaveDialog", at: Date.now() }), save(), { canceled: true, filePath: undefined });
