import { parentPort, workerData } from "node:worker_threads";
import { Service } from "./service.js";
import { POLL_MS } from "./workflow/timing.js";
import type { Action } from "../shared/contracts.js";
import type { SendResult } from "../shared/integrations.js";
import type { Capability } from "../shared/permissions.js";

const port = parentPort!;
const service = new Service(workerData.directory);
service.excel.progress = (phase, completed, total) =>
  port.postMessage({ progress: { phase, completed, total } });

// Все действия — и пользователя, и автоматизации — выполняются по одному, в порядке получения.
let queue: Promise<unknown> = Promise.resolve();
function exec<T>(fn: () => Promise<T> | T): Promise<T> {
  const result = queue.then(fn);
  // Ошибка одного действия не должна останавливать очередь.
  queue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

// Запросы к main: печать в PDF выполняет Chromium, а токены внешних сервисов есть только у main.
let hostId = 0;
const hostPending = new Map<
  number,
  { resolve: (value?: unknown) => void; reject: (e: Error) => void }
>();
const hostCall = <T>(payload: Record<string, unknown>) =>
  new Promise<T>((resolve, reject) => {
    const id = ++hostId;
    hostPending.set(id, {
      resolve: resolve as (value?: unknown) => void,
      reject,
    });
    port.postMessage({ host: { id, ...payload } });
  });
service.host = {
  sync: (profile) => hostCall({ op: "sync", profile }),
  exec,
  event: (event) => port.postMessage({ event }),
  pdf: (html, file) => hostCall<void>({ op: "pdf", html, file }),
  send: (channel, message) =>
    hostCall<SendResult>({ op: "send", channel, message }),
  // Без ответа: сбой внешнего сервиса не должен задерживать автоматизацию.
  mirror: (message) =>
    port.postMessage({ host: { id: 0, op: "mirror", message } }),
};

// Автоматизация: регулярно (раз в 15 секунд) проверяются расписания, папки и очередь запусков.
const pollTimer = setInterval(() => {
  try {
    service.workflow.tick();
  } catch (e) {
    console.error("Автоматизация:", e);
  }
}, POLL_MS).unref();

type Request = {
  id: number;
  action: Action | "auto";
  input: unknown;
  file?: string;
  secondary?: string;
  files?: string[];
  callerCapabilities?: readonly Capability[];
};
port.on(
  "message",
  (
    message:
      | Request
      | { shutdown: true }
      | { hostResult: { id: number; error?: string; result?: unknown } },
  ) => {
    if ("shutdown" in message) {
      clearInterval(pollTimer);
      service.workflow.dispose();
      service.excel.cancelled = true;
      void service.workflow
        .settle()
        .then(() => queue)
        .then(() => {
          service.db.close();
          port.postMessage({ shutdownReady: true });
        })
        .catch((e) => {
          console.error("Shutdown:", e);
          port.postMessage({ shutdownReady: true });
        });
      return;
    }
    if ("hostResult" in message) {
      const waiting = hostPending.get(message.hostResult.id);
      hostPending.delete(message.hostResult.id);
      if (message.hostResult.error)
        waiting?.reject(new Error(message.hostResult.error));
      else waiting?.resolve(message.hostResult.result);
      return;
    }
    if (message.action === "cancel") {
      service.excel.cancelled = true;
      port.postMessage({ id: message.id, data: null });
      return;
    }
    void exec(async () => {
      try {
        service.excel.progress = (phase, completed, total) =>
          port.postMessage({ progress: { phase, completed, total } });
        const data =
          message.action === "auto"
            ? await service.automaticBackup()
            : await service.execute(
                message.action,
                message.input,
                message.file,
                message.secondary,
                message.files,
                message.callerCapabilities,
              );
        port.postMessage({ id: message.id, data });
      } catch (e) {
        port.postMessage({
          id: message.id,
          error: e instanceof Error ? e.message : "Ошибка операции",
        });
      }
    });
  },
);
