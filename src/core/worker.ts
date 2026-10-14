import { parentPort, workerData } from "node:worker_threads";
import { Service } from "./service.js";
import { POLL_MS } from "./workflow/timing.js";
import type { Action } from "../shared/contracts.js";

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

// Запросы к main: печать страницы в PDF выполняет Chromium, которого в worker нет.
let hostId = 0;
const hostPending = new Map<
  number,
  { resolve: () => void; reject: (e: Error) => void }
>();
service.host = {
  exec,
  event: (event) => port.postMessage({ event }),
  pdf: (html, file) =>
    new Promise<void>((resolve, reject) => {
      const id = ++hostId;
      hostPending.set(id, { resolve, reject });
      port.postMessage({ host: { id, op: "pdf", html, file } });
    }),
};

// Автоматизация: регулярно (раз в 15 секунд) проверяются расписания, папки и очередь запусков.
setInterval(() => {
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
};
port.on(
  "message",
  (message: Request | { hostResult: { id: number; error?: string } }) => {
    if ("hostResult" in message) {
      const waiting = hostPending.get(message.hostResult.id);
      hostPending.delete(message.hostResult.id);
      if (message.hostResult.error)
        waiting?.reject(new Error(message.hostResult.error));
      else waiting?.resolve();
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
