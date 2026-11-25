import { useCallback, useEffect, useRef, useState } from "react";
import type { Action } from "../shared/contracts";
import { errorText, useUI } from "./ui";

type QueryCall = <T>(action: Action, input: unknown) => Promise<T>;
const read: QueryCall = (action, input) => window.storeflow.call(action, input);
export type QueryState<T> = { data: T | null; loading: boolean; error: string; retry: () => void };

function useReadQuery<T>(action: Action, input: object, deps: unknown[], enabled: boolean, perform: QueryCall): QueryState<T> {
  const { data, period, session } = useUI();
  const owner = data;
  const key = JSON.stringify({ action, input: { ...period, ...input }, scope: [data.demo,session.protected,session.user?.id,session.user?.role] });
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; owner: typeof owner; attempt: number; value: T | null; error: string } | null>(null);
  const call = useRef(perform);
  call.current = perform;
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const timer = setTimeout(() => {
      const request = JSON.parse(key) as { action: Action; input: object };
      void call.current<T>(request.action, request.input)
        .then(value => { if (live) setResult({ key, owner, attempt, value, error: "" }); })
        .catch(error => { if (live) setResult({ key, owner, attempt, value: null, error: errorText(error) }); });
    }, 200);
    return () => { live = false; clearTimeout(timer); };
  }, [owner, key, attempt, enabled, ...deps]);
  const current = enabled && result?.key === key && result.owner === owner && result.attempt === attempt ? result : null;
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  return { data: current?.value ?? null, loading: enabled && !current, error: current?.error ?? "", retry };
}

/** Фоновое чтение со своим статусом и повтором; не блокирует остальные команды окна. */
export function useQueryState<T>(action: Action, input: object, deps: unknown[] = [], enabled = true): QueryState<T> {
  return useReadQuery<T>(action, input, deps, enabled, read);
}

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
  const { act } = useUI();
  return useReadQuery<T>(action, input, deps, true, act).data;
}
