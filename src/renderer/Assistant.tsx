import { useEffect, useState } from "react";
import type {
  AssistantApplyResult,
  Plan,
  PlanCell,
  PlanColumn,
  PlanFact,
  PlanStep,
} from "../shared/assistant";
import type { IntegrationList } from "../shared/integrations";
import type { Key } from "./i18n";
import { Table, useUI } from "./ui";

// Страница «AI-помощник»: запрос → план из действий программы → предпросмотр → шаги. План только
// читает данные; меняющий шаг идёт отдельной кнопкой и после подтверждения.
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const examples: Key[] = [
  "asEx1",
  "asEx2",
  "asEx3",
  "asEx4",
  "asEx5",
  "asEx6",
  "asEx7",
  "asEx8",
];

export function AssistantPage() {
  const { t, act, busy, money, quantity, confirm, navigate } = useUI();
  const [query, setQuery] = useState("");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [outcome, setOutcome] = useState("");
  const [error, setError] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  // Внешняя модель необязательна: переключатель виден, только если она подключена и включена.
  const [modelReady, setModelReady] = useState(false);
  const [useModel, setUseModel] = useState(false);
  useEffect(() => {
    void window.storeflow
      .call<IntegrationList>("integrations", {})
      .then((list) => {
        const llm = list.items.find((i) => i.id === "llm");
        const cfg = llm?.config as { baseUrl?: string; model?: string } | undefined;
        setModelReady(Boolean(llm?.enabled && cfg?.baseUrl && cfg?.model));
      })
      .catch(() => setModelReady(false));
  }, []);

  const fmt = (value: PlanCell, kind: PlanColumn["kind"] | PlanFact["kind"]) => {
    if (value === null || value === "") return "—";
    if (typeof value === "string")
      return kind === "date" ? new Date(value).toLocaleDateString() : value;
    switch (kind) {
      case "money":
        return money(value);
      case "qty":
        return quantity(value);
      case "percent":
        return `${quantity(value * 10)}%`;
      default:
        return String(value);
    }
  };

  const ask = (text: string) => {
    const q = text.trim();
    if (!q) return;
    setQuery(q);
    setOutcome("");
    setError("");
    void act<Plan>("assistantPlan", { query: q, useModel: modelReady && useModel })
      .then((p) => {
        setPlan(p);
        setHistory((h) => [q, ...h.filter((x) => x !== q)].slice(0, 8));
      })
      .catch((e) => setError(message(e)));
  };

  const run = async (step: PlanStep) => {
    if (step.kind === "navigate" && step.section) {
      navigate(step.section);
      return;
    }
    if (!step.call) return;
    if (
      step.kind === "write" &&
      !(await confirm(`${step.label}. ${step.detail ?? ""}`))
    )
      return;
    try {
      const result = await act<unknown>(step.call.action, step.call.input);
      if (step.kind === "write") {
        const r = result as AssistantApplyResult;
        setOutcome(
          `${t("asDrafts")}: ${r.created.length}` +
            (r.created.length
              ? ` (${t("asDraftNumbers")}: ${r.created.join(", ")})`
              : "") +
            (r.skipped ? `; ${t("asDraftsSkipped")}: ${r.skipped}` : ""),
        );
      } else if (typeof result === "string") {
        setOutcome(`${t("asSaved")}: ${result}`);
      }
    } catch (e) {
      setError(message(e));
    }
  };

  return (
    <div className="assistant-page">
      <section className="panel">
        <p className="footnote">{t("asIntro")}</p>
        <label className="field">
          <span>{t("asQuery")}</span>
          <textarea
            aria-label={t("asQuery")}
            rows={2}
            maxLength={500}
            value={query}
            placeholder={t("asQueryHint")}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                ask(query);
              }
            }}
          />
        </label>
        <div className="toolbar">
          <button
            className="primary"
            disabled={busy || !query.trim()}
            onClick={() => ask(query)}
          >
            {t("asMake")}
          </button>
          {modelReady && (
            <label className="inline-check">
              <input
                type="checkbox"
                checked={useModel}
                onChange={(e) => setUseModel(e.target.checked)}
              />
              {t("asModel")}
            </label>
          )}
        </div>
        <p className="footnote">{t(modelReady ? "asModelHint" : "asNoModel")}</p>
        <h3 className="as-heading">{t("asExamples")}</h3>
        <div className="as-examples">
          {examples.map((k) => (
            <button key={k} disabled={busy} onClick={() => ask(t(k))}>
              {t(k)}
            </button>
          ))}
        </div>
        {history.length > 0 && (
          <>
            <h3 className="as-heading">{t("asHistory")}</h3>
            <div className="as-examples">
              {history.map((h) => (
                <button key={h} disabled={busy} onClick={() => ask(h)}>
                  {h}
                </button>
              ))}
            </div>
          </>
        )}
      </section>

      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {outcome && (
        <p className="notice" role="status">
          {outcome}
        </p>
      )}

      {plan && (
        <section className="panel as-plan" aria-label={t("asPlan")}>
          <div className="as-plan-head">
            <h2>{plan.title}</h2>
            {plan.recognized && (
              <span className="badge">
                {t(`asEngine_${plan.engine}` as Key)}
              </span>
            )}
          </div>
          {plan.warnings.map((w) => (
            <p key={w} className="notice">
              {w}
            </p>
          ))}
          {plan.params.length > 0 && (
            <>
              <h3 className="as-heading">{t("asUnderstood")}</h3>
              <dl className="as-params">
                {plan.params.map((p) => (
                  <div key={p.label}>
                    <dt>{p.label}</dt>
                    <dd>{p.value}</dd>
                  </div>
                ))}
              </dl>
            </>
          )}
          {plan.facts.length > 0 && (
            <ul className="as-facts">
              {plan.facts.map((f) => (
                <li key={f.label}>
                  <span>{f.label}</span>
                  <strong>{fmt(f.value, f.kind)}</strong>
                </li>
              ))}
            </ul>
          )}
          {plan.preview && (
            <>
              <h3 className="as-heading">
                {t("asPreview")} · {t("asRows")}: {plan.preview.total}
              </h3>
              <Table
                headers={plan.preview.columns.map((c) => c.label)}
                rows={plan.preview.rows.map((row) =>
                  row.map((v, i) => fmt(v, plan.preview!.columns[i].kind)),
                )}
              />
            </>
          )}
          {plan.steps.length > 0 && (
            <>
              <h3 className="as-heading">{t("asSteps")}</h3>
              <ol className="as-steps">
                {plan.steps.map((s, i) => (
                  <li key={i} className={`as-step ${s.kind}`}>
                    <span className="badge">
                      {t(
                        (s.kind === "read"
                          ? "asStepRead"
                          : s.kind === "file"
                            ? "asStepFile"
                            : s.kind === "write"
                              ? "asStepWrite"
                              : "asStepNavigate") as Key,
                      )}
                    </span>
                    <span className="as-step-label">{s.label}</span>
                    {s.kind !== "read" && (
                      <button
                        className={s.kind === "write" ? "primary" : ""}
                        disabled={busy}
                        aria-label={`${
                          s.kind === "navigate"
                            ? t("asOpen")
                            : s.kind === "write"
                              ? t("asRun")
                              : t("asSave")
                        }: ${s.label}`}
                        onClick={() => void run(s)}
                      >
                        {s.kind === "navigate"
                          ? t("asOpen")
                          : s.kind === "write"
                            ? t("asRun")
                            : t("asSave")}
                      </button>
                    )}
                  </li>
                ))}
              </ol>
            </>
          )}
        </section>
      )}
    </div>
  );
}
