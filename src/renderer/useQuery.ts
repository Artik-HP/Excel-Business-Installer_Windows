import { useEffect, useState } from "react";
import type { Action } from "../shared/contracts";
import { useUI } from "./ui";

const swallow = () => {};

/**
 * Запрос аналитики: подставляет выбранный период и перезапускается при смене периода,
 * параметров и данных приложения. Частые изменения полей (даты, пороги) склеиваются
 * в один запрос задержкой 200 мс; устаревший ответ отбрасывается.
 */
export function useQuery<T>(
  action: Action,
  input: object,
  deps: unknown[] = [],
): T | null {
  const { act, data, period } = useUI();
  const [result, setResult] = useState<T | null>(null);
  useEffect(() => {
    let live = true;
    setResult(null);
    const timer = setTimeout(() => {
      void act<T>(action, { ...period, ...input })
        .then((r) => live && setResult(r))
        .catch(swallow);
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // period передаётся примитивами: объект пересоздаётся при каждом рендере.
  }, [data, period.store, period.from, period.to, ...deps]);
  return result;
}
