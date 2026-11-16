import { HelpButton } from "./HoverHelp";
import { useEffect, useRef, useState } from "react";
import type { LicenseStatus } from "../shared/licensing";
import { errorText } from "./ui";

let accessDraftSaver: (() => Promise<boolean>) | undefined;
export const saveAccessDraft = () => accessDraftSaver?.() ?? Promise.resolve(true);

export function LicenseSummary() {
  const [state, setState] = useState<LicenseStatus | null>(null);
  useEffect(() => { let disposed = false; const poll = () => void window.storeflow.call<LicenseStatus>("licenseStatus").then(s => { if (!disposed) setState(s); }, () => {}); poll(); const timer = setInterval(poll, 2000); return () => { disposed = true; clearInterval(timer); }; }, []);
  return <section className="panel" aria-label="Лицензия и активация"><h2>Лицензия и активация</h2>
    <p>{state?.message ?? "Проверка состояния лицензии…"}</p>
    {state && <><dl><dt>Тип</dt><dd>{state.plan ?? (state.status === "trial" ? "Trial — 72 часа" : "Не активирована")}</dd><dt>Владелец</dt><dd>{state.owner ?? "—"}</dd><dt>ID лицензии</dt><dd>{state.licenseId ?? "—"}</dd><dt>Дата активации</dt><dd>{state.activatedAt ? new Date(state.activatedAt).toLocaleString("ru-RU") : "—"}</dd><dt>Окончание</dt><dd>{state.endsAt ? new Date(state.endsAt).toLocaleString("ru-RU") : state.status === "activated" ? "Бессрочно" : "—"}</dd><dt>Осталось</dt><dd>{state.endsAt ? `${Math.floor(state.remainingMs / 86400000)} дн. ${Math.floor(state.remainingMs % 86400000 / 3600000)} ч` : "Без срока"}</dd></dl>
    <label>Идентификатор установки<input data-help-id="License.007" readOnly value={state.deviceId ?? ""} onFocus={e => e.currentTarget.select()} /></label><p className="footnote">Выделите и скопируйте идентификатор издателю для привязанного к этой установке офлайн-кода. Это случайный UUID, а не сведения о вашем оборудовании.</p></>}
    <HelpButton data-help-id="License.008" title="Открывает ввод подписанного кода. Офлайн-лицензия проверяется без сервера." onClick={() => { document.dispatchEvent(new Event("storeflow:license-open")); requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>(".license-panel textarea")?.focus()); }}>Ввести ключ активации</HelpButton>
  </section>;
}

/** Always available, including before employee sign-in. Never replaces the active form. */
export function LicensePanel({ section = "login", preserve = false }: { section?: string; preserve?: boolean }) {
  const [state, setState] = useState<LicenseStatus | null>(null);
  const [open, setOpen] = useState(false), [code, setCode] = useState("");
  const [error, setError] = useState(""), [busy, setBusy] = useState(false), [saved, setSaved] = useState("");
  const writable = useRef<boolean | null>(null);
  const [welcome, setWelcome] = useState(false);
  useEffect(() => { const show = () => setOpen(true); document.addEventListener("storeflow:license-open", show); return () => document.removeEventListener("storeflow:license-open", show); }, []);
  useEffect(() => { if (state?.status === "trial" && state.startedAt) { try { setWelcome(localStorage.getItem("storeflow.trial.welcome." + state.startedAt) !== "seen"); } catch { /* Storage policy must not prevent access. */ } } }, [state?.status, state?.startedAt]);
  const operation = (action: "licenseRefresh" | "licenseDeactivate") => {
    if (busy) return;
    if (action === "licenseDeactivate" && !window.confirm(state?.leaseUntil ? "Освободить это рабочее место для переноса лицензии? Новые изменения станут недоступны; просмотр и выгрузка ваших данных сохранятся." : "Деактивировать лицензию на этой установке? Это не отзывает копии офлайн-кода на других компьютерах. Просмотр и выгрузка данных сохранятся.")) return;
    setBusy(true); setError("");
    void window.storeflow.call<LicenseStatus>(action, action === "licenseDeactivate" ? { confirm: true } : {}).then(next => { setState(next); setSaved(action === "licenseDeactivate" ? "Лицензия деактивирована на этой установке. Для переноса привязанного офлайн-кода обратитесь к издателю." : next.leaseUntil ? "Подпись и срок лицензии проверены сервером." : "Состояние доступа и срок проверены локально, без интернета."); }, e => setError(errorText(e))).finally(() => setBusy(false));
  };
  const sectionRef = useRef(section); sectionRef.current = section;
  useEffect(() => {
    let disposed = false;
    let fingerprint = "", pending: Promise<boolean> | undefined;
    let onlineCheckAt = 0;
    const saveDraft = async () => {
      if (!preserve || writable.current !== false) return true;
      if (pending) return pending;
      const fields = Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input,textarea,select"))
        .filter(el => !el.closest("[data-private],.license-panel") && !["password", "hidden", "file"].includes(el.type) && !/secret|token|password|pin|recovery|apikey|токен|пароль|секрет|api.?ключ/i.test([el.id, el.name, el.getAttribute("aria-label")].join(" ")))
        .slice(0, 500).map((el, i) => ({ id: [el.getAttribute("data-help-id"), el.getAttribute("data-help-key"), el.name || el.getAttribute("aria-label") || `${i}`].filter(Boolean).join(":"), value: el instanceof HTMLInputElement && ["checkbox", "radio"].includes(el.type) ? String(el.checked) : el.value.slice(0, 100000) }));
      const payload = { section: sectionRef.current, fields }, nextFingerprint = JSON.stringify(payload);
      if (nextFingerprint === fingerprint) return true;
      pending = window.storeflow.call<{ file: string }>("licenseDraftSave", payload).then(result => {
        fingerprint = nextFingerprint;
        if (!disposed) setSaved(`Поля формы сохранены: ${result.file}. Рабочие копии таблиц сохраняются отдельно в access-recovery профиля.`);
        return true;
      }, e => { if (!disposed) setSaved(`Не удалось сохранить поля: ${errorText(e)}. Оставьте окно открытым и скопируйте незаписанный текст.`); return false; }).finally(() => { pending = undefined; });
      return pending;
    };
    if (preserve) accessDraftSaver = saveDraft;
    const poll = async () => {
      try {
        const next = await window.storeflow.call<LicenseStatus>("licenseStatus");
        if (disposed || !next) return;
        setState(next);
        if (!next.writable && writable.current !== false && preserve) {
          document.dispatchEvent(new CustomEvent("storeflow:license-expired"));
        }
        writable.current = next.writable;
        if (!next.writable) await saveDraft();
        if (next.serverConfigured && (next.status !== "activated" || next.leaseUntil) && Date.now() - onlineCheckAt >= 6 * 3600000) {
          onlineCheckAt = Date.now();
          // Automatic checks preserve a valid offline lease through network outages. A manual
          // check below supplies a visible diagnostic when the user wants one.
          try { const checked = await window.storeflow.call<LicenseStatus>("licenseRefresh"); if (!disposed && checked) setState(checked); } catch { /* Offline grace is decided by the signed certificate in core. */ }
        }
      } catch (e) { if (!disposed) setError(errorText(e)); }
    };
    void poll();
    const timer = setInterval(() => void poll(), 1000);
    return () => { disposed = true; clearInterval(timer); if (accessDraftSaver === saveDraft) accessDraftSaver = undefined; };
  }, [preserve]);
  if (!state) return error ? <p role="status">Проверка доступа: {error}</p> : null;
  const end = state.endsAt ? new Date(state.endsAt).toLocaleString("ru-RU", { timeZoneName: "short" }) : "";
  const hours = Math.floor(state.remainingMs / 3600000), minutes = Math.floor(state.remainingMs % 3600000 / 60000);
  return <section className={`license-panel ${state.writable ? "" : "license-restricted"}`} aria-label="Доступ StoreFlow">
    {welcome && section === "home" && state.status === "trial" && <aside className="notice" aria-label="Три дня бесплатного доступа"><strong>Три дня бесплатной работы StoreFlow</strong><p>Пробный срок — 72 часа с первого запуска. Оставшееся время показано ниже; закрытие программы его не сбрасывает. Код можно ввести заранее. После срока просмотр и выгрузка ваших данных сохраняются.</p><HelpButton data-help-id="License.009" title="Закрывает приветствие. Отсчёт пробного периода продолжается." onClick={() => { try { localStorage.setItem("storeflow.trial.welcome." + state.startedAt, "seen"); } catch { /* Optional local preference. */ } setWelcome(false); }}>Понятно</HelpButton></aside>}
    {state.verification && <strong className="verification-badge">ПРОВЕРОЧНАЯ СБОРКА — НЕ ДЛЯ КЛИЕНТОВ</strong>}
    <div className="row-actions"><span role="status">{state.status === "trial" ? `Пробный доступ: ${hours} ч ${minutes} мин. До ${end}${state.remainingMs <= 24 * 3600000 ? " Срок скоро закончится: введите ключ для продолжения работы." : ""}` : state.message}{state.owner ? ` — ${state.owner}` : ""}</span>
      <button data-help-id="License.004" type="button" onClick={() => void window.storeflow.call("manualOpen").catch(e => setError(errorText(e)))}>Справка о доступе</button>
      <button data-help-id="License.001" type="button" onClick={() => setOpen(v => !v)} aria-expanded={open}>{state.status === "activated" ? "Изменить лицензию" : "Активировать"}</button>
      <HelpButton data-help-disabled-reason="Дождитесь завершения проверки." data-help-id="License.005" data-help-topic="license" title="Проверяет подпись и срок локально. Для серверной лицензии дополнительно проверяет сервер при наличии подключения." disabled={busy} onClick={() => operation("licenseRefresh")}>Проверить лицензию</HelpButton>
      {(state.leaseUntil || state.status === "activated") && <HelpButton data-help-disabled-reason="Дождитесь завершения операции." data-help-id="License.006" data-help-topic="license" title="Деактивирует эту установку. Удалённый отзыв офлайн-копий невозможен." disabled={busy} onClick={() => operation("licenseDeactivate")}>{state.leaseUntil ? "Перенести лицензию" : "Деактивировать на этом компьютере"}</HelpButton>}
    </div>
    {state.status === "activated" && <p className="footnote">Тариф: {state.plan ?? "lifetime"}. {state.endsAt ? `Оплачено до ${end}.` : "Бессрочный срок."} {state.seats ? `Разрешено устройств: ${state.seats}. ` : ""}{state.leaseUntil ? `Проверить сервер до ${new Date(state.leaseUntil).toLocaleString("ru-RU")}. ` : ""}{state.maxVersion ? `Версия до ${state.maxVersion}.` : ""}</p>}
    {state.serverConfigured && <p className="footnote">Для продления или поддержки обратитесь к владельцу, выдавшему ключ. После продления нажмите «Проверить лицензию». Адрес поддержки задаётся владельцем при продаже.</p>}
    {error && !open && <p role="alert">{error}</p>}
    {!state.writable && <p>Новые изменения, задания и запросы к модели недоступны. Можно просматривать данные, читать справку, делать копии и выгружать имеющиеся данные. Лицензия не меняет права сотрудников.</p>}
    {saved && <p className="footnote" role="status">{saved}</p>}
    {state.recovery && <p className={state.recovery.errors.length ? "notice" : "footnote"} role="status">Копии рабочей памяти: {state.recovery.directory}. {state.recovery.errors.join(" ")}</p>}
    {open && <form data-private onSubmit={e => { e.preventDefault(); if (busy) return; setBusy(true); setError(""); const online = code.trim().startsWith("SFK-"); void window.storeflow.call<LicenseStatus>(online ? "licenseActivateOnline" : "licenseActivate", online ? { key: code.trim() } : { code }).then(next => { setState(next); setCode(""); setOpen(false); }, e => setError(errorText(e))).finally(() => setBusy(false)); }}>
      {!state.keyConfigured && <p className="notice">В этой сборке производственный ключ активации ещё не настроен. Владелец должен добавить открытый ключ и подготовить сборку для клиентов.</p>}
      <label>Код активации<textarea data-help-id="License.002" aria-label="Код активации" autoComplete="off" spellCheck={false} value={code} onChange={e => setCode(e.target.value)} maxLength={12000} /></label>
      <p className="footnote">SF1 — подписанный автономный код. SFK — серверный ключ с ограничением рабочих мест и периодической проверкой. Ключи выдаёт только владелец приложения.</p>
      <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!code.trim()) ? "Заполните обязательные значения этой формы и проверьте их допустимость." : ""} data-help-id="License.003" type="submit" disabled={busy || !code.trim()}>Проверить и активировать</HelpButton>
      {error && <p role="alert">{error}</p>}
    </form>}
  </section>;
}
