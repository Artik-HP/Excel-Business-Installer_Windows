import { useEffect, useState, type ReactNode } from "react";
import {
  isChannelConfig,
  OPENROUTER_SOL,
  type IntegrationConfig,
  type IntegrationInfo,
  type IntegrationList,
  type LlmConfig,
  type NotifyLevel,
  type SendResult,
  type TelegramConfig,
  type WebhookConfig,
} from "../shared/integrations";
import type { Key } from "./i18n";
import { Field, Table, useUI, errorText, localizedMessage } from "./ui";
import { ConnectionsPanel } from "./Connections";

// Раздел «Интеграции»: необязательные внешние сервисы. Токен принимается один раз и сразу
// шифруется в main; обратно в окно он не приходит, поэтому поле всегда пустое.
const message = (e: unknown) => (errorText(e));
const levels: NotifyLevel[] = ["info", "warn", "error"];

export function IntegrationsPage() {
  const { t } = useUI();
  const [list, setList] = useState<IntegrationList | null>(null);
  const [error, setError] = useState("");
  const reload = () =>
    void window.storeflow
      .call<IntegrationList>("integrations", {})
      .then(setList)
      .catch((e) => setError(message(e)));
  useEffect(reload, []);
  const rows: [Key, Key][] = [
    ["igSys_cloud", "igHow_cloud"],
    ["igSys_sql", "igHow_sql"],
    ["igSys_exchange", "igHow_exchange"],
    ["igSys_email", "igHow_email"],
    ["igSys_api", "igHow_api"],
  ];
  return (
    <div className="integrations-page">
      <p className="footnote">{t("igIntro")}</p>
      <ConnectionsPanel />
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {list && !list.encryption && (
        <p className="notice">{t("igNoEncryption")}</p>
      )}
      {list?.items.map((info) => (
        <IntegrationCard
          key={info.id}
          info={info}
          encryption={list.encryption}
          reload={reload}
        />
      ))}
      <section className="panel">
        <h2>{t("igOthers")}</h2>
        <p className="footnote">{t("igOthersHint")}</p>
        <Table
          headers={[t("igSystem"), t("igToday")]}
          rows={rows.map(([name, how]) => [t(name), t(how)])}
        />
      </section>
    </div>
  );
}

function IntegrationCard({
  info,
  encryption,
  reload,
}: {
  info: IntegrationInfo;
  encryption: boolean;
  reload: () => void;
}) {
  const { t, act, busy } = useUI();
  const [enabled, setEnabled] = useState(info.enabled);
  const [config, setConfig] = useState<IntegrationConfig>(info.config);
  const [secret, setSecret] = useState("");
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  const kind = info.id;
  const dirty =
    enabled !== info.enabled ||
    JSON.stringify(config) !== JSON.stringify(info.config);
  const fail = (e: unknown) => setStatus({ ok: false, text: message(e) });
  const done = (text: string) => {
    setStatus({ ok: true, text });
    reload();
  };
  const patch = (change: Partial<TelegramConfig & WebhookConfig & LlmConfig>) =>
    setConfig((c) => ({ ...c, ...change }) as IntegrationConfig);
  const field = (label: string, control: ReactNode) => (
    <Field label={label}>{control}</Field>
  );
  const title = t(
    kind === "telegram"
      ? "igTelegram"
      : kind === "webhook"
        ? "igWebhook"
        : "igModel",
  );
  const save = () =>
    void act("integrationSave", { id: info.id, enabled, config })
      .then(() => done(t("igSaved")))
      .catch(fail);
  return (
    <section className="panel ig-card" aria-label={title}>
      <h2>{title}</h2>
      <p className="footnote">
        {t(
          kind === "telegram"
            ? "igTelegramAbout"
            : kind === "webhook"
              ? "igWebhookAbout"
              : "igModelAbout",
        )}
      </p>
      <label className="inline-check">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
        />
        {t("igEnable")}
      </label>
      <div className="form-grid">
        {kind === "telegram" ? (
          field(
            t("igChatId"),
            <input
              value={(config as TelegramConfig).chatId}
              maxLength={40}
              onChange={(e) => patch({ chatId: e.target.value })}
            />,
          )
        ) : kind === "llm" ? (
          <>
            <button disabled={busy} onClick={() => patch(OPENROUTER_SOL)}>{t("igSolPreset")}</button>
            {field(
              t("igBaseUrl"),
              <input
                value={(config as LlmConfig).baseUrl}
                maxLength={300}
                placeholder={OPENROUTER_SOL.baseUrl}
                onChange={(e) => patch({ baseUrl: e.target.value })}
              />,
            )}
            {field(
              t("igModelName"),
              <input
                value={(config as LlmConfig).model}
                maxLength={100}
                placeholder={OPENROUTER_SOL.model}
                onChange={(e) => patch({ model: e.target.value })}
              />,
            )}
          </>
        ) : (
          <>
            {field(
              t("igUrl"),
              <input
                value={(config as WebhookConfig).url}
                maxLength={500}
                onChange={(e) => patch({ url: e.target.value })}
              />,
            )}
            {field(
              t("igHeader"),
              <input
                value={(config as WebhookConfig).headerName}
                maxLength={64}
                onChange={(e) => patch({ headerName: e.target.value })}
              />,
            )}
          </>
        )}
      </div>
      <p className="footnote">
        {t(
          kind === "telegram"
            ? "igChatHint"
            : kind === "webhook"
              ? "igWebhookHint"
              : "igModelHint",
        )}
      </p>
      {isChannelConfig(config) && (
        <div className="form-grid">
          <label className="inline-check">
            <input
              type="checkbox"
              checked={config.mirror}
              onChange={(e) => patch({ mirror: e.target.checked })}
            />
            {t("igMirror")}
          </label>
          {field(
            t("igMinLevel"),
            <select
              value={config.minLevel}
              onChange={(e) =>
                patch({ minLevel: e.target.value as NotifyLevel })
              }
            >
              {levels.map((l) => (
                <option key={l} value={l}>
                  {t(`wfLevel_${l}` as Key)}
                </option>
              ))}
            </select>,
          )}
        </div>
      )}

      {kind === "telegram" && (
        <>
          <label className="inline-check">
            <input
              type="checkbox"
              checked={Boolean((config as TelegramConfig).receiveCommands)}
              onChange={(e) => patch({ receiveCommands: e.target.checked })}
            />
            {t("tgCommands")}
          </label>
          <p className="footnote">{t("tgCommandsHint")}</p>
        </>
      )}
      <div className="ig-secret">
        {field(
          t(
            kind === "telegram"
              ? "igTokenTelegram"
              : kind === "webhook"
                ? "igTokenWebhook"
                : "igKeyModel",
          ),
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={secret}
            maxLength={500}
            onChange={(e) => setSecret(e.target.value)}
          />,
        )}
        <button
          disabled={busy || !encryption || !secret.trim()}
          aria-label={`${t("igTokenSave")}: ${title}`}
          onClick={() =>
            void act("integrationSecretSet", { id: info.id, value: secret })
              .then(() => {
                setSecret("");
                done(t("igTokenSaved"));
              })
              .catch(fail)
          }
        >
          {t("igTokenSave")}
        </button>
        <button
          disabled={busy || !info.secret}
          aria-label={`${t("igTokenClear")}: ${title}`}
          onClick={() =>
            void act("integrationSecretClear", { id: info.id })
              .then(() => done(t("igTokenMissing")))
              .catch(fail)
          }
        >
          {t("igTokenClear")}
        </button>
      </div>
      <p className="footnote" role="status">
        {info.secret ? t("igTokenSaved") : t("igTokenMissing")}
      </p>

      <div className="toolbar">
        <button
          className="primary"
          disabled={busy}
          aria-label={`${t("igSave")}: ${title}`}
          onClick={save}
        >
          {t("igSave")}
        </button>
        <button
          disabled={busy || dirty}
          title={dirty ? t("igTestFirst") : undefined}
          aria-label={`${t("igTest")}: ${title}`}
          onClick={() =>
            void act<SendResult>("integrationTest", { id: info.id })
              .then((r) => {
                setStatus({ ok: r.ok, text: localizedMessage(r.message) });
                reload();
              })
              .catch(fail)
          }
        >
          {t("igTest")}
        </button>
      </div>
      {status && (
        <p
          className={status.ok ? "ig-ok" : "error-text"}
          role={status.ok ? "status" : "alert"}
        >
          {status.text}
        </p>
      )}
      {info.lastTest && !status && (
        <p className="footnote">
          {t("igLastTest")}: {new Date(info.lastTest.at).toLocaleString()} —{" "}
          {localizedMessage(info.lastTest.message)}
        </p>
      )}
      <p className="footnote">
        {t(
          kind === "llm"
            ? "igPrivacyModel"
            : kind === "telegram" && (config as TelegramConfig).receiveCommands
              ? "tgPrivacy"
              : "igPrivacy",
        )}
      </p>
    </section>
  );
}
