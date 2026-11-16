import { HelpSelect } from "./HoverHelp";
import { HelpButton } from "./HoverHelp";
import { GuidedInput } from "./guidance";
import { LicensePanel } from "./License";
import { useEffect, useRef, useState } from "react";
import type {
  CreateUserResult,
  LoginResult,
  SessionUser,
  UserRow,
} from "../shared/auth";
import { roles, type Role } from "../shared/permissions";
import type { Key } from "./i18n";
import { Field, Modal, Table, useUI, errorText, localizedMessage } from "./ui";

// Вход по PIN, управление пользователями и автоблокировка. Экран входа показывается вместо программы,
// поэтому он не использует контекст интерфейса (данных до входа нет).
const fill = (text: string, params: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (whole, key: string) =>
    Object.hasOwn(params, key) ? String(params[key]) : whole,
  );
/** Ошибка из main приходит с технической приставкой Electron: оставляем только текст. */
export const cleanError = (e: unknown) =>
  (errorText(e)).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    "",
  );
const pinOk = (pin: string) => /^\d{4,12}$/.test(pin);

type Translate = (key: Key) => string;

export function LoginScreen({
  t,
  brandName,
  onSignedIn,
}: {
  t: Translate;
  brandName: string;
  onSignedIn: (user: SessionUser) => void;
}) {
  const [mode, setMode] = useState<"login" | "recover" | "recovered">("login");
  const [name, setName] = useState("");
  const [pin, setPin] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<{ user: SessionUser; code: string } | null>(null);

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      if (mode === "login") {
        const r = await window.storeflow.call<LoginResult>("login", { name, pin });
        if (r.ok) onSignedIn(r.user);
        else {
          setPin("");
          setError(
            r.waitSeconds > 0
              ? fill(t("auWait"), { n: r.waitSeconds })
              : r.message === "Неверное имя или PIN"
                ? t("auWrong")
                : localizedMessage(r.message),
          );
        }
      } else {
        const r = await window.storeflow.call<{
          user: SessionUser;
          recoveryCode: string;
        }>("userRecover", { code, pin });
        setIssued({ user: r.user, code: r.recoveryCode });
        setMode("recovered");
      }
    } catch (e) {
      setError(cleanError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-screen">
      <LicensePanel />
      <form
        className="panel login-card"
        aria-label={t("auSignInTitle")}
        onSubmit={(e) => {
          e.preventDefault();
          if (mode !== "recovered") void submit();
        }}
      >
        <h1>{brandName}</h1>
        <h2>
          {t(mode === "login" ? "auSignInTitle" : "auRecoverTitle")}
        </h2>
        {mode === "login" && (
          <>
            <Field label={t("auName")}>
              <GuidedInput data-help-id="Auth.001"
                autoFocus
                autoComplete="username"
                value={name}
                maxLength={40}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Field label={t("auPin")}>
              <GuidedInput data-help-id="Auth.002"
                type="password"
                inputMode="numeric"
                autoComplete="current-password"
                value={pin}
                maxLength={40}
                onChange={(e) => setPin(e.target.value)}
              />
            </Field>
          </>
        )}
        {mode === "recover" && (
          <>
            <p className="footnote">{t("auRecoverIntro")}</p>
            <Field label={t("auRecoverCode")}>
              <GuidedInput data-help-id="Auth.003"
                autoFocus
                autoComplete="off"
                spellCheck={false}
                value={code}
                maxLength={40}
                onChange={(e) => setCode(e.target.value)}
              />
            </Field>
            <Field label={t("auNewPin")}>
              <GuidedInput data-help-id="Auth.004"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                value={pin}
                maxLength={12}
                onChange={(e) => setPin(e.target.value)}
              />
            </Field>
            <p className="footnote">{t("auPinRule")}</p>
          </>
        )}
        {mode === "recovered" && issued && (
          <>
            <h3>{t("auRecoveryTitle")}</h3>
            <p className="recovery-code" role="status">
              <code>{issued.code}</code>
            </p>
            <p className="footnote">{t("auRecoveryHint")}</p>
          </>
        )}
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <div className="toolbar">
          {mode === "recovered" ? (
            <button data-help-id="Auth.005"
              type="button"
              className="primary"
              onClick={() => issued && onSignedIn(issued.user)}
            >
              {t("auRecoveryDone")}
            </button>
          ) : (
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ((mode === "login"
                  ? !name.trim() || !pin
                  : !code.trim() || !pinOk(pin))) ? "Заполните обязательные значения этой формы и проверьте их допустимость." : ""} data-help-id="Auth.006"
              type="submit"
              className="primary"
              disabled={
                busy ||
                (mode === "login"
                  ? !name.trim() || !pin
                  : !code.trim() || !pinOk(pin))
              }
            >
              {t(mode === "login" ? "auSignIn" : "auRecoverGo")}
            </HelpButton>
          )}
          {mode !== "recovered" && (
            <button data-help-id="Auth.007"
              type="button"
              className="link-button"
              onClick={() => {
                setMode(mode === "login" ? "recover" : "login");
                setError("");
                setPin("");
              }}
            >
              {t(mode === "login" ? "auForgot" : "auBack")}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

/** Через `minutes` минут без действий мыши и клавиатуры вызывает `onLock` (только пока `enabled`). */
export function useIdleLock(enabled: boolean, minutes: number, onLock: () => void) {
  const last = useRef(Date.now());
  const lock = useRef(onLock);
  lock.current = onLock;
  useEffect(() => {
    if (!enabled) return;
    last.current = Date.now();
    const touch = () => {
      last.current = Date.now();
    };
    const events = ["mousemove", "mousedown", "keydown", "wheel", "touchstart"];
    for (const e of events) window.addEventListener(e, touch, { passive: true });
    const timer = setInterval(() => {
      if (Date.now() - last.current >= minutes * 60_000) lock.current();
    }, 10_000);
    return () => {
      for (const e of events) window.removeEventListener(e, touch);
      clearInterval(timer);
    };
  }, [enabled, minutes]);
}

export function UsersPanel() {
  const { t, act, busy, confirm, session, sessionChanged } = useUI();
  const [users, setUsers] = useState<UserRow[]>([]);
  const [error, setError] = useState("");
  const [recovery, setRecovery] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("seller");
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [pinFor, setPinFor] = useState<UserRow | null>(null);
  const [off, setOff] = useState(false);
  const [modalPin, setModalPin] = useState("");
  const [modalAgain, setModalAgain] = useState("");
  const owner = session.user?.role === "owner";

  const load = () =>
    void window.storeflow
      .call<UserRow[]>("userList", {})
      .then(setUsers)
      .catch(e => setError(cleanError(e)));
  useEffect(() => {
    if (session.protected && owner) load();
  }, [session.protected, owner]);

  // Остальным ролям раздел не нужен: управлять пользователями может только владелец.
  if (session.protected && !owner) return null;

  const problem = (p: string, a: string) =>
    !pinOk(p) ? t("auPinRule") : p !== a ? t("auPinsDiffer") : "";
  const run = (p: Promise<unknown>, after?: () => void) =>
    void p
      .then(() => {
        setError("");
        after?.();
        load();
      })
      .catch((e) => setError(cleanError(e)));
  const create = () => {
    const bad = problem(pin, again);
    if (bad) return setError(bad);
    const first = !session.protected;
    void act<CreateUserResult>("userCreate", { name, role, pin })
      .then((result) => {
        setError("");
        setName("");
        setPin("");
        setAgain("");
        if (first) {
          sessionChanged({
            protected: true,
            user: {
              id: result.user.id,
              name: result.user.name,
              role: result.user.role,
            },
          });
          setRecovery(result.recoveryCode);
        }
        load();
      })
      .catch((e) => setError(cleanError(e)));
  };

  return (
    <section className="panel users-panel" aria-label={t("auUsers")}>
      <h2>{t("auUsers")}</h2>
      <p className="footnote">
        {t(session.protected ? "auOnIntro" : "auOffIntro")}
      </p>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {session.protected && (
        <Table
          headers={[
            t("auName"),
            t("auRole"),
            t("auStatus"),
            t("auLastLogin"),
            "",
          ]}
          rows={users.map((u) => [
            <strong key="n">{u.name}</strong>,
            <HelpSelect data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Auth.008"
              key="r"
              aria-label={`${t("auRole")}: ${u.name}`}
              value={u.role}
              disabled={busy}
              onChange={(e) =>
                run(act("userSetRole", { id: u.id, role: e.target.value }))
              }
            >
              {roles.map((r) => (
                <option key={r} value={r}>
                  {t(`auRole_${r}` as Key)}
                </option>
              ))}
            </HelpSelect>,
            <span key="s" className={"badge " + (u.active ? "green" : "")}>
              {t(u.active ? "auActive" : "auDisabled")}
            </span>,
            u.lastLogin ? new Date(u.lastLogin).toLocaleString() : t("auNever"),
            <span key="a" className="row-actions">
              <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Auth.009"
                disabled={busy}
                aria-label={`${t("auSetPin")}: ${u.name}`}
                onClick={() => {
                  setPinFor(u);
                  setModalPin("");
                  setModalAgain("");
                  setError("");
                }}
              >
                {t("auSetPin")}
              </HelpButton>
              <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Auth.010"
                disabled={busy}
                aria-label={`${t(u.active ? "auDeactivate" : "auActivate")}: ${u.name}`}
                onClick={() =>
                  run(act("userSetActive", { id: u.id, active: !u.active }))
                }
              >
                {t(u.active ? "auDeactivate" : "auActivate")}
              </HelpButton>
              <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Auth.011"
                disabled={busy}
                aria-label={`${t("auRemove")}: ${u.name}`}
                onClick={() =>
                  void confirm(t("auRemoveConfirm")).then((yes) => {
                    if (yes) run(act("userRemove", { id: u.id }));
                  })
                }
              >
                {t("auRemove")}
              </HelpButton>
            </span>,
          ])}
        />
      )}

      <h3>{t(session.protected ? "auAddUser" : "auEnable")}</h3>
      <div className="form-grid">
        <Field label={t(session.protected ? "auName" : "auOwnerName")}>
          <GuidedInput data-help-id="Auth.012"
            value={name}
            maxLength={40}
            autoComplete="off"
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        {session.protected && (
          <Field label={t("auRole")}>
            <select data-help-id="Auth.013" value={role} onChange={(e) => setRole(e.target.value as Role)}>
              {roles.map((r) => (
                <option key={r} value={r}>
                  {t(`auRole_${r}` as Key)}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label={t("auPin")}>
          <GuidedInput data-help-id="Auth.014"
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            value={pin}
            maxLength={12}
            onChange={(e) => setPin(e.target.value)}
          />
        </Field>
        <Field label={t("auPinRepeat")}>
          <GuidedInput data-help-id="Auth.015"
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            value={again}
            maxLength={12}
            onChange={(e) => setAgain(e.target.value)}
          />
        </Field>
      </div>
      <p className="footnote">{t("auPinRule")}</p>
      <div className="toolbar">
        <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (name.trim().length < 2) ? "Заполните обязательные значения этой формы и проверьте их допустимость." : (!pin) ? "Заполните обязательные значения этой формы и проверьте их допустимость." : ""} data-help-id="Auth.016"
          className="primary"
          disabled={busy || name.trim().length < 2 || !pin}
          onClick={create}
        >
          {t(session.protected ? "auAddUser" : "auEnable")}
        </HelpButton>
        {session.protected && (
          <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Auth.017"
            disabled={busy}
            onClick={() => {
              setOff(true);
              setModalPin("");
              setError("");
            }}
          >
            {t("auProtectionOff")}
          </HelpButton>
        )}
      </div>
      <h3>{t("auRolesTitle")}</h3>
      <ul className="role-help">
        {roles.map((r) => (
          <li key={r}>
            <strong>{t(`auRole_${r}` as Key)}</strong> —{" "}
            {t(`auRoleHelp_${r}` as Key)}
          </li>
        ))}
      </ul>

      {pinFor && (
        <Modal title={`${t("auSetPin")}: ${pinFor.name}`} close={() => setPinFor(null)}>
          <Field label={t("auNewPin")}>
            <GuidedInput data-help-id="Auth.018"
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              autoFocus
              value={modalPin}
              maxLength={12}
              onChange={(e) => setModalPin(e.target.value)}
            />
          </Field>
          <Field label={t("auPinRepeat")}>
            <GuidedInput data-help-id="Auth.019"
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              value={modalAgain}
              maxLength={12}
              onChange={(e) => setModalAgain(e.target.value)}
            />
          </Field>
          <p className="footnote">{t("auPinRule")}</p>
          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}
          <div className="modal-actions">
            <button data-help-id="Auth.020" onClick={() => setPinFor(null)}>{t("auCancel")}</button>
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Auth.021"
              className="primary"
              disabled={busy}
              onClick={() => {
                const bad = problem(modalPin, modalAgain);
                if (bad) return setError(bad);
                run(act("userSetPin", { id: pinFor.id, pin: modalPin }), () =>
                  setPinFor(null),
                );
              }}
            >
              {t("auSave")}
            </HelpButton>
          </div>
        </Modal>
      )}

      {off && (
        <Modal title={t("auProtectionOff")} close={() => setOff(false)}>
          <p>{t("auProtectionOffHint")}</p>
          <Field label={t("auPin")}>
            <GuidedInput data-help-id="Auth.022"
              type="password"
              inputMode="numeric"
              autoComplete="current-password"
              autoFocus
              value={modalPin}
              maxLength={40}
              onChange={(e) => setModalPin(e.target.value)}
            />
          </Field>
          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}
          <div className="modal-actions">
            <button data-help-id="Auth.023" onClick={() => setOff(false)}>{t("auCancel")}</button>
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!modalPin) ? "Заполните обязательные значения этой формы и проверьте их допустимость." : ""} data-help-id="Auth.024"
              className="primary"
              disabled={busy || !modalPin}
              onClick={() =>
                void act("protectionOff", { pin: modalPin })
                  .then(() => {
                    setOff(false);
                    setUsers([]);
                    sessionChanged({ protected: false, user: null });
                  })
                  .catch((e) => setError(cleanError(e)))
              }
            >
              {t("auProtectionOff")}
            </HelpButton>
          </div>
        </Modal>
      )}

      {recovery && (
        <Modal title={t("auRecoveryTitle")} close={() => setRecovery(null)}>
          <p className="recovery-code" role="status">
            <code>{recovery}</code>
          </p>
          <p className="footnote">{t("auRecoveryHint")}</p>
          <div className="modal-actions">
            <button data-help-id="Auth.025" className="primary" onClick={() => setRecovery(null)}>
              {t("auRecoveryDone")}
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
