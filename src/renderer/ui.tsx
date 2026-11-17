import { HelpButton } from "./HoverHelp";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  cloneElement,
  isValidElement,
  type ReactNode,
  type ReactElement,
} from "react";
import type { Snapshot, Action } from "../shared/contracts";
import type { AutomationStatus } from "../shared/workflow";
import type { SessionInfo } from "../shared/auth";
import type { Key } from "./i18n";
import { stripIpcErrorPrefix } from "../shared/ipc-error";
import { localizeError, type ErrorLanguage } from "../shared/error-i18n";
import { FieldHint, HelpTooltip, useGuidance } from "./guidance";
import { fieldTopics, helpTopics, type HelpId } from "./guidance-data";
/** Язык, на котором окно показывает сообщения ядра (их создаёт ядро по-русски). Задаёт App при смене языка интерфейса. */
let errorLanguage: ErrorLanguage = "ru";
export const setErrorLanguage = (lang: ErrorLanguage) => {
  errorLanguage = lang;
};
/** Сообщение ядра, сохранённое в данных (журнал запусков, итог синхронизации), — на языке интерфейса. */
export const localizedMessage = (text: string): string => localizeError(text, errorLanguage);
/**
 * Текст ошибки для показа пользователю: без приставки Electron и без названия вида ошибки («Error: …»), которое
 * добавляет String(e), и на языке интерфейса (src/shared/error-catalog.ts).
 */
export const errorText = (e: unknown): string =>
  localizedMessage(stripIpcErrorPrefix(e instanceof Error ? e.message : String(e)));
export type UIContext = {
  data: Snapshot;
  t: (key: Key) => string;
  money: (v: number) => string;
  quantity: (v: number) => string;
  act: <T = unknown>(action: Action, input?: unknown) => Promise<T>;
  refresh: () => Promise<void>;
  busy: boolean;
  confirm: (message: string) => Promise<boolean>;
  /** Период и точка, выбранные вверху страницы (ISO-даты). */
  period: { store?: string; from?: string; to?: string };
  /** Растёт при любом изменении очереди, подтверждений и уведомлений автоматизации. */
  automationTick: number;
  /** Сообщить окну, что состояние автоматизации изменилось (обновить списки и значок). */
  automationChanged: () => void;
  /** Краткая сводка автоматизации для значка в меню и колокольчика; null — ещё не получена. */
  automation: AutomationStatus | null;
  /** Открыть раздел меню (например, по шагу плана помощника). */
  navigate: (section: Key) => void;
  /** Защита и вошедший пользователь (защита выключена — вход не нужен, разрешено всё). */
  session: SessionInfo;
  sessionChanged: (info: SessionInfo) => void;
  /** Заблокировать программу: потребуется новый вход. */
  lock: () => void;
  /** Сообщение, которое сейчас показывает баннер ошибки вверху страницы: страница не повторяет то же самое у себя. */
  bannerError: string;
};
export const Context = createContext<UIContext | null>(null);
export function useUI() {
  const ctx = useContext(Context);
  if (!ctx) throw new Error("Missing UI context");
  return ctx;
}
export function Field({
  label,
  hint,
  help,
  children,
}: {
  label: string;
  /** Пояснение под полем: зачем оно нужно. Связано с полем через aria-describedby. */
  hint?: string;
  help?: HelpId;
  children: ReactNode;
}) {
  const hintId = useId();
  const fieldId = useId();
  const ctx = useContext(Context);
  const guide = useGuidance();
  const topicId = help ?? (ctx ? Object.entries(fieldTopics).find(([key]) => {
    const translated = ctx.t(key as Key);
    return label === translated || label.startsWith(translated + ": ") || (label.startsWith(translated + " ") && /^\d+$/.test(label.slice(translated.length + 1)));
  })?.[1] : undefined);
  const entry = topicId ? helpTopics[topicId] : undefined;
  const text = hint ?? (guide?.lang === "ru" ? entry?.short : undefined);
  const showHint = text && (!guide || (guide.preferences.fieldHints && guide.preferences.mode === "simple"));
  type Control = { id?: string; type?: string; placeholder?: string; "aria-label"?: string; "aria-describedby"?: string };
  const control = isValidElement(children) ? children as ReactElement<Control> : null;
  const id = control?.props.id ?? fieldId;
  const editable = control && ["input", "textarea"].includes(String(control.type)) && !["checkbox", "radio", "file", "date", "datetime-local", "color", "range", "password"].includes(control.props.type ?? "text");
  const describedBy = [control?.props["aria-describedby"], showHint ? hintId : undefined].filter(Boolean).join(" ");
  return (
    <div className="field">
      <span className="field-caption"><label htmlFor={id}>{label}</label>{topicId && <HelpTooltip id={topicId} />}</span>
      {control
        ? cloneElement(control, { id, "aria-label": label, ...(describedBy ? { "aria-describedby": describedBy } : {}),
            ...(editable && !control.props.placeholder && guide?.lang === "ru" && entry?.placeholder ? { placeholder: entry.placeholder } : {}) })
        : children}
      {text && <FieldHint id={hintId}>{text}</FieldHint>}
    </div>
  );
}
export function Modal({
  title,
  children,
  close,
  closeDisabled = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  closeDisabled?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const old = document.activeElement;
    ref.current?.showModal();
    return () => {
      if (old instanceof HTMLElement) old.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if(!closeDisabled) close();
      }}
      aria-label={title}
    >
      <div className="modal-head">
        <h2>{title}</h2>
        <HelpButton data-help-disabled-reason={(closeDisabled) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="ui.001" type="button" onClick={close} aria-label="×" disabled={closeDisabled}>
          ×
        </HelpButton>
      </div>
      {children}
    </dialog>
  );
}
export function Empty() {
  const { t } = useUI();
  return (
    <div className="empty">
      <div className="empty-icon">↗</div>
      <h3>{t("empty")}</h3>
      <p>{t("emptyHint")}</p>
    </div>
  );
}
/**
 * Подпись под списком, выданным по пределу `limit`. Если строк ровно столько, сколько запрошено, остальные могут быть
 * скрыты, и список не должен выдавать себя за полный. `onMore` увеличивает предел («Показать ещё»); на `max` кнопка
 * отключена и назван предел, за которым список не растёт. Без `onMore` остаётся только подпись (журналы последних запусков).
 */
export function MoreRows({
  shown,
  limit,
  max,
  onMore,
  messages = { more: "moreMayBe", max: "moreMax" },
}: {
  shown: number;
  limit: number;
  max?: number;
  onMore?: () => void;
  messages?: { more: Key; max: Key };
}) {
  const { t } = useUI();
  if (shown < limit) return null;
  const atMax = max !== undefined && limit >= max;
  return (
    <div className="pagination">
      <span role="status">
        {t(messages.more).replace("{n}", String(shown))}
      </span>
      {onMore && (
        <HelpButton data-help-disabled-reason={atMax ? t(messages.max).replace("{n}", String(max)) : ""} data-help-id="ui.002" disabled={atMax} onClick={onMore}>
          {t("stMore")}
        </HelpButton>
      )}
      {atMax && (
        <span className="footnote" role="status">
          {t(messages.max).replace("{n}", String(max))}
        </span>
      )}
    </div>
  );
}
/** С такого числа строк таблица рисует только видимое окно: тысячи строк не раздувают страницу. */
export const VIRTUAL_FROM = 150;
const OVERSCAN = 12;
const VIEW_HEIGHT = 560;

type TableProps = { headers: string[]; rows: ReactNode[][] };
export function Table({ variableRowHeight = false, ...props }: TableProps & { variableRowHeight?: boolean }) {
  const long = props.rows.length >= VIRTUAL_FROM;
  return long && !variableRowHeight ? (
    <VirtualTable key={props.headers.join("|")} {...props} />
  ) : (
    <PlainTable {...props} bounded={long} />
  );
}

/**
 * Длинная таблица: в странице только строки в окне прокрутки и по запасу сверху и снизу, остальное —
 * пустые распорки. Ширина столбцов один раз снимается с первых строк и дальше не прыгает; текст,
 * не поместившийся в ячейку, обрезается с многоточием (полный текст — во всплывающей подсказке).
 */
function VirtualTable({ headers, rows }: TableProps) {
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [rowH, setRowH] = useState(40);
  const [widths, setWidths] = useState<number[] | null>(null);
  const first = Math.max(0, Math.floor(top / rowH) - OVERSCAN);
  const last = Math.min(
    rows.length,
    first + Math.ceil(VIEW_HEIGHT / rowH) + 2 * OVERSCAN,
  );
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || widths !== null) return;
    const row = el.querySelector("tbody tr:not([aria-hidden])");
    if (row) setRowH(Math.max(24, Math.round(row.getBoundingClientRect().height)));
    setWidths(
      Array.from(el.querySelectorAll("thead th")).map((th) =>
        Math.ceil(th.getBoundingClientRect().width),
      ),
    );
  }, [widths]);
  useEffect(() => {
    const reset = () => setWidths(null);
    window.addEventListener("resize", reset);
    return () => window.removeEventListener("resize", reset);
  }, []);
  const spacer = (height: number, key: string) =>
    height > 0 && (
      <tr key={key} aria-hidden="true" className="vt-spacer" style={{ height }}>
        <td colSpan={headers.length} />
      </tr>
    );
  return (
    <div
      className="table-wrap virtual"
      ref={box}
      tabIndex={0}
      style={{ maxHeight: VIEW_HEIGHT }}
      onScroll={(e) => {
        const next = e.currentTarget.scrollTop;
        setTop((prev) =>
          Math.floor(prev / rowH) === Math.floor(next / rowH) ? prev : next,
        );
      }}
    >
      <table
        aria-rowcount={rows.length + 1}
        style={
          widths
            ? {
                tableLayout: "fixed",
                width: widths.reduce((a, b) => a + b, 0),
              }
            : undefined
        }
      >
        {widths && (
          <colgroup>
            {widths.map((w, i) => (
              <col key={i} style={{ width: w }} />
            ))}
          </colgroup>
        )}
        <thead>
          <tr aria-rowindex={1}>
            {headers.map((h, i) => (
              <th key={i}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {spacer(first * rowH, "top")}
          {rows.slice(first, last).map((row, i) => (
            <tr key={first + i} aria-rowindex={first + i + 2}>
              {row.map((c, j) => (
                <td key={j} title={typeof c === "string" ? c : undefined}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
          {spacer((rows.length - last) * rowH, "bottom")}
        </tbody>
      </table>
    </div>
  );
}

function PlainTable({ headers, rows, bounded }: TableProps & { bounded: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [scrollable, setScrollable] = useState(false);
  useLayoutEffect(() => {
    const element = box.current;
    const table = element?.firstElementChild;
    if (!element || !table) return;
    const update = () => setScrollable(
      element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight,
    );
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    observer.observe(table);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      className="table-wrap"
      ref={box}
      tabIndex={scrollable ? 0 : undefined}
      style={bounded ? { maxHeight: VIEW_HEIGHT } : undefined}
    >
      <table>
        <thead>
          <tr>
            {headers.map((h, i) => (
              <th key={i}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((c, j) => (
                <td key={j}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <Empty />}
    </div>
  );
}
