import { HelpButton, HoverHelp, explainDisabled } from "./HoverHelp";
import { useEffect, useRef, useState, lazy, Suspense, type ComponentProps, type ReactNode } from "react";
import { defaultHelpPreferences, fieldExamples, fieldTopics, helpLabels, helpTopics, lessons, readHelpPreferences, type HelpId, type HelpPreferences } from "./guidance-data";
import { HelpContext, useGuidance, type Guidance } from "./guidance-context";
import { errorHelp } from "./error-help";
import { dictionaries } from "./i18n";

export { useGuidance } from "./guidance-context";
const storageKey = "storeflow.help.v1";
const TopicGuide=lazy(()=>import("./Help").then(m=>({default:m.TopicGuide})));
const placeholderKeys = [...new Set([...Object.keys(fieldExamples), ...Object.keys(fieldTopics)])];
const placeholderLabels = new Map(placeholderKeys.map(key => [(dictionaries.ru as Record<string, string>)[key], key]));

function placeholderFor(label: string | undefined, name: string | undefined, lang: "ru" | "uk" | "en") {
  if (lang !== "ru") return undefined;
  const dict = dictionaries[lang] as Record<string, string>;
  const key = (label ? placeholderLabels.get(label) ?? placeholderKeys.find(key => dict[key] && (label.startsWith(dict[key] + ": ") || label.startsWith(dict[key] + " "))) : undefined) ?? name;
  return key ? fieldExamples[key] ?? (fieldTopics[key] ? helpTopics[fieldTopics[key]].placeholder : undefined) : undefined;
}
/** Обычные DOM-поля: меняется только placeholder, value/defaultValue и ref передаются без преобразований. */
export function GuidedInput(props: ComponentProps<"input">) {
  const guide = useGuidance();
  const eligible = !["checkbox", "radio", "file", "date", "datetime-local", "month", "time", "color", "range", "password", "hidden", "submit", "button"].includes(props.type ?? "text");
  const example = eligible ? placeholderFor(props["aria-label"], props.name, guide?.lang ?? "ru") : undefined;
  return explainDisabled(<input data-help-id="guidance.001" {...props} placeholder={props.placeholder ?? example} />, props);
}
export function GuidedTextarea(props: ComponentProps<"textarea">) {
  const guide = useGuidance();
  return explainDisabled(<textarea data-help-id="guidance.002" {...props} placeholder={props.placeholder ?? placeholderFor(props["aria-label"], props.name, guide?.lang ?? "ru")} />, props);
}

export function HelpProvider({ children, lang, navigate, section, allowed }: {
  children: ReactNode; lang: "ru" | "uk" | "en"; navigate: (section: string) => void; section: string; allowed: readonly string[];
}) {
  const [preferences, setPreferences] = useState(() => {
    try { return readHelpPreferences(localStorage.getItem(storageKey)); } catch { return { ...defaultHelpPreferences, completed: [] }; }
  });
  const [storageError, setStorageError] = useState(false);
  const [article, setArticle] = useState<HelpId | null>(null);
  const [readChapter,setReadChapter]=useState(false);
  const [training, setTraining] = useState<{ lesson: number; step: number } | null>(null);
  const panel = useRef<HTMLDialogElement>(null);
  const articleOpener = useRef<HTMLElement | null>(null);
  const lessonRef = useRef<HTMLElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const labels = helpLabels[lang];
  const update = (patch: Partial<HelpPreferences>) => setPreferences(p => ({ ...p, ...patch }));
  const openArticle = (id: HelpId, source?: HTMLElement) => {
    setReadChapter(false);
    articleOpener.current = source ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setArticle(id);
  };
  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(preferences)); setStorageError(false); }
    catch { setStorageError(true); }
  }, [preferences]);
  useEffect(() => {
    if (!article) return;
    const old = articleOpener.current;
    panel.current?.showModal();
    return () => { if (old instanceof HTMLElement && old.isConnected) {
      // Restoring the opener is navigation, not a new request to reopen its tooltip.
      document.dispatchEvent(new CustomEvent("storeflow:help-restore-focus", { detail: old }));
      old.focus();
    } };
  }, [article]);
  useEffect(() => {
    if (!training) return;
    lessonRef.current?.focus();
    if (section !== lessons[training.lesson].section) return;
    const anchor = document.querySelector(lessons[training.lesson].target);
    anchor?.classList.add("lesson-target");
    return () => { anchor?.classList.remove("lesson-target"); };
  }, [training, section]);
  const end = () => {
    setTraining(null);
    opener.current?.focus();
  };
  const start = (index?: number) => {
    const selected = index ?? lessons.findIndex(l => allowed.includes(l.section));
    const lesson = lessons[selected];
    if (!lesson || !allowed.includes(lesson.section)) return;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    update({ offered: true });
    navigate(lesson.section);
    setTraining({ lesson: selected, step: 0 });
  };
  const value: Guidance = { preferences, update, labels, lang, topic: openArticle, start };
  const entry = article ? helpTopics[article] : null;
  const lesson = training ? lessons[training.lesson] : null;
  return (
    <HelpContext.Provider value={value}>
      {children}
      <HoverHelp />
      {storageError && <p className="notice" role="status">Не удалось запомнить подсказки в этом профиле. Они действуют до закрытия окна. Проверьте доступ к папке профиля.</p>}
      {entry && <dialog ref={panel} className="help-article" aria-label={entry.title} onCancel={e => { e.preventDefault(); setArticle(null); }}>
        <div className="modal-head"><h2>{entry.title}</h2><button data-help-id="guidance.003" type="button" onClick={() => setArticle(null)} aria-label={labels.close}>×</button></div>
        {lang !== "ru" && <p className="notice">{labels.ruOnly}</p>}
        <p>{entry.short}</p><p>{entry.detail}</p>
        <p><strong>{labels.example}: </strong>{entry.example}</p>
        {entry.warning && <p className="notice" role="note">{entry.warning}</p>}
        <button data-help-topic={article!} type="button" onClick={()=>setReadChapter(true)}>{labels.chapter} {entry.chapter}</button>
        {readChapter&&<Suspense fallback={<p role="status">…</p>}><TopicGuide id={article!}/></Suspense>}
        <button data-help-id="guidance.004" type="button" onClick={() => setArticle(null)}>{labels.close}</button>
      </dialog>}
      {training && lesson && <aside ref={lessonRef} tabIndex={-1} className="lesson-card" aria-label={lesson.title} onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); end(); } }}>
        <div className="modal-head"><h2>{lesson.title}</h2><button data-help-id="guidance.005" type="button" aria-label={labels.close} onClick={end}>×</button></div>
        <p className="footnote" role="status">Шаг {training.step + 1} из {lesson.steps.length}. Урок не выполняет операций.</p>
        {section !== lesson.section && <button data-help-id="guidance.006" type="button" onClick={() => navigate(lesson.section)}>Вернуться в раздел урока</button>}
        <p aria-live="polite">{lesson.steps[training.step]}</p>
        <div className="row-actions">
          <HelpButton data-help-disabled-reason={(training.step === 0) ? "Достигнута граница текущего списка или шага." : ""} data-help-id="guidance.007" type="button" disabled={training.step === 0} onClick={() => setTraining({ ...training, step: training.step - 1 })}>{labels.back}</HelpButton>
          <button data-help-id="guidance.008" type="button" className="primary" onClick={() => {
            if (training.step < lesson.steps.length - 1) setTraining({ ...training, step: training.step + 1 });
            else { update({ completed: [...new Set([...preferences.completed, lesson.id])] }); end(); }
          }}>{training.step < lesson.steps.length - 1 ? labels.next : labels.finish}</button>
          <button data-help-id="guidance.009" type="button" onClick={end}>{labels.skip}</button>
          <button data-help-id="guidance.010" type="button" onClick={() => openArticle(lesson.topic)}>{labels.more}</button>
        </div>
      </aside>}
    </HelpContext.Provider>
  );
}

/** The legacy question mark shares the delegated popup with primary controls. */
export function HelpTooltip({ id }: { id: HelpId }) {
  const guide = useGuidance();
  if (guide && !guide.preferences.tooltips) return null;
  return <button type="button" className="help-trigger" data-help-topic={id} data-help-trigger="true" aria-label={`${guide?.labels.help ?? "Справка"}: ${helpTopics[id].title}`}>?</button>;
}

export function FieldHint({ children, id }: { children: ReactNode; id?: string }) {
  const guide = useGuidance();
  if (guide && (!guide.preferences.fieldHints || guide.preferences.mode === "advanced")) return null;
  return <small id={id} className="field-hint">{children}</small>;
}

export function HelpWelcome() {
  const guide = useGuidance();
  if (!guide || guide.preferences.offered || !guide.preferences.beginner || guide.preferences.mode === "advanced") return null;
  return <section className="panel help-welcome" aria-label={guide.labels.learn}>
    <strong>Начните с короткого урока</strong><p>Покажем, где открыть Excel, найти товар и проверить перемещение. Обучение необязательно.</p>
    <div className="row-actions"><button data-help-id="guidance.013" type="button" onClick={() => guide.start()}>{guide.labels.learn}</button>
      <button data-help-id="guidance.014" type="button" onClick={() => guide.update({ offered: true })}>Не сейчас</button>
      <button data-help-id="guidance.015" type="button" onClick={() => guide.update({ offered: true, beginner: false })}>Не предлагать автоматически</button></div>
  </section>;
}

export function HelpSettings() {
  const guide = useGuidance();
  if (!guide) return null;
  const { preferences, update, labels } = guide;
  return <section className="panel help-settings" aria-label={labels.settings}>
    <h2>{labels.settings}</h2>
    {guide.lang !== "ru" && <p className="notice">{labels.ruOnly}</p>}
    <label className="field"><span>Уровень пояснений</span><select data-help-id="guidance.016" aria-label="Уровень пояснений" value={preferences.mode} onChange={e => update({ mode: e.target.value as HelpPreferences["mode"] })}>
      <option value="simple">Простой режим — пояснения и примеры</option><option value="advanced">Продвинутый режим — компактно</option>
    </select></label>
    {([
      ["fieldHints", "Показывать пояснения под полями"], ["tooltips", "Показывать всплывающие подсказки"],
      ["beginner", "Показывать подсказки для начинающих"], ["detailed", "Включить подробные объяснения"],
      ["reminders", "Показывать дополнительные напоминания перед изменениями"],
    ] as const).map(([key, title]) => <label className="inline-check" key={key}><input data-help-id="guidance.017" type="checkbox" checked={preferences[key]} onChange={e => update({ [key]: e.target.checked })} />{title}</label>)}
    <p className="footnote">Продвинутый режим скрывает подписи под полями. Справка остаётся доступной. Обязательные предупреждения и подтверждения операций действуют всегда.</p>
    <p role="status">Завершено уроков: {preferences.completed.length} из {lessons.length}</p>
    <div className="row-actions"><button data-help-id="guidance.018" type="button" onClick={() => update({ completed: [], offered: false })}>Сбросить прогресс обучения</button>
      <button data-help-id="guidance.019" type="button" onClick={() => guide.start()}>{labels.learn}</button></div>
  </section>;
}

export function LessonList({ allowed }: { allowed: readonly string[] }) {
  const guide = useGuidance();
  if (!guide) return null;
  return <section className="panel" aria-label={guide.labels.learn}><h2>{guide.labels.learn}</h2>
    <div className="lesson-list">{lessons.map((lesson, i) => <HelpButton data-help-disabled-reason={(!allowed.includes(lesson.section)) ? "Для этого действия сейчас нет необходимого права или доступа." : ""} data-help-id="guidance.020" key={lesson.id} type="button" disabled={!allowed.includes(lesson.section)} onClick={() => guide.start(i)}>
      {guide.preferences.completed.includes(lesson.id) ? "✓ " : ""}{lesson.title}{!allowed.includes(lesson.section) ? " (нет доступа к разделу)" : ""}
    </HelpButton>)}</div>
  </section>;
}

export function OperationReminder() {
  const guide = useGuidance();
  return guide?.preferences.reminders ? <p className="help-reminder" role="note">Проверьте план: просмотр ничего не меняет. Для применения потребуется отдельное действие и подтверждение.</p> : null;
}

export function ErrorAdvice({ message }: { message: string }) {
  const guide = useGuidance();
  if (guide?.lang !== "ru") return null;
  const advice = errorHelp(message);
  return <div className="error-advice"><strong>{advice.title}</strong><p>{advice.action}</p><button data-help-id="guidance.021" type="button" onClick={() => guide.topic(advice.topic)}>{guide.labels.more}</button></div>;
}
