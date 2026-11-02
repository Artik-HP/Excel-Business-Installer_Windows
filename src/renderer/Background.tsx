import { HelpButton } from "./HoverHelp";
import { GuidedInput } from "./guidance";
import { useEffect, useState } from "react";
import { Field, useUI, errorText } from "./ui";
type Status = { enabled: boolean; available: boolean; taskName: string };
export function BackgroundPanel() {
  const { t, act, busy, confirm } = useUI();
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    void window.storeflow
      .call<Status>("backgroundStatus", {})
      .then((s) => {
        if (live) setStatus(s);
      })
      .catch((e) => {
        if (live) setError(errorText(e));
      });
    return () => {
      live = false;
    };
  }, []);
  return (
    <section className="panel">
      <h2>{t("bgTitle")}</h2>
      <p className="footnote">{t("bgHelp")}</p>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {status && (
        <>
          <Field label={t("bgEnable")}>
            <GuidedInput data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!status.available) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="Background.001"
              type="checkbox"
              checked={status.enabled}
              disabled={busy || !status.available}
              onChange={(e) =>
                void act<Status>("backgroundSet", { enabled: e.target.checked })
                  .then(setStatus)
                  .catch((e) => setError(errorText(e)))
              }
            />
          </Field>
          <p>{status.available ? status.taskName : t("bgInstalledOnly")}</p>
        </>
      )}
      <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Background.002"
        disabled={busy}
        onClick={() =>
          void confirm(t("bgQuitConfirm"))
            .then((ok) => (ok ? act("backgroundQuit") : undefined))
            .catch((e) => setError(errorText(e)))
        }
      >
        {t("bgQuit")}
      </HelpButton>
    </section>
  );
}
