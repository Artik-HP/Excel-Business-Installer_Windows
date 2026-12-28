import {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  session,
  Menu,
  Notification,
  safeStorage,
  net,
  shell,
  clipboard,
} from "electron";
import { Worker } from "node:worker_threads";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { randomUUID, createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { actions, type Action, type Progress } from "./shared/contracts.js";
import { formulaProviders, type FormulaProvider } from "./shared/excel-compatibility.js";
import { validateDroppedPath } from "./core/table/paths.js";
import { assertDocumentOutput } from "./core/database.js";
import { brand } from "./shared/brand.js";
import { composePage } from "./core/documents/render.js";
import type { DocBuild } from "./shared/documents.js";
import type { AutomationEvent } from "./shared/workflow.js";
import {workflowTradeText} from "./shared/workflow-trade-text.js";
import {
  notificationChannels,
  notifyLevels,
  type ExternalMessage,
  type IntegrationId,
  type NotificationChannel,
  type integrationActions,
} from "./shared/integrations.js";
import type { z } from "zod";
import { Integrations } from "./core/integrations/index.js";
import { IntegrationStore } from "./core/integrations/store.js";
import { Conversation } from "./core/assistant/conversation.js";
import {
  attachmentTableExtensions,
  attachmentTextExtensions,
  type ChatAttachment,
  type ChatHistory,
  type EditPreview,
} from "./shared/assistant-chat.js";
import type { Plan } from "./shared/assistant.js";
import { TelegramCommands } from "./core/integrations/telegram-commands.js";
import { Connections } from "./core/connections/index.js";
import { ConnectionStore } from "./core/connections/store.js";
import { assertConnectionFile } from "./core/connections/paths.js";
import type { ConnectionConfig } from "./shared/connections.js";
import { BackgroundSettings } from "./core/background.js";
import { Licensing } from "./core/licensing.js";
import { Updates } from "./core/updates.js";
import { diagnosticReport, saveDiagnosticReport } from "./core/diagnostics.js";
import { ConnectorHub } from "./core/connectors/index.js";
import { ConnectorStore } from "./core/connectors/store.js";
import { connectorActions } from "./shared/connectors.js";
import type { DbInfo } from "./shared/system.js";
import type { LicenseStatus } from "./shared/licensing.js";
import { execFile } from "node:child_process";
import { humanizeDbError, humanizeStartupError } from "./core/errors.js";
import { parseTextWriteOptions } from "./shared/system.js";
import { SyncProfiles } from "./core/connections/sync.js";
import { UserStore } from "./core/auth/users.js";
import type { authEvents, SessionUser } from "./shared/auth.js";
import {
  can,
  capabilityOf,
  internalActions,
  publicActions,
  roleCapabilities,
  type Capability,
} from "./shared/permissions.js";
import {
  specFor,
  tableOpenFilters,
  tableSaveFilters,
} from "./shared/dialogs.js";
import { writeFileAtomicSync } from "./core/atomic-file.js";
import { withRedirects } from "./core/redirect-fetch.js";

const here = path.dirname(fileURLToPath(import.meta.url));
/** Журнал ошибок операций; после 1 МБ переименовывается в errors.log.1, чтобы не расти бесконечно. */
function logError(key: string, message: string) {
  const file = path.join(app.getPath("userData"), "errors.log");
  try {
    if (fs.statSync(file).size > 1_000_000) fs.renameSync(file, file + ".1");
  } catch {
    /* журнала ещё нет */
  }
  try {
    fs.appendFileSync(file, `${new Date().toISOString()} ${key} ${message}\n`);
  } catch (e) {
    // Недоступный журнал не должен подменить ошибку, о которой он сообщает.
    console.error(key, message, e);
  }
}
/** Обновления и облачные файлы: GitHub и OneDrive отвечают перенаправлением, адрес которого проверяет вызывающий код. */
const redirectingFetch = withRedirects(
  (target, init) => net.fetch(target, init),
  (options) => net.request(options),
);
let connections: Connections;
let backgroundSettings: BackgroundSettings;
let syncProfiles: SyncProfiles;
const headlessMode =
  process.argv.includes("--background-worker") ||
  process.argv.includes("--headless");
// --headless is a Chromium switch that would prevent a later normal window from becoming visible.
// Keep it only as an application alias, and use --background-worker for scheduled launches.
if (process.argv.includes("--headless"))
  app.commandLine.removeSwitch("headless");
let backgroundMode = process.argv.includes("--background") || headlessMode;
let telegramCommands: TelegramCommands | undefined;
let workerFailed = false;
let quitting = false;
let quitReady = false;
let drained: (() => void) | undefined;
let uiQuitApproved=false;
let preparingQuit=false;
let closeLanguage:"ru"|"uk"|"en"="ru";
const closeMessages={
  ru:{message:"Не удалось подготовить завершение. Последние изменения могут быть потеряны.",buttons:["Повторить","Остаться","Выйти с возможной потерей изменений"]},
  uk:{message:"Не вдалося підготувати завершення. Останні зміни можуть бути втрачені.",buttons:["Повторити","Залишитися","Вийти з можливою втратою змін"]},
  en:{message:"Could not prepare shutdown. Recent changes may be lost.",buttons:["Retry","Stay","Exit with possible loss of changes"]},
};
let rendererCloseReady = false;
let preparedCloseToken: string | undefined;
let closeRequest: {token:string;resolve:(ok:boolean)=>void;sent:boolean} | undefined;
function sendCloseRequest() {
  if (!rendererCloseReady || !closeRequest || closeRequest.sent || !win || win.isDestroyed() || win.webContents.isDestroyed()) return;
  closeRequest.sent = true;
  win.webContents.send("storeflow:prepareClose", closeRequest.token);
}
ipcMain.on("storeflow:closeReady", (event, ready: unknown) => {
  if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame || typeof ready !== "boolean") return;
  rendererCloseReady = ready;
  if (!ready && closeRequest) closeRequest.sent = false;
  if (ready) sendCloseRequest();
});
ipcMain.on("storeflow:closeReply",(event,token:unknown,ok:unknown)=>{
  if(win && event.sender===win.webContents && event.senderFrame===win.webContents.mainFrame && closeRequest && closeRequest.token===token) closeRequest.resolve(ok===true);
});
async function prepareUIQuit():Promise<boolean> {
  if(!win || win.isDestroyed() || win.webContents.isDestroyed() || win.webContents.isCrashed() || workerFailed) return true;
  const token=randomUUID();
  let timeout:ReturnType<typeof setTimeout>;
  const answer=await new Promise<boolean|undefined>(resolve=>{
    closeRequest={token,resolve,sent:false};
    timeout=setTimeout(()=>resolve(undefined),20000);
    // A native window can be closed before App has installed its recovery guard.
    // Keep the same request pending until preload confirms the listener exists.
    sendCloseRequest();
  });
  clearTimeout(timeout!);closeRequest=undefined;
  if(answer!==undefined) {if(answer)preparedCloseToken=token;else if(!win.isDestroyed())win.webContents.send("storeflow:resumeClose",token);return answer;}
  logError("quit","Timed out preparing trading recovery; previous checkpoints retained");
  if(win.isDestroyed()) return true;
  win.show();
  const choice=await dialog.showMessageBox(win,{type:"warning",...closeMessages[closeLanguage],defaultId:1,cancelId:1});
  if(choice.response!==2 && !win.isDestroyed()) win.webContents.send("storeflow:resumeClose",token);
  return choice.response===0?prepareUIQuit():choice.response===2;
}
function ensureWindow() {
  if (win && !win.isDestroyed()) return;
  rendererCloseReady = false;
  const url = pathToFileURL(path.join(here, "../renderer/index.html")).href;
  win = new BrowserWindow({
    show: !backgroundMode,
    width: 1440,
    height: 920,
    minWidth: 950,
    minHeight: 650,
    title: brand.fullName,
    backgroundColor: "#f5f7f9",
    icon: path.join(here, "../../", brand.icon),
    webPreferences: {
      preload: path.join(here, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      devTools: !app.isPackaged,
    },
  });
  win.webContents.on("did-start-navigation", (_event, _url, inPlace, mainFrame) => {
    if (mainFrame && !inPlace) {
      rendererCloseReady = false;
      if (closeRequest) closeRequest.sent = false;
    }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event, target) => {
    if (target !== url) event.preventDefault();
  });
  win.webContents.on("will-attach-webview", (event) => event.preventDefault());
  win.on("close", (event) => {
    if (!quitting && backgroundSettings?.enabled && !smoke) {
      event.preventDefault();
      win.hide();
      return;
    }
    if(!quitting && !quitReady) {event.preventDefault();app.quit();}
  });
}
async function revealUI() {
  await app.whenReady();
  backgroundMode = false;
  if (worker) await callWorker("licenseStart");
  ensureWindow();
  if (win && !win.isDestroyed()) {
    if (
      win.webContents.getURL() !==
      pathToFileURL(path.join(here, "../renderer/index.html")).href
    )
      await win.loadURL(
        pathToFileURL(path.join(here, "../renderer/index.html")).href,
      );
    win.show();
    if (win.isMinimized()) win.restore();
    win.focus();
  }
}
async function connectionAction(key: Action, input: unknown) {
  const p = input as {
    id: string;
    value: string;
    resource: string;
    range: string;
  };
  switch (key) {
    case "connectionChanges":
      return connections.changes(p.id, p.resource);
    case "connectionSyncList":
      return syncProfiles.list();
    case "connectionSyncRun":
      return syncProfiles.run((input as { profile: string }).profile);
    case "connectionSyncSave": {
      const config = input as {
        id: string;
        resource: string;
        range: string;
        direction: "download" | "upload";
      };
      let file: string | undefined;
      if (config.direction === "download") {
        const picked = await dialog.showSaveDialog(win, {
          defaultPath: "StoreFlow-sync.xlsx",
          filters: tableSaveFilters,
        });
        if (!picked.canceled) file = picked.filePath;
      } else {
        const picked = await dialog.showOpenDialog(win, {
          properties: ["openFile"],
          filters: tableOpenFilters,
        });
        if (!picked.canceled) file = picked.filePaths[0];
      }
      if (!file) return null;
      return syncProfiles.save(config, file);
    }
    case "connectionList":
      return connections.list();
    case "connectionSave":
      return connections.save(input as ConnectionConfig);
    case "connectionSecret":
      return connections.setSecret(p.id, p.value);
    case "connectionAuthorize":
      return connections.authorize(p.id);
    case "connectionDisconnect":
      return connections.disconnect(p.id);
    case "connectionInspect":
      return connections.inspect(p.id, p.resource);
    case "connectionDownload": {
      const config = connections.store.entry(p.id).config;
      const result = await dialog.showSaveDialog(win, {
        defaultPath:
          config.provider === "oneDrive"
            ? path.basename(p.resource) || "StoreFlow-download.xlsx"
            : "StoreFlow-cloud.xlsx",
        filters:
          config.provider === "oneDrive"
            ? [{ name: "Files", extensions: ["*"] }]
            : tableSaveFilters,
      });
      if (result.canceled || !result.filePath) return null;
      await assertConnectionFile(result.filePath, app.getPath("userData"));
      return connections.download(p.id, p.resource, p.range, result.filePath);
    }
    case "connectionUpload": {
      const result = await dialog.showOpenDialog(win, {
        properties: ["openFile"],
        filters:
          connections.store.entry(p.id).config.provider === "oneDrive"
            ? [{ name: "Files", extensions: ["*"] }]
            : tableOpenFilters,
      });
      if (result.canceled || !result.filePaths[0]) return null;
      await assertConnectionFile(result.filePaths[0], app.getPath("userData"));
      return connections.upload(p.id, p.resource, p.range, result.filePaths[0]);
    }
    default:
      throw new Error("Неизвестное действие подключения");
  }
}
const smoke = process.argv.includes("--smoke");
if (smoke)
  app.setPath(
    "userData",
    fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-smoke-")),
  );
else if (
  (!app.isPackaged || process.argv.includes("--verify")) &&
  process.env.STOREFLOW_TEST_DATA
)
  app.setPath("userData", process.env.STOREFLOW_TEST_DATA);
let win: BrowserWindow;
let worker: Worker;
let integrations: Integrations;
let connectorHub: ConnectorHub;
let connectorStore: ConnectorStore;
let updates: Updates;
async function installerSignature(file: string): Promise<{ signature: "valid" | "unsigned" | "invalid" | "unavailable"; publisher: string | null }> {
  if (process.platform !== "win32") return { signature: "unavailable", publisher: null };
  return new Promise(resolve => {
    const executable = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    // The file is our own UUID name; never interpolate renderer text into PowerShell code.
    execFile(executable, ["-NoProfile", "-NonInteractive", "-Command", "$s=Get-AuthenticodeSignature -LiteralPath $env:STOREFLOW_INSTALLER_FILE; @{status=$s.Status.ToString();publisher=$s.SignerCertificate.Subject}|ConvertTo-Json -Compress"],
      { windowsHide: true, timeout: 15000, maxBuffer: 16000, env: { ...process.env, STOREFLOW_INSTALLER_FILE: file } }, (error, output) => {
        if (error) { resolve({ signature: "unavailable", publisher: null }); return; }
        try { const value = JSON.parse(output); resolve({ signature: value.status === "Valid" ? "valid" : value.status === "NotSigned" ? "unsigned" : "invalid", publisher: typeof value.publisher === "string" ? value.publisher.slice(0, 300) : null }); }
        catch { resolve({ signature: "unavailable", publisher: null }); }
      });
  });
}
let licenseFiles: string[] = [];
let licensePublicKey = "";
let licenseServerUrl = "";
let startupFailureShown = false;
const licenseMainWall = Date.now(), licenseMainTick = performance.now();
function assertLicensed(action: string, input?: unknown) {
  new Licensing({ files: licenseFiles, publicKey: licensePublicKey, serverUrl: licenseServerUrl, readOnly: true, minimumTime: () => licenseMainWall + performance.now() - licenseMainTick }).assert(action, input);
}
/** Пользователи этого компьютера и вошедший пользователь (только в памяти main). */
let users: UserStore;
let current: SessionUser | null = null;
/** Защита включена, когда есть хотя бы один пользователь; файл читается при изменениях, а не на каждый вызов. */
let protectedOn = false;
let authorityEpoch = 0;
let assistantEpoch = 0;
const conversation = new Conversation();
function publishWorkflowAuthority(){
  const caps=current?roleCapabilities[current.role]:[];
  worker.postMessage({authorityEpoch,tradeWorkflowAllowed:!protectedOn||Boolean(current&&caps.includes("automation")&&caps.includes("data")),principal:protectedOn?current?.id:"anonymous"});
}
let requestId = 0;
const pending = new Map<
  number,
  { resolve: (v: unknown) => void; reject: (e: Error) => void }
>();
function callWorker(
  action: Action | "auto",
  input: unknown = {},
  file?: string,
  secondary?: string,
  files?: string[],
  callerCapabilities?: readonly Capability[],
): Promise<unknown> {
  if (workerFailed)
    return Promise.reject(
      new Error("Рабочий процесс остановлен. Перезапустите StoreFlow."),
    );
  return new Promise((resolve, reject) => {
    const id = ++requestId;
    pending.set(id, { resolve, reject });
    worker.postMessage({
      id,
      action,
      input,
      file,
      secondary,
      files,
      callerCapabilities,
      callerPrincipal: protectedOn ? current?.id : "anonymous",
      authorityEpoch,
    });
  });
}
/**
 * Печать готовой страницы документа в PDF средствами Chromium. Страница строится программой,
 * поэтому окно работает без скриптов и без сети: любые запросы, кроме самой страницы, отклоняются.
 */
const PDF_TIMEOUT_MS = 120_000;
async function htmlToPdf(html: string): Promise<Buffer> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-pdf-"));
  const file = path.join(dir, "document.html");
  fs.writeFileSync(file, html, "utf8");
  const pageUrl = pathToFileURL(file).href;
  const printer = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      javascript: false,
      webSecurity: true,
      devTools: false,
      partition: "storeflow-pdf-" + randomUUID(),
    },
  });
  printer.webContents.session.webRequest.onBeforeRequest((details, done) =>
    done({
      cancel: details.url !== pageUrl && !details.url.startsWith("data:"),
    }),
  );
  printer.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  printer.webContents.on("will-navigate", (event) => event.preventDefault());
  let timer: NodeJS.Timeout | undefined;
  try {
    const printed = (async () => {
      await printer.loadURL(pageUrl);
      return printer.webContents.printToPDF({
        preferCSSPageSize: true,
        printBackground: true,
        // Размеченный (tagged) PDF для таблиц на тысячи строк в 15 раз крупнее и медленнее (замер на
        // 3 000 строк: 6,2 МБ против 0,4 МБ), а текст в обычном PDF так же выделяется и копируется.
        generateTaggedPDF: false,
      });
    })();
    // Если печать не успела, окно закрывается раньше её завершения: поздняя ошибка не должна «всплыть».
    printed.catch(() => undefined);
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new Error(
              "Печать в PDF заняла слишком много времени: сократите документ",
            ),
          ),
        PDF_TIMEOUT_MS,
      );
    });
    return await Promise.race([printed, timeout]);
  } finally {
    clearTimeout(timer);
    printer.destroy();
    // Страницу ещё может читать закрываемое окно печати: отказ уборки не отменяет готовый PDF.
    await fs.promises
      .rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
      .catch((e) => logError("pdf.cleanup", String(e)));
  }
}
/** Документ → PDF: worker строит страницу, main спрашивает место сохранения и печатает. */
async function exportPdf(input: unknown): Promise<string | null> {
  const epoch = authorityEpoch;
  const assertCaller = () => {
    authorize("docPdf", input);
    if (epoch !== authorityEpoch || quitting) throw new Error("Недостаточно прав для этого действия");
  };
  const built = (await callWorker("docHtml", input)) as DocBuild;
  assertCaller();
  const saved = await dialog.showSaveDialog(win, {
    title: "Сохранить документ в PDF",
    defaultPath: built.name + ".pdf",
    filters: [{ name: "PDF", extensions: ["pdf"] }],
  });
  if (saved.canceled || !saved.filePath) return null;
  assertCaller();
  assertDocumentOutput(saved.filePath, app.getPath("userData"), ".pdf");
  const pdf = await htmlToPdf(
    composePage({
      title: built.title,
      lang: built.model.lang,
      css: built.css,
      pageCss: built.pageCss,
      body: built.body,
    }),
  );
  assertCaller();
  writeFileAtomic(saved.filePath, pdf);
  return saved.filePath;
}
/** Запись через временный файл: частично записанный PDF не появляется. */
function writeFileAtomic(file: string, data: Buffer) {
  assertDocumentOutput(file, app.getPath("userData"), ".pdf");
  writeFileAtomicSync(file, data);
}
/** Запрос worker: напечатать готовую страницу в PDF-файл (его путь выбрал сам сценарий). */
async function printForWorker(request: {
  id: number;
  op: string;
  html: string;
  file: string;
}) {
  try {
    if (
      request.op !== "pdf" ||
      !path.isAbsolute(request.file) ||
      !request.file.toLowerCase().endsWith(".pdf")
    )
      throw new Error("Недопустимый запрос печати");
    writeFileAtomic(request.file, await htmlToPdf(request.html));
    worker.postMessage({ hostResult: { id: request.id } });
  } catch (e) {
    worker.postMessage({
      hostResult: {
        id: request.id,
        error: e instanceof Error ? e.message : "Ошибка печати",
      },
    });
  }
}
/** Запрос worker к main: печать в PDF или отправка во внешний сервис (токены есть только здесь). */
type HostRequest = { id: number; op: string; [field: string]: unknown };
function externalMessage(value: unknown): ExternalMessage | null {
  const m = value as Partial<ExternalMessage> | null;
  if (
    !m ||
    typeof m.title !== "string" ||
    typeof m.body !== "string" ||
    !notifyLevels.includes(m.level as ExternalMessage["level"])
  )
    return null;
  return {
    level: m.level as ExternalMessage["level"],
    title: m.title.slice(0, 300),
    body: m.body.slice(0, 4000),
  };
}
async function hostRequest(request: HostRequest) {
  if (request.op === "licenseRequest") {
    try {
      const base = licenseServerUrl.replace(/\/$/, "");
      if (!base || typeof request.target !== "string" || !["activate", "trial", "check", "deactivate"].some(route => request.target === `${base}/v1/${route}`) || typeof request.body !== "string" || request.body.length > 18000) throw new Error("Недопустимый запрос лицензирования");
      const response = await net.fetch(request.target, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/json" }, body: request.body, signal: AbortSignal.timeout(10000) });
      const reader = response.body?.getReader(); const chunks: Uint8Array[] = []; let size = 0;
      if (reader) try { for (;;) { const part = await reader.read(); if (part.done) break; size += part.value.byteLength; if (size > 24000) throw new Error("Ответ сервера лицензирования слишком велик."); chunks.push(part.value); } }
      finally { await reader.cancel().catch(() => {}); }
      worker.postMessage({ hostResult: { id: request.id, result: { status: response.status, body: Buffer.concat(chunks).toString("utf8") } } });
    } catch { worker.postMessage({ hostResult: { id: request.id, error: "Сервер лицензирования недоступен или вернул некорректный ответ" } }); }
    return;
  }
  try { assertLicensed(request.op === "pdf" ? "docPdf" : "externalRequest"); }
  catch (error) {
    if (request.id) worker.postMessage({ hostResult: { id: request.id, error: error instanceof Error ? error.message : "Доступ ограничен" } });
    return;
  }
  if (request.op === "sync") {
    try {
      if (typeof request.profile !== "string")
        throw new Error("Некорректный профиль синхронизации");
      const result = await syncProfiles.run(request.profile);
      worker.postMessage({ hostResult: { id: request.id, result } });
    } catch (e) {
      worker.postMessage({
        hostResult: {
          id: request.id,
          error: e instanceof Error ? e.message : "Ошибка синхронизации",
        },
      });
    }
    return;
  }
  if (request.op === "pdf")
    return printForWorker(request as Parameters<typeof printForWorker>[0]);
  if (request.op === "mirror") {
    const message = externalMessage(request.message);
    if (message) void integrations.mirror(message);
    return;
  }
  try {
    const message = externalMessage(request.message);
    if (
      request.op !== "send" ||
      !notificationChannels.includes(request.channel as NotificationChannel) ||
      !message
    )
      throw new Error("Недопустимый запрос отправки");
    const result = await integrations.send(
      request.channel as NotificationChannel,
      message,
    );
    worker.postMessage({ hostResult: { id: request.id, result } });
  } catch (e) {
    worker.postMessage({
      hostResult: {
        id: request.id,
        error: e instanceof Error ? e.message : "Ошибка отправки",
      },
    });
  }
}
/** Действия раздела «Интеграции»: выполняет только main, потому что секреты не покидают его. */
function integrationAction(key: Action, input: unknown) {
  switch (key) {
    case "integrationModels": return integrations.models();
    case "integrationUsage": return integrations.usage();
    case "integrations":
      return integrations.list();
    case "integrationSave": {
      const p = input as z.output<typeof integrationActions.integrationSave>;
      return integrations.save(p.id, p.enabled, p.config);
    }
    case "integrationSecretSet": {
      const p = input as { id: IntegrationId; value: string };
      return integrations.setSecret(p.id, p.value);
    }
    case "integrationSecretClear":
      return integrations.clearSecret((input as { id: IntegrationId }).id);
    default:
      return integrations.test((input as { id: IntegrationId }).id);
  }
}
/**
 * Запрос к помощнику «через внешнюю модель»: ключ есть только у main. Модели уходит лишь текст
 * запроса; её ответ worker проверяет схемой. Если модель недоступна, запрос разбирается локально.
 */
async function planWithModel(input: { query: string }) {
  const answer = await integrations.askModel(input.query);
  return callWorker(
    "assistantPlan",
    answer.ok
      ? { query: input.query, modelAnswer: answer.text }
      : { query: input.query, modelError: answer.message },
  );
}
const attachmentExtensions = new Set([
  ...attachmentTableExtensions,
  ...attachmentTextExtensions,
]);
async function chatWithModel(input: {
  message: string;
  mode: "auto" | "chat";
  attachments?: ChatAttachment[];
}) {
  const epoch = authorityEpoch;
  const dataEpoch = assistantEpoch;
  const check = () => {
    authorize("assistantChat", input);
    if (epoch !== authorityEpoch || dataEpoch !== assistantEpoch || quitting)
      throw new Error("Диалог изменился или сеанс завершён. Отправьте сообщение ещё раз.");
  };
  return conversation.send(input.message, input.mode, {
    load: async () => await callWorker("assistantHistory", {}) as ChatHistory,
    save: messages => { check(); return callWorker("assistantRemember", { messages }); },
    ask: (messages, mode, language) => integrations.chat(messages, mode, language),
    plan: async (query, modelAnswer) => {
      check();
      return await callWorker("assistantPlan", { query, modelAnswer }) as Plan;
    },
    editPreview: async (id, edit) => {
      check();
      return await callWorker("assistantEditPreview", { id, edit }) as EditPreview;
    },
    check,
  }, input.attachments);
}
const authKeys = new Set<Action>([
  "session",
  "login",
  "logout",
  "userList",
  "userCreate",
  "userSetPin",
  "userSetRole",
  "userSetActive",
  "userRemove",
  "userRecover",
  "protectionOff",
]);
/** Запись о событии входа в историю операций; сбой записи не мешает работе. */
function auditAuth(
  event: (typeof authEvents)[number],
  name: string,
  detail = "",
) {
  void callWorker("authAudit", { event, name, detail }).catch(() => undefined);
}
/**
 * Единый шлюз: каждое действие из окна проходит его перед выполнением. Пока защита выключена,
 * разрешено всё (как раньше); после включения без входа доступны только публичные действия, а
 * дальше — то, что разрешает роль. Служебные действия окну недоступны вовсе.
 */
function authorize(key: Action, input: unknown) {
  if ((internalActions as readonly string[]).includes(key))
    throw new Error("Недопустимая операция");
  assertLicensed(key, input);
  if (key === "manualOpen" || (publicActions as readonly string[]).includes(key)) return;
  if (!protectedOn) return;
  if (!current) throw new Error("Требуется вход в программу");
  const need = capabilityOf(key, input);
  if (!need || !can(current.role, need))
    throw new Error("Недостаточно прав для этого действия");
}
function authAction(key: Action, input: unknown) {
  switch (key) {
    case "session":
      return { protected: protectedOn, user: current };
    case "login": {
      const p = input as { name: string; pin: string };
      const result = users.login(p.name, p.pin);
      if (result.ok) {
        current = result.user;
        auditAuth("login", result.user.name);
      } else auditAuth("loginFailed", p.name, result.message);
      return result;
    }
    case "logout":
      if (current) auditAuth("logout", current.name);
      current = null;
      return null;
    case "userList":
      return users.list();
    case "userCreate": {
      const p = input as {
        name: string;
        role: SessionUser["role"];
        pin: string;
      };
      const result = users.create(p);
      auditAuth("userCreate", result.user.name, result.user.role);
      if (!protectedOn) {
        // Первый пользователь включает защиту и сразу входит: его не выбрасывает на экран входа.
        protectedOn = true;
        current = {
          id: result.user.id,
          name: result.user.name,
          role: result.user.role,
        };
        auditAuth("protectionOn", result.user.name);
      }
      return result;
    }
    case "userSetPin": {
      const p = input as { id: string; pin: string };
      const user = users.setPin(p.id, p.pin);
      auditAuth("userPin", user.name);
      return user;
    }
    case "userSetRole": {
      const p = input as { id: string; role: SessionUser["role"] };
      const user = users.setRole(p.id, p.role);
      if (current?.id === user.id) current = { ...current, role: user.role };
      auditAuth("userRole", user.name, user.role);
      return user;
    }
    case "userSetActive": {
      const p = input as { id: string; active: boolean };
      const user = users.setActive(p.id, p.active);
      if (!p.active && current?.id === user.id) current = null;
      auditAuth("userActive", user.name, String(p.active));
      return user;
    }
    case "userRemove": {
      const p = input as { id: string };
      const user = users.find(p.id);
      users.remove(p.id);
      if (current?.id === p.id) current = null;
      auditAuth("userRemove", user?.name ?? "");
      return null;
    }
    case "userRecover": {
      const p = input as { code: string; pin: string };
      const result = users.recover(p.code, p.pin);
      current = result.user;
      auditAuth("recover", result.user.name);
      return result;
    }
    default: {
      // protectionOff
      const p = input as { pin: string };
      if (!current || !users.verify(current.id, p.pin))
        throw new Error("PIN не подходит");
      const name = current.name;
      users.disable();
      protectedOn = false;
      current = null;
      auditAuth("protectionOff", name);
      return null;
    }
  }
}
const integrationKeys = new Set<Action>([
  "integrationModels", "integrationUsage",
  "integrations",
  "integrationSave",
  "integrationSecretSet",
  "integrationSecretClear",
  "integrationTest",
]);
/** События автоматизации: окно обновляет списки, а свёрнутому окну уведомление показывает система. */
function forwardEvent(event: AutomationEvent) {
  // Пока программа заблокирована, содержимое уведомлений никому не показывается.
  const locked = protectedOn && !current;
  if (win && !win.isDestroyed() && !locked)
    win.webContents.send("storeflow:event", event);
  if (
    event.type === "notify" &&
    win &&
    !win.isDestroyed() &&
    !win.isFocused() &&
    Notification.isSupported()
  ) {
    const toast = new Notification(
      locked
        ? { title: brand.name, body: "Есть новое уведомление" }
        : { title: event.title, body: event.body },
    );
    toast.on("click", () => {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    });
    toast.show();
  }
}
if (process.argv.includes("--remove-background-task")) {
  void app
    .whenReady()
    .then(async () => {
      const settings = new BackgroundSettings(
        app.getPath("userData"),
        process.execPath,
        true,
      );
      await settings.set(false);
      app.exit(0);
    })
    .catch(() => app.exit(1));
} else if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", (_event, args) => {
    if (
      args.includes("--background") ||
      args.includes("--headless") ||
      args.includes("--background-worker")
    )
      return;
    void revealUI().catch((e) => logError("window", String(e)));
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app
    .whenReady()
    .then(async () => {
      Menu.setApplicationMenu(null);
      backgroundSettings = new BackgroundSettings(
        app.getPath("userData"),
        process.execPath,
        app.isPackaged &&
          !process.env.PORTABLE_EXECUTABLE_FILE &&
          fs.existsSync(
            path.join(
              path.dirname(process.execPath),
              "Uninstall " + brand.fullName + ".exe",
            ),
          ),
      );
      const url = pathToFileURL(path.join(here, "../renderer/index.html")).href;
      // Внешние сервисы: токены шифруются средствами Windows (DPAPI); запросы идут через сетевой
      // стек Chromium (системный прокси, хранилище сертификатов). В автотестах адрес Telegram
      // можно подменить на локальный сервер, но только вместе с отдельным каталогом данных.
      const testMode =
        (!app.isPackaged || process.argv.includes("--verify")) &&
        Boolean(process.env.STOREFLOW_TEST_DATA);
      const activationConfig = JSON.parse(fs.readFileSync(path.join(app.getAppPath(), "assets", "activation-public-key.json"), "utf8")) as { publicKey: string; serverUrl?: string; edition?: string; verificationRoot?: string };
      // A separate, visibly marked verification artifact may embed its own fixed anchor root.
      // Production packages never relocate access state through --verify or STOREFLOW_TEST_DATA.
      const verificationRoot = activationConfig.edition === "verification" && activationConfig.verificationRoot;
      licenseFiles = verificationRoot
        ? [path.join(verificationRoot, createHash("sha256").update(app.getPath("userData")).digest("hex"), "a.json"), path.join(verificationRoot, createHash("sha256").update(app.getPath("userData")).digest("hex"), "b.json")]
        : (!app.isPackaged && testMode) || smoke
        ? [path.join(app.getPath("userData"), "access-primary.json"), path.join(app.getPath("userData"), "access-mirror.json")]
        : [path.join(app.getPath("appData"), "StoreFlowAccess", "access.json"), path.join(process.env.LOCALAPPDATA || app.getPath("appData"), "StoreFlowAccess", "access.json")];
      licensePublicKey = activationConfig.publicKey;
      licenseServerUrl = activationConfig.serverUrl ?? "";
      connectorStore = new ConnectorStore(path.join(app.getPath("userData"), "connectors.json"), {
        available: () => safeStorage.isEncryptionAvailable(), encrypt: value => safeStorage.encryptString(value), decrypt: value => safeStorage.decryptString(value),
      });
      connectorHub = new ConnectorHub(connectorStore, (target, init) => { assertLicensed("externalRequest"); return net.fetch(target, init); });
      updates = new Updates(path.join(app.getPath("userData"), "updates"), brand.version, redirectingFetch, installerSignature);
      const integrationStore = new IntegrationStore(
        path.join(app.getPath("userData"), "integrations.json"),
        {
          available: () => safeStorage.isEncryptionAvailable(),
          encrypt: (text) => safeStorage.encryptString(text),
          decrypt: (data) => safeStorage.decryptString(data),
        },
      );
      integrations = new Integrations(
        integrationStore,
        (target, init) => { assertLicensed("externalRequest"); return net.fetch(target, init); },
        {
          telegramBase: testMode
            ? process.env.STOREFLOW_TELEGRAM_API
            : undefined,
        },
      );
      users = new UserStore(path.join(app.getPath("userData"), "users.json"));
      connections = new Connections(
        new ConnectionStore(
          path.join(app.getPath("userData"), "connections.json"),
          {
            available: () => safeStorage.isEncryptionAvailable(),
            encrypt: (text) => safeStorage.encryptString(text),
            decrypt: (bytes) => safeStorage.decryptString(bytes),
          },
        ),
        (target, init) => { assertLicensed("externalRequest"); return redirectingFetch(target, init); },
        async (url) => {
          await shell.openExternal(url);
        },
        // Настройки CSV (разделитель, кодировка, BOM) лежат в базе рабочего потока, а таблицу из облака на диск пишет
        // main: параметры запрашиваются служебным действием (окну оно недоступно) один раз на загрузку и проверяются.
        async (extension) =>
          parseTextWriteOptions(
            await callWorker("textWriteOptions", { extension }),
          ),
      );
      syncProfiles = new SyncProfiles(app.getPath("userData"), connections);
      protectedOn = users.protected;
      worker = new Worker(path.join(here, "core/worker.js"), {
        workerData: { directory: app.getPath("userData"), license: { files: licenseFiles, publicKey: licensePublicKey, serverUrl: activationConfig.serverUrl, start: !headlessMode && !smoke, verification: Boolean(verificationRoot) } },
        // Ускоренный опрос автоматизации — только в режиме проверки, как и подмена каталога данных:
        // в обычной работе переменные окружения не меняют периоды.
        env: testMode
          ? process.env
          : {
              ...process.env,
              STOREFLOW_TEST_DATA: "",
              STOREFLOW_TEST_FAST_POLL: "",
            },
      });
      publishWorkflowAuthority();
      worker.on(
        "message",
        (message: {
          id: number;
          data: unknown;
          error?: string;
          progress?: Progress;
          event?: AutomationEvent;
          host?: HostRequest;
          shutdownReady?: boolean;
        }) => {
          if (message.shutdownReady) {
            drained?.();
            return;
          }
          if (message.event) {
            forwardEvent(message.event);
            return;
          }
          if (message.host) {
            void hostRequest(message.host);
            return;
          }
          if (message.progress) {
            if (win && !win.isDestroyed())
              win.webContents.send("storeflow:progress", message.progress);
            return;
          }
          const p = pending.get(message.id);
          if (!p) return;
          pending.delete(message.id);
          if (message.error) p.reject(new Error(message.error));
          else p.resolve(message.data);
        },
      );
      worker.on("error", (e) => {
        startupFailureShown = true;
        for (const p of pending.values()) p.reject(e);
        pending.clear();
        logError("worker", e.message);
        if (!backgroundMode) {
          dialog.showErrorBox(
            brand.name,
            humanizeStartupError(e.message, app.getPath("userData")) ??
              "Ошибка базы данных: " + e.message,
          );
          // Без рабочего потока программа ничего не может: после окна ошибки она закрывается, а не остаётся окном
          // с технической надписью, которое ещё полминуты держит процесс и мешает запустить программу снова.
          app.exit(1);
        }
      });
      worker.on("exit", (code) => {
        if (quitting || quitReady) return;
        workerFailed = true;
        for (const p of pending.values())
          p.reject(
            new Error("Рабочий процесс остановлен. Перезапустите StoreFlow."),
          );
        pending.clear();
        logError("worker.exit", `Unexpected worker exit ${code}`);
        if (backgroundMode) app.exit(1);
      });
      telegramCommands = new TelegramCommands(
        app.getPath("userData"),
        integrationStore,
        (target, init) => { assertLicensed("externalRequest"); return net.fetch(target, init); },
        async (command) => String(await callWorker("telegramRead", command)),
        (message) => logError("telegram.commands", message),
        testMode ? process.env.STOREFLOW_TELEGRAM_API : undefined,
      );
      await callWorker("licenseStatus");
      if (new Licensing({ files: licenseFiles, publicKey: licensePublicKey, serverUrl: licenseServerUrl, readOnly: true }).status().writable) telegramCommands.start();
      if (backgroundMode)
        logError(
          "background.start",
          "Background workflows, backups and command polling started without loading the renderer",
        );
      session.defaultSession.setPermissionRequestHandler(
        (_wc, _permission, callback) => callback(false),
      );
      session.defaultSession.setPermissionCheckHandler(() => false);
      if (!headlessMode) ensureWindow();
      const handleCall = async (
        event: Electron.IpcMainInvokeEvent,
        action: unknown,
        input: unknown,
      ) => {
          if (
            !win ||
            event.sender !== win.webContents ||
            event.senderFrame !== win.webContents.mainFrame ||
            event.senderFrame.url !== url
          )
            throw new Error("Недопустимый источник запроса");
          if (typeof action !== "string" || !Object.hasOwn(actions, action))
            throw new Error("Неизвестная операция");
          if(quitting) throw new Error("Программа завершает работу: новые действия недоступны");
          const key = action as Action;
          // Права проверяются до разбора ввода: без входа или прав не раскрываются даже названия полей.
          authorize(key, input ?? {});
          const result = actions[key].safeParse(input ?? {});
          if (!result.success)
            // Свои проверки схем (например, сценариев) несут понятное сообщение; для остальных — имя поля.
            throw new Error(
              "Проверьте заполнение полей: " +
                [
                  ...new Set(
                    result.error.issues.map((i) =>
                      i.code === "custom" && i.message
                        ? i.message
                        : i.path.join("."),
                    ),
                  ),
                ].join(", "),
            );
          const parsed = result.data;
          if (Object.hasOwn(connectorActions, key)) {
            const epoch = authorityEpoch;
            const response = await connectorHub.handle(key as keyof typeof connectorActions, parsed);
            authorize(key, parsed);
            if (epoch !== authorityEpoch) throw new Error("Недостаточно прав для этого действия");
            return response;
          }
          if (key === "updateCheck") return updates.check();
          if (key === "updateDownload") return updates.download((parsed as { asset: number }).asset);
          if (key === "updateInstall") {
            let prepared = false;
            try {
            const epoch = authorityEpoch;
            const installer = await updates.installer((parsed as { download: string }).download);
            const answer = await dialog.showMessageBox(win, { type: "warning", title: "Установка обновления", buttons: ["Отмена", "Создать копию и установить"], defaultId: 0, cancelId: 0,
              message: `${installer.info.name}. Перед установкой сохраните открытые рабочие сеансы. ${installer.info.signature === "valid" ? "Цифровая подпись действительна." : "Издатель не подтверждён цифровой подписью. Продолжайте только если доверяете релизу."}` });
            if (answer.response !== 1) return null;
            authorize(key, parsed); if (epoch !== authorityEpoch) throw new Error("Недостаточно прав для этого действия");
            const copy = await callWorker("backupCenterCreate", { includeFiles: false });
            if (!copy) throw new Error("Не удалось создать проверенную копию: установка отменена");
            if (!await prepareUIQuit()) return null;
            prepared = true;
            authorize(key, parsed); if (epoch !== authorityEpoch) throw new Error("Недостаточно прав для этого действия");
            const verified = await updates.installer((parsed as { download: string }).download);
            const error = await shell.openPath(verified.file);
            if (error) throw new Error("Не удалось запустить установщик. Проверенная резервная копия сохранена.");
            uiQuitApproved = true; setImmediate(() => app.quit()); return { launched: true };
            } catch (error) {
              // A failed installer must return the still-running window to an editable state.
              if (prepared && preparedCloseToken && !win.isDestroyed()) win.webContents.send("storeflow:resumeClose", preparedCloseToken);
              preparedCloseToken = undefined;
              throw error;
            }
          }
          if (key === "diagnosticsExport") {
            const epoch = authorityEpoch;
            const [database, license, backups] = await Promise.all([callWorker("dbInfo"), callWorker("licenseStatus"), callWorker("backupCenterList")]);
            const report = diagnosticReport({ version: brand.version, platform: process.platform, arch: process.arch,
              database: database as DbInfo, license: license as LicenseStatus, integrations: integrations.list(),
              connectorIds: connectorStore.list().items.filter(item => item.enabled).map(item => item.id), backups: (backups as { items: unknown[] }).items.length });
            const saved = await dialog.showSaveDialog(win, { defaultPath: "StoreFlow-diagnostics.json", filters: [{ name: "JSON", extensions: ["json"] }] });
            if (saved.canceled || !saved.filePath) return null;
            authorize(key, parsed); if (epoch !== authorityEpoch) throw new Error("Недостаточно прав для этого действия");
            await saveDiagnosticReport(saved.filePath, app.getPath("userData"), report); return { saved: true };
          }
          if (key === "manualOpen") {
            // В разработке appPath — корень проекта; в поставке HTML лежит рядом с EXE, за пределами ASAR.
            const base = app.isPackaged ? path.dirname(path.dirname(app.getAppPath())) : app.getAppPath();
            const failure = await shell.openPath(path.join(base, "docs", "USER_MANUAL_RU.html"));
            if (failure) throw new Error("Не удалось открыть автономную справку. Откройте раздел «Справка» в программе.");
            return null;
          }
          if (key === "assistantStatus") {
            const info = integrations.list().items.find(i => i.id === "llm")!;
            const cfg = info.config as { baseUrl: string; model: string };
            const loopback = cfg.baseUrl && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(cfg.baseUrl).hostname);
            return { ready: Boolean(info.enabled && cfg.baseUrl && cfg.model && (info.secret || loopback)), model: cfg.model };
          }
          if (["demo", "demoReset", "restore", "assistantHistoryClear"].includes(key)) assistantEpoch++;
          if (key === "assistantChat")
            return chatWithModel(parsed as Parameters<typeof chatWithModel>[0]);
          if (key === "backgroundStatus") return backgroundSettings.status();
          if (key === "backgroundSet")
            return backgroundSettings.set(
              (parsed as { enabled: boolean }).enabled,
            );
          if (key === "backgroundQuit") {
            setImmediate(() => app.quit());
            return null;
          }
          if (key.startsWith("connection"))
            return connectionAction(key, parsed);
          if (authKeys.has(key)) {
            const result=authAction(key, parsed);
            if(key!=="session" && key!=="userList") {
              authorityEpoch++;
              publishWorkflowAuthority();
            }
            return result;
          }
          if (
            key === "assistantPlan" &&
            (parsed as { useModel: boolean }).useModel
          )
            return planWithModel(parsed as { query: string });
          if (integrationKeys.has(key)) {
            try {
              return await integrationAction(key, parsed);
            } catch (e) {
              throw new Error(
                e instanceof Error ? e.message : "Ошибка операции",
              );
            }
          }
          let file: string | undefined;
          if (key === "assistantCopy") {
            clipboard.writeText((parsed as { text: string }).text);
            return { copied: true };
          }
          if (key === "excelFormulaCopy") {
            await clipboard.writeText((parsed as { prompt: string }).prompt);
            return { copied: true };
          }
          if (key === "excelFormulaProviderOpen") {
            const provider = (parsed as { provider: FormulaProvider }).provider;
            await shell.openExternal(formulaProviders[provider].url);
            return { opened: true, provider };
          }
          let secondary: string | undefined;
          if (
            key === "excelOpen" ||
            key === "restore" ||
            (key === "excelCombine" && !(parsed as { secondToken?: string }).secondToken)
          ) {
            const result = await dialog.showOpenDialog(win, {
              properties: ["openFile"],
              filters:
                key === "restore"
                  ? [{ name: "SQLite", extensions: ["sqlite"] }]
                  : tableOpenFilters,
            });
            if (result.canceled) return null;
            if (key === "excelCombine") secondary = result.filePaths[0];
            else file = result.filePaths[0];
            if (key === "restore") {
              const confirmation = await dialog.showMessageBox(win, {
                type: "warning",
                buttons: ["Отмена", "Восстановить"],
                defaultId: 0,
                cancelId: 0,
                title: "Восстановление базы",
                message:
                  "Текущая база будет заменена. Перед восстановлением будет создана безопасная копия.",
              });
              if (confirmation.response !== 1) return null;
            }
          }
          if (
            key === "backup" ||
            key === "export" ||
            key === "excelSave" ||
            key === "excelExport" ||
            (key === "excelCombine" && !(parsed as { preview?: boolean }).preview)
          ) {
            const result = await dialog.showSaveDialog(win, {
              defaultPath:
                key === "backup"
                  ? "StoreFlow-backup.sqlite"
                  : "StoreFlow-report.xlsx",
              filters:
                key === "backup"
                  ? [{ name: "SQLite", extensions: ["sqlite"] }]
                  : tableSaveFilters,
            });
            if (result.canceled) return null;
            file = result.filePath;
            if (
              key === "backup" &&
              file &&
              path.resolve(file) ===
                path.join(app.getPath("userData"), "storeflow.sqlite")
            )
              throw new Error("Нельзя перезаписать рабочую базу");
          }
          // Печатная форма в PDF: страницу строит worker, а печатает Chromium в main.
          if (key === "docPdf") {
            try {
              return await exportPdf(parsed);
            } catch (e) {
              const message =
                e instanceof Error ? e.message : "Ошибка операции";
              logError(key, message);
              throw new Error(message);
            }
          }
          // Перетащенный файл: путь проверяется (локальный файл поддерживаемого типа).
          if (key === "excelOpenPath")
            file = await validateDroppedPath((parsed as { path: string }).path);
          // Действия новых модулей: диалоги описаны декларативно (shared/dialogs.ts).
          let files: string[] | undefined;
          // Перетащенные в чат файлы: каждый путь проверяется так же, как для раздела Excel.
          if (key === "assistantAttachPath")
            files = await Promise.all(
              (parsed as { paths: string[] }).paths.map((p) =>
                validateDroppedPath(p, attachmentExtensions),
              ),
            );
          const spec = specFor(key, parsed);
          if (spec) {
            if (spec.confirm) {
              const answer = await dialog.showMessageBox(win, {
                type: "warning",
                buttons: ["Отмена", spec.confirm.button],
                defaultId: 0,
                cancelId: 0,
                title: spec.confirm.title ?? brand.name,
                message: spec.confirm.message,
              });
              if (answer.response !== 1) return null;
            }
            if (spec.open) {
              const picked = await dialog.showOpenDialog(win, {
                title: key==="workflowRunFile"?workflowTradeText[closeLanguage].wfTradeTest:spec.open.title,
                properties: spec.open.directory
                  ? ["openDirectory", "createDirectory"]
                  : spec.open.multi
                    ? ["openFile", "multiSelections"]
                    : ["openFile"],
                filters: spec.open.filters,
              });
              if (picked.canceled || !picked.filePaths.length) return null;
              files = picked.filePaths;
              file = picked.filePaths[0];
            }
            if (spec.save) {
              const saved = await dialog.showSaveDialog(win, {
                title: spec.save.title,
                defaultPath: spec.save.defaultName,
                filters: spec.save.filters,
              });
              if (saved.canceled || !saved.filePath) return null;
              file = saved.filePath;
            }
          }
          try {
            // A dialog is asynchronous: recheck the current session before dispatch.
            authorize(key, parsed);
            const callerCapabilities = protectedOn
              ? current
                ? roleCapabilities[current.role]
                : []
              : roleCapabilities.owner;
            const epoch=authorityEpoch;
            const response=await callWorker(
              key,
              parsed,
              file,
              secondary,
              files,
              callerCapabilities,
            );
            if (key === "licenseActivate" || key === "licenseActivateOnline" || key === "licenseRefresh") telegramCommands?.start();
            if(key.startsWith("assistantEdit")||key.startsWith("tradeRecovery")||key.startsWith("tradeTransfer")||key.startsWith("bulkTransfer")||key==="tradeDemand"||key==="tradeSessionCompare"||(key==="tradeExport"&&(parsed as {kind?:string}).kind==="demand")||key.startsWith("workflow")||key==="notifications"||key==="notificationsRead") { authorize(key,parsed); if(epoch!==authorityEpoch) throw new Error("Недостаточно прав для этого действия"); }
            const language=key==="settings"?(parsed as {language:string}).language:key==="snapshot"?(response as {settings?:Record<string,string>})?.settings?.language:undefined;
            if(language==="ru" || language==="uk" || language==="en") closeLanguage=language;
            return response;
          } catch (e) {
            const message = e instanceof Error ? e.message : "Ошибка операции";
            logError(key, message);
            throw new Error(humanizeDbError(message) ?? message);
          }
      };
      // Действия, которые main выполняет сам (PDF, диагностика, облако), сообщают об отказе диска так же понятно, как worker.
      ipcMain.handle(
        "storeflow:call",
        async (event, action: unknown, input: unknown) => {
          try {
            return await handleCall(event, action, input);
          } catch (e) {
            const message = e instanceof Error ? e.message : String(e);
            const readable = humanizeDbError(message);
            if (!readable) throw e;
            logError(String(action), message);
            throw new Error(readable);
          }
        },
      );
      if (!backgroundMode) await win.loadURL(url);
      if (smoke) {
        await callWorker("snapshot", {});
        await new Promise((resolve) => setTimeout(resolve, 1200));
        const pic = await win.webContents.capturePage();
        const output = path.join(app.getPath("userData"), "smoke.png");
        fs.writeFileSync(output, pic.toPNG());
        fs.writeFileSync(
          path.join(app.getPath("userData"), "smoke.json"),
          JSON.stringify({
            ok: true,
            runId: process.env.STOREFLOW_SMOKE_RUN_ID ?? "",
            platform: process.platform,
            versions: process.versions,
            screenshot: output,
          }),
        );
        console.log("STOREFLOW_SMOKE " + output);
        app.quit();
      } else {
        const backupFailed = (e: unknown) =>
          logError("backup.auto", e instanceof Error ? e.message : String(e));
        void callWorker("auto").catch(backupFailed);
        const timer = setInterval(
          () => {
            void callWorker("auto").catch(backupFailed);
          },
          60 * 60 * 1000,
        );
        timer.unref();
      }
    })
    .catch((e) => {
      if (startupFailureShown) return;
      // Текст ошибки без «Error: » от String(e): окно ОС читает пользователь, а не журнал.
      dialog.showErrorBox(brand.name, e instanceof Error ? e.message : String(e));
      app.exit(1);
    });
}
app.on("window-all-closed", () => {
  if (!backgroundMode && !backgroundSettings?.enabled) app.quit();
});
app.on("before-quit", (event) => {
  if(!uiQuitApproved && !quitReady && !workerFailed) {
    event.preventDefault();
    if(preparingQuit) return;
    preparingQuit=true;
    void prepareUIQuit().then(ok=>{preparingQuit=false;if(ok){uiQuitApproved=true;app.quit();}}).catch(()=>{preparingQuit=false;});
    return;
  }
  telegramCommands?.stop();
  // Остановившийся рабочий поток не ответит на «shutdown»: ждать его 30 секунд незачем.
  if (quitReady || !worker || workerFailed) return;
  event.preventDefault();
  if (quitting) return;
  quitting = true;
  const waiting = new Promise<void>((resolve) => {
    drained = resolve;
  });
  worker.postMessage({ shutdown: true });
  const timer = setTimeout(() => drained?.(), 30000);
  void waiting.finally(async () => {
    clearTimeout(timer);
    await worker.terminate();
    quitReady = true;
    app.quit();
  });
});
