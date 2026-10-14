import {
  createContext,
  useContext,
  useEffect,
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
};
export const Context = createContext<UIContext | null>(null);
export function useUI() {
  const ctx = useContext(Context);
  if (!ctx) throw new Error("Missing UI context");
  return ctx;
}
export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {isValidElement(children)
        ? cloneElement(children as ReactElement<{ "aria-label"?: string }>, {
            "aria-label": label,
          })
        : children}
    </label>
  );
}
export function Modal({
  title,
  children,
  close,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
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
        close();
      }}
      aria-label={title}
    >
      <div className="modal-head">
        <h2>{title}</h2>
        <button type="button" onClick={close} aria-label="×">
          ×
        </button>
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
/** С такого числа строк таблица рисует только видимое окно: тысячи строк не раздувают страницу. */
export const VIRTUAL_FROM = 150;
const OVERSCAN = 12;
const VIEW_HEIGHT = 560;

type TableProps = { headers: string[]; rows: ReactNode[][] };
export function Table(props: TableProps) {
  return props.rows.length >= VIRTUAL_FROM ? (
    <VirtualTable key={props.headers.join("|")} {...props} />
  ) : (
    <PlainTable {...props} />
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

function PlainTable({ headers, rows }: TableProps) {
  return (
    <div className="table-wrap">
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
