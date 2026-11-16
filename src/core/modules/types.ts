import type { z } from "zod";
import type { actions, Action } from "../../shared/contracts.js";
import type { Service } from "../service.js";
import type { Capability } from "../../shared/permissions.js";

/** Файлы, выбранные пользователем в системных диалогах main (renderer пути не передаёт). */
export type Ctx = {
  /** Путь сохранения или единственный открытый файл. */
  file?: string;
  /** Второй файл (например, при сравнении). */
  secondary?: string;
  /** Все выбранные файлы при множественном выборе. */
  files?: string[];
  /** Trusted main-to-worker authority; never taken from renderer input. */
  callerCapabilities?: readonly Capability[];
  /** Authenticated principal supplied by main, never renderer input. */
  callerPrincipal?: string;
  authorityEpoch?: number;
};

/** Обработчик получает уже проверенный (Zod) ввод своего действия. */
export type Handlers = {
  [K in Action]?: (
    svc: Service,
    input: z.output<(typeof actions)[K]>,
    ctx: Ctx,
  ) => unknown | Promise<unknown>;
};
