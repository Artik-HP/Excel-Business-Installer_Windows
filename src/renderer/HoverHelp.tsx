import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useGuidance } from "./guidance-context";
import { helpLabels, helpTopics, type HelpId } from "./guidance-data";
import { controlHelp, HOVER_DELAY_MS, HOVER_LEAVE_MS } from "./hover-content";

/** Disabled native buttons keep their disabled semantics. Only their explanation can receive focus. */
export function explainDisabled(control: ReactNode, props: { disabled?: boolean; "aria-label"?: string }) {
  if (!props.disabled) return control;
  const attrs = props as typeof props & { "data-help-id"?: string; "data-help-key"?: string; "data-help-topic"?: string; "data-help-disabled-reason"?: string };
  return <span className="help-disabled-shell" tabIndex={0} data-help-id={attrs["data-help-id"]} data-help-key={attrs["data-help-key"]} data-help-topic={attrs["data-help-topic"]} data-help-disabled-reason={attrs["data-help-disabled-reason"]} data-help-disabled="true" aria-label={props["aria-label"] ? `Почему недоступно: ${props["aria-label"]}` : undefined}>{control}<DisabledReason reason={attrs["data-help-disabled-reason"]}/></span>;
}
function DisabledReason({reason}:{reason?:string}) {
  const guide=useGuidance();
  return guide && !guide.preferences.tooltips && reason ? <small className="help-disabled-reason" role="note">{reason}</small> : null;
}
export function HelpButton(props: ComponentProps<"button">) {
  return explainDisabled(<button {...props} />, props);
}
export function HelpSelect(props: ComponentProps<"select">) { return explainDisabled(<select {...props} />, props); }
type Popup = { anchor: HTMLElement; topic: HelpId; title: string; text: string; example?: string; warning?: string; disabled?: string };
const metricHelp: Record<string, string> = {
  revenue: "Выручка выбранного периода по проведённым продажам с учётом правил отчёта. Возвраты и скидки показываются в сводке по данным документов; это не остаток денег на банковском счёте.",
  profit: "Валовая прибыль — выручка минус исходная себестоимость проданного по проведённым документам. Это не чистая прибыль после всех хозяйственных расходов. Возвраты используют исходную себестоимость.",
  sales: "Число проведённых продаж за выбранный период. Это количество документов, а не единиц товара; средний чек считается отдельно.",
  inventory: "Стоимость текущих остатков в учёте. Она отличается от выручки и от потенциальной цены продажи. Малые остатки определяются по настроенным порогам карточек.",
};
const statusHelp: Record<string, string> = {
  queued: "Запуск стоит в очереди и ещё не выполняется. Он начнётся после предыдущих задач, когда наступит его время и будут доступны права и лицензия.",
  running: "Сценарий выполняет текущий шаг. Не выключайте компьютер во время записи; запрос отмены обрабатывается по правилам атомарных операций.",
  awaiting: "Запуск ожидает отдельного подтверждения опасного шага. Откройте подробности и проверьте параметры; до подтверждения этот шаг не выполняется.",
  done: "Запуск завершён. Фактические результаты и предупреждения смотрите в журнале; завершение сценария не означает, что каждая строка исходного файла была изменена.",
  failed: "Запуск завершился ошибкой. Откройте журнал, найдите первый отказ и проверьте, какие предыдущие шаги успели завершиться. Повторяйте только после устранения причины.",
  cancelled: "Действие или документ отменены по правилам соответствующего модуля. Проведённая история сохраняется; проверьте журнал и отдельные обратные операции.",
  issued: "Печатный документ выдан с номером и сохранён в журнале. Для исправления используйте предусмотренную отмену и новый документ; выдача формы не всегда является складской проводкой.",
  exact: "Строка прайса однозначно сопоставлена по правилам модуля. Перед применением всё равно проверьте цены, валюту и отмеченное решение.",
  skipped: "Шаг или запуск пропущен по условию сценария. Проверьте журнал: пропуск не означает ошибку и не подтверждает выполнение записи.",
  suggested: "Для строки прайса предложена подходящая карточка. Сверьте артикул, название и единицу, затем явно выберите решение перед применением.",
  review: "Строка прайса требует ручной проверки перед применением. Изучите причины и сопоставление; это не автоматическое разрешение обновить цену.",
  ambiguous: "Найдено несколько возможных соответствий строки прайса. Выберите реальную карточку вручную или исправьте идентификатор; неоднозначность не должна решаться случайно.",
  new: "В каталоге не найдено подтверждённое соответствие строки прайса. Создание новой карточки требует отдельного разрешения и проверки артикула.",
  error: "Строка прайса содержит установленную проверкой ошибку. Прочитайте причину, исправьте исходное значение или сопоставление и повторите анализ.",
  duplicate: "Идентификатор или строка прайса повторяются. Уточните, какая запись правильная; автоматическое применение дублей может быть заблокировано.",
  missing: "Позиция каталога отсутствует в выбранном прайсе по правилам сравнения. Это не доказательство отсутствия товара у поставщика; проверьте полноту файла и фильтры.",
  active: "Карточка разрешена для новых операций. Её активность не означает наличие товара на остатке — количество смотрите в выбранной точке.",
  archived: "Карточка убрана из активных операций, история сохранена. Для новых действий восстановите активность в карточке при наличии права.",
  low: "Текущий остаток находится ниже установленного порога карточки по правилам списка. Проверьте резервы, продажи и потребность в пополнении до закупки.",
};
export function HoverHelp() {
  const guide = useGuidance();
  const enabled = guide?.preferences.tooltips ?? true;
  const [current, setCurrent] = useState<Popup | null>(null);
  const popup = useRef<HTMLDivElement>(null), active = useRef<Popup | null>(null);
  const topic = useRef(guide?.topic); topic.current = guide?.topic;
  const suppressed = useRef<HTMLElement | null>(null);
  useEffect(() => { active.current = current; }, [current]);
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined, dismiss: ReturnType<typeof setTimeout> | undefined;
    let pending: Popup | null = null;
    const clear = () => { clearTimeout(timer); clearTimeout(dismiss); pending = null; };
    const close = () => { clear(); setCurrent(null); active.current = null; };
    const lang = guide?.lang ?? "ru";
    const resolve = (target: EventTarget | null) => {
      if (!(target instanceof Element) || target.closest(".help-tooltip")) return null;
      const anchor = target.closest<HTMLElement>("[data-help-id],[data-help-topic],[data-help-metric],[data-help-status]");
      if (!anchor || anchor === suppressed.current) return null;
      const explicit = anchor.dataset.helpTopic as HelpId | undefined;
      const entry = explicit && helpTopics[explicit];
      const metadata = anchor.dataset.helpId ? controlHelp(anchor.dataset.helpId, anchor.dataset.helpKey, anchor.dataset.helpSection, lang) : undefined;
      const metric = anchor.dataset.helpMetric, status = anchor.dataset.helpStatus;
      const statusTopic = anchor.dataset.helpStatusTopic;
      const passive = metric && metricHelp[metric] ? { topic: "report" as HelpId, title: "Расчёт показателя", text: metricHelp[metric] } : status && statusHelp[status] ? { topic: statusTopic && statusTopic in helpTopics ? statusTopic as HelpId : "automation" as HelpId, title: "Значение статуса", text: statusHelp[status] } : undefined;
      const summaryTopic = entry ?? (metadata && !metadata.authored && !anchor.matches("a, summary") ? helpTopics[metadata.topic] : undefined);
      const detail = passive ?? (summaryTopic ? {
        topic: explicit ?? metadata!.topic,
        title: metadata?.title ?? summaryTopic.title,
        text: summaryTopic.short,
      } : metadata);
      if (!detail) return null;
      const disabled = anchor.dataset.helpDisabled === "true" || (anchor instanceof HTMLButtonElement && anchor.disabled);
      return { anchor, topic: detail.topic, title: detail.title, text: detail.text, example: !passive && guide?.preferences.detailed ? summaryTopic?.example : undefined, warning: !passive ? summaryTopic?.warning : undefined, ...(disabled ? { disabled: anchor.dataset.helpDisabledReason || metadata?.disabled || "Действие отключено. Проверьте условия и права в текущей форме." } : {}) };
    };
    const show = (target: EventTarget | null, immediately = false) => {
      const next = resolve(target);
      if (!next) return;
      clear();
      if (active.current?.anchor === next.anchor) return;
      if (active.current) close();
      pending = next;
      const open = () => { if (pending !== next) return; pending = null; if (next.anchor.isConnected) { active.current = next; setCurrent(next); } };
      if (immediately) open(); else timer = setTimeout(open, HOVER_DELAY_MS);
    };
    const over = (e: PointerEvent) => {
      if (e.target instanceof Node && popup.current?.contains(e.target)) { clear(); return; }
      if (e.target instanceof Element && e.relatedTarget instanceof Node && e.target.closest("[data-help-id],[data-help-topic]")?.contains(e.relatedTarget)) return;
      suppressed.current = null; show(e.target);
    };
    const out = (e: PointerEvent) => {
      const shown = pending ?? active.current;
      if (!shown || !(e.target instanceof Node) || (!shown.anchor.contains(e.target) && !popup.current?.contains(e.target))) return;
      const to = e.relatedTarget;
      if (to instanceof Node && (popup.current?.contains(to) || shown.anchor.contains(to))) return;
      if (document.activeElement && shown.anchor.contains(document.activeElement)) return;
      clearTimeout(timer); clearTimeout(dismiss);
      pending = null;
      dismiss = setTimeout(close, HOVER_LEAVE_MS);
    };
    const focus = (e: FocusEvent) => {
      if (e.target instanceof Node && popup.current?.contains(e.target)) { clear(); return; }
      show(e.target, e.target instanceof Element && Boolean(e.target.closest("[data-help-trigger]")));
    };
    const blur = (e: FocusEvent) => {
      const shown = pending ?? active.current;
      if (!shown) return;
      if (e.relatedTarget instanceof Node && (popup.current?.contains(e.relatedTarget) || shown.anchor.contains(e.relatedTarget))) return;
      if (e.target instanceof Node && (shown.anchor.contains(e.target) || popup.current?.contains(e.target))) close();
    };
    const keys = (e: KeyboardEvent) => {
      if (e.key === "Escape" && active.current) {
        e.preventDefault(); e.stopImmediatePropagation();
        const anchor = active.current.anchor;
        suppressed.current = anchor; close();
        anchor.focus();
      } else if (e.key === "F1" || (e.altKey && e.key === "ArrowDown") || (e.key === "ArrowDown" && active.current?.anchor.hasAttribute("data-help-trigger"))) {
        e.preventDefault(); suppressed.current = null; show(document.activeElement, true); requestAnimationFrame(() => popup.current?.querySelector<HTMLButtonElement>("button")?.focus());
      } else if (e.key.length === 1 && e.target instanceof Element && e.target.matches("input,textarea,select")) {
        close();
      }
    };
    const click = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest("[data-help-trigger]")) { suppressed.current = null; show(e.target, true); }
      else if (!(e.target instanceof Node && popup.current?.contains(e.target))) close();
    };
    const restoreFocus = (event: Event) => {
      const anchor = (event as CustomEvent<HTMLElement>).detail;
      if (anchor instanceof HTMLElement) { suppressed.current = anchor; close(); }
    };
    document.addEventListener("pointerover", over, true); document.addEventListener("pointerout", out, true);
    document.addEventListener("focusin", focus, true); document.addEventListener("focusout", blur, true);
    document.addEventListener("keydown", keys, true); document.addEventListener("click", click, true);
    document.addEventListener("storeflow:help-restore-focus", restoreFocus);
    return () => {
      clear(); document.removeEventListener("pointerover", over, true); document.removeEventListener("pointerout", out, true);
      document.removeEventListener("focusin", focus, true); document.removeEventListener("focusout", blur, true);
      document.removeEventListener("keydown", keys, true); document.removeEventListener("click", click, true);
      document.removeEventListener("storeflow:help-restore-focus", restoreFocus);
    };
  }, [enabled, guide?.preferences.detailed, guide?.lang]);
  useLayoutEffect(() => {
    if (!current || !enabled) return;
    const el = popup.current;
    if (!el) return;
    el.showPopover();
    const oldDescription = current.anchor.getAttribute("aria-describedby");
    current.anchor.setAttribute("aria-describedby", [oldDescription, "storeflow-hover-help"].filter(Boolean).join(" "));
    const place = () => {
      if (!current.anchor.isConnected) { setCurrent(null); return; }
      const a = current.anchor.getBoundingClientRect(), w = document.documentElement.clientWidth, h = innerHeight, gap = 8;
      el.style.maxWidth = `${Math.max(1, Math.min(390, w - gap * 2))}px`;
      el.style.maxHeight = `${Math.max(1, Math.min(h * .65, h - 2 * gap))}px`;
      const r = el.getBoundingClientRect();
      el.style.left = `${Math.max(gap, Math.min(a.left, w - r.width - gap))}px`;
      el.style.top = `${Math.max(gap, Math.min(a.bottom + r.height + gap <= h ? a.bottom + gap : a.top - r.height - gap, h - r.height - gap))}px`;
    };
    place(); window.addEventListener("resize", place); window.addEventListener("scroll", place, true);
    return () => {
      if (el.matches(":popover-open")) el.hidePopover();
      if (oldDescription) current.anchor.setAttribute("aria-describedby", oldDescription); else current.anchor.removeAttribute("aria-describedby");
      window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true);
    };
  }, [current, enabled]);
  if (!current || !enabled) return null;
  const labels = guide?.labels ?? helpLabels.ru;
  const container = current.anchor.closest("dialog[open]") ?? document.body;
  return createPortal(<div id="storeflow-hover-help" ref={popup} popover="manual" className="help-tooltip" role="dialog" aria-label={current.title}>
    <strong>{current.title}</strong>
    {current.disabled && <p className="help-caution"><strong>{labels.disabled}. </strong>{current.disabled}</p>}
    <p>{current.text}</p>
    {current.example && <p><strong>{labels.example}. </strong>{current.example}</p>}
    {current.warning && <p className="help-caution">{current.warning}</p>}

    <p className="footnote">{labels.keyboard}</p>
    <button type="button" onClick={() => { setCurrent(null); active.current = null; topic.current?.(current.topic, current.anchor); }}>{labels.more}</button>
  </div>, container);
}
