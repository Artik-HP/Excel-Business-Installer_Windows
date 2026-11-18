import { HelpButton } from "./HoverHelp";
import { GuidedInput } from "./guidance";
import { useEffect, useState, type ReactNode } from "react";
import {
  isChannelConfig,
  OPENROUTER_SOL,
  type IntegrationConfig,
  type IntegrationInfo,
  type IntegrationList,
  type LlmConfig,
  type NotifyLevel,
  type IntegrationTestResult,
  type TelegramConfig,
  type WebhookConfig,
} from "../shared/integrations";
import type { Key } from "./i18n";
import { Field, Table, useUI, errorText, localizedMessage } from "./ui";
import { ConnectionsPanel } from "./Connections";
import { ModelPolicy } from "./ModelPolicy";
import { ConnectorCenter } from "./ConnectorCenter";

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
      <ConnectorCenter />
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
  const [status, setStatus] = useState<{ ok: boolean; text: string; phase?: IntegrationTestResult["phase"] } | null>(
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
        <GuidedInput data-help-id="Integrations.001"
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
            <GuidedInput data-help-id="Integrations.002"
              value={(config as TelegramConfig).chatId}
              maxLength={40}
              onChange={(e) => patch({ chatId: e.target.value })}
            />,
          )
        ) : kind === "llm" ? (
          <>
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Integrations.003" disabled={busy} onClick={() => patch(OPENROUTER_SOL)}>{t("igSolPreset")}</HelpButton>
            {field(
              t("igBaseUrl"),
              <GuidedInput data-help-id="Integrations.004"
                value={(config as LlmConfig).baseUrl}
                maxLength={300}
                placeholder={OPENROUTER_SOL.baseUrl}
                onChange={(e) => patch({ baseUrl: e.target.value })}
              />,
            )}
            {field(
              t("igModelName"),
              <GuidedInput data-help-id="Integrations.005"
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
              <GuidedInput data-help-id="Integrations.006"
                value={(config as WebhookConfig).url}
                maxLength={500}
                onChange={(e) => patch({ url: e.target.value })}
              />,
            )}
            {field(
              t("igHeader"),
              <GuidedInput data-help-id="Integrations.007"
                value={(config as WebhookConfig).headerName}
                maxLength={64}
                onChange={(e) => patch({ headerName: e.target.value })}
              />,
            )}
          </>
        )}
      </div>
      {kind === "llm" && <ModelPolicy config={config as LlmConfig} patch={patch} dirty={dirty} />}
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
            <GuidedInput data-help-id="Integrations.008"
              type="checkbox"
              checked={config.mirror}
              onChange={(e) => patch({ mirror: e.target.checked })}
            />
            {t("igMirror")}
          </label>
          {field(
            t("igMinLevel"),
            <select data-help-id="Integrations.009"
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
            <GuidedInput data-help-id="Integrations.010"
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
          <GuidedInput data-help-id="Integrations.011"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={secret}
            maxLength={500}
            onChange={(e) => setSecret(e.target.value)}
          />,
        )}
        <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!encryption) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : (!secret.trim()) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="Integrations.012"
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
        </HelpButton>
        <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!info.secret) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="Integrations.013"
          disabled={busy || !info.secret}
          aria-label={`${t("igTokenClear")}: ${title}`}
          onClick={() =>
            void act("integrationSecretClear", { id: info.id })
              .then(() => done(t("igTokenMissing")))
              .catch(fail)
          }
        >
          {t("igTokenClear")}
        </HelpButton>
      </div>
      <p className="footnote" role="status">
        {info.secret ? t("igTokenSaved") : t("igTokenMissing")}
      </p>

      <div className="toolbar">
        <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Integrations.014"
          className="primary"
          disabled={busy}
          aria-label={`${t("igSave")}: ${title}`}
          onClick={save}
        >
          {t("igSave")}
        </HelpButton>
        <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (dirty) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="Integrations.015"
          disabled={busy || dirty}
          title={dirty ? t("igTestFirst") : undefined}
          aria-label={`${t("igTest")}: ${title}`}
          onClick={() =>
            void act<IntegrationTestResult>("integrationTest", { id: info.id })
              .then((r) => {
                setStatus({ ok: r.ok, text: localizedMessage(r.message), phase: r.phase });
                reload();
              })
              .catch(fail)
          }
        >
          {t("igTest")}
        </HelpButton>
      </div>
      {status && (
        <p
          className={status.ok ? "ig-ok" : "error-text"}
          role={status.ok ? "status" : "alert"}
        >
          {status.text}
        </p>
      )}
      {status?.phase && (
        <ol className="footnote" aria-label={t("igDiagnosticStages")}>
          {(["setup", "network", "provider"] as const).map((phase, index, phases) => {
            const reached = status.phase === "success" ? phases.length : phases.indexOf(status.phase!);
            return <li key={phase}>{t(`igDiagnostic_${phase}`)} · {t(index < reached ? "igDiagnosticPassed" : index === reached ? "igDiagnosticFailed" : "igDiagnosticSkipped")}</li>;
          })}
        </ol>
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
