import { useEffect, useRef, useState } from "react";
import { Paperclip, X } from "lucide-react";
import type {
  AssistantApplyResult,
  Plan,
  PlanCell,
  PlanColumn,
  PlanFact,
  PlanStep,
} from "../shared/assistant";
import {
  CHAT_ATTACHMENTS,
  type AssistantStatus,
  type ChatAttachment,
  type ChatHistory,
  type ChatMessage,
  type ChatResult,
  type FileEditProposal,
} from "../shared/assistant-chat";
import type { Key } from "./i18n";
import { Table, useUI, errorText } from "./ui";

// Страница «AI-помощник»: запрос → план из действий программы → предпросмотр → шаги. План только
// читает данные; меняющий шаг идёт отдельной кнопкой и после подтверждения.
const message = (e: unknown) => errorText(e);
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

// Вложение показывается именем и пометками; текст файла видит только модель.
function AttachmentList({
  items,
  remove,
}: {
  items: ChatAttachment[];
  remove?: (item: ChatAttachment) => void;
}) {
  const { t } = useUI();
  return (
    <ul className="as-attachments" aria-label={t("asAttachments")}>
      {items.map((a) => (
        <li key={a.name} className="as-attachment">
          <Paperclip size={14} aria-hidden />
          <span className="as-attachment-name">{a.name}</span>
          {(a.rows !== undefined || a.truncated) && (
            <small>
              {[
                a.rows !== undefined ? `${t("asAttachRows")}: ${a.rows}` : "",
                a.truncated ? t("asAttachTruncated") : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            </small>
          )}
          {remove && (
            <button
              type="button"
              className="as-attachment-remove"
              aria-label={`${t("asAttachRemove")}: ${a.name}`}
              onClick={() => remove(a)}
            >
              <X size={14} aria-hidden />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

export function AssistantPage() {
  const { t, act, busy, money, quantity, confirm, navigate, data, session } =
    useUI();
  const [query, setQuery] = useState("");
  const [plan, setPlan] = useState<Plan | null>(null);
  // Предложенное моделью изменение файла: предпросмотр уже посчитан локально.
  const [edit, setEdit] = useState<FileEditProposal | null>(null);
  const [outcome, setOutcome] = useState("");
  const [error, setError] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  // Внешняя модель необязательна: переключатель виден, только если она подключена и включена.
  const [modelReady, setModelReady] = useState(false);
  const [useModel, setUseModel] = useState(false);
  const [mode, setMode] = useState<"auto" | "chat" | "plan">("plan");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sending, setSending] = useState(false);
  // Прикреплённые, но ещё не отправленные файлы; после ответа уходят в историю сообщения.
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [dragging, setDragging] = useState(false);
  const pending = useRef(false);
  const generation = useRef(0);
  const chatLog = useRef<HTMLDivElement>(null);
  const queryInput = useRef<HTMLTextAreaElement>(null);
  const chatMode = mode !== "plan";
  // Фокус возвращается в поле, когда оно снова доступно: пока ждём ответа или читаем файл,
  // оно заблокировано, и кадр анимации может наступить раньше, чем React снимет блокировку.
  const refocus = useRef(false);
  useEffect(() => {
    if (refocus.current && !busy && !sending) {
      refocus.current = false;
      queryInput.current?.focus();
    }
  });
  const focusInput = () => {
    refocus.current = true;
    requestAnimationFrame(() => {
      if (refocus.current && !queryInput.current?.disabled) {
        refocus.current = false;
        queryInput.current?.focus();
      }
    });
  };
  useEffect(() => {
    const token = ++generation.current;
    setPlan(null);
    setEdit(null);
    setMessages([]);
    setAttachments([]);
    setHistory([]);
    setOutcome("");
    setError("");
    void Promise.all([
      window.storeflow.call<AssistantStatus>("assistantStatus", {}),
      window.storeflow.call<ChatHistory>("assistantHistory", {}),
    ])
      .then(([status, saved]) => {
        if (token !== generation.current) return;
        setModelReady(status.ready);
        setMode(status.ready ? "auto" : "plan");
        setMessages(saved.messages);
      })
      .catch((e) => {
        if (token === generation.current) setError(message(e));
      });
    return () => {
      generation.current++;
    };
  }, [data.demo, session.user?.id]);
  useEffect(() => {
    if (chatLog.current)
      chatLog.current.scrollTop = chatLog.current.scrollHeight;
  }, [messages, sending]);

  const fmt = (
    value: PlanCell,
    kind: PlanColumn["kind"] | PlanFact["kind"],
  ) => {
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

  // Файл с тем же именем заменяет прежний; сверх лимита файлы не добавляются.
  const merge = (list: ChatAttachment[], added: ChatAttachment[]) =>
    [
      ...list.filter((a) => !added.some((b) => b.name === a.name)),
      ...added,
    ].slice(0, CHAT_ATTACHMENTS);
  const attach = (
    request: (room: number) => Promise<ChatAttachment[] | null> | null,
  ) => {
    const room = CHAT_ATTACHMENTS - attachments.length;
    setError("");
    if (room <= 0) {
      setError(t("asAttachLimit"));
      return;
    }
    const call = request(room);
    if (!call) return;
    const token = generation.current;
    void call
      .then((added) => {
        if (token !== generation.current || !added?.length) return;
        if (added.length > room) setError(t("asAttachLimit"));
        setAttachments((list) => merge(list, added));
      })
      .catch((e) => {
        if (token === generation.current) setError(message(e));
      })
      .finally(focusInput);
  };
  const attachDropped = (dropped: FileList) =>
    attach((room) => {
      const paths = Array.from(dropped, (f) =>
        window.storeflow.pathForFile(f),
      ).filter(Boolean);
      if (!paths.length) return null;
      if (paths.length > room) setError(t("asAttachLimit"));
      return act<ChatAttachment[] | null>("assistantAttachPath", {
        paths: paths.slice(0, room),
      });
    });

  const ask = (text: string) => {
    const files = chatMode ? attachments : [];
    // Можно отправить только файлы: тогда сообщением служит стандартная просьба.
    const q = text.trim() || (files.length ? t("asAttachOnly") : "");
    if (!q || pending.current || busy) return;
    pending.current = true;
    setSending(true);
    const token = generation.current;
    setQuery(q);
    setOutcome("");
    setError("");
    setPlan(null);
    setEdit(null);
    const request =
      mode === "plan"
        ? act<Plan>("assistantPlan", {
            query: q.slice(0, 500),
            useModel: modelReady && useModel,
          })
        : act<ChatResult>("assistantChat", {
            message: q,
            mode,
            ...(files.length ? { attachments: files } : {}),
          });
    void request
      .then((result) => {
        if (token !== generation.current) return;
        const p = "messages" in result ? result.plan : result;
        if ("messages" in result) {
          setMessages(result.messages);
          setEdit(result.edit);
          setQuery("");
          setAttachments([]);
        }
        setPlan(p);
        setHistory((h) => [q, ...h.filter((x) => x !== q)].slice(0, 8));
      })
      .catch((e) => {
        if (token === generation.current) setError(message(e));
      })
      .finally(() => {
        pending.current = false;
        setSending(false);
        if (token === generation.current) focusInput();
      });
  };

  const clearChat = async () => {
    if (!(await confirm(t("asClearConfirm")))) return;
    try {
      await act("assistantHistoryClear", {});
      setMessages([]);
      setAttachments([]);
      setPlan(null);
      setEdit(null);
      setHistory([]);
      setOutcome("");
      setError("");
      setQuery("");
    } catch (e) {
      setError(message(e));
    }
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

  // Изменение применяется к исходному файлу заново и сохраняется новым файлом в выбранном месте.
  const saveEdit = async (proposal: FileEditProposal) => {
    setOutcome("");
    setError("");
    try {
      const saved = await act<{ file: string } | null>("assistantEditSave", {
        id: proposal.id,
        name: proposal.name,
        edit: proposal.edit,
      });
      if (saved) setOutcome(`${t("asSaved")}: ${saved.file}`);
    } catch (e) {
      setError(message(e));
    }
  };

  return (
    <div className="assistant-page">
      <section className="panel as-settings">
        <p className="footnote">{t("asIntro")}</p>
        <div className="as-mode-row">
          <label className="field">
            <span>{t("asMode")}</span>
            <select
              aria-label={t("asMode")}
              value={mode}
              disabled={busy || sending}
              onChange={(e) => {
                setMode(e.target.value as typeof mode);
                setPlan(null);
                setEdit(null);
                setOutcome("");
                setError("");
              }}
            >
              <option value="auto" disabled={!modelReady}>
                {t("asModeAuto")}
              </option>
              <option value="chat" disabled={!modelReady}>
                {t("asModeChat")}
              </option>
              <option value="plan">{t("asModePlan")}</option>
            </select>
          </label>
          <button disabled={busy || sending} onClick={() => void clearChat()}>
            {t("asNewChat")}
          </button>
        </div>
        <details className="as-privacy" open={!modelReady}>
          <summary>{t("asPrivacy")}</summary>
          <p className="footnote">
            {t(
              !modelReady
                ? "asNoModel"
                : mode === "plan"
                  ? "asModelHint"
                  : "asChatPrivacy",
            )}
          </p>
        </details>
      </section>
      <details className="panel as-support" open={mode === "plan"} key={mode}>
        <summary>{t("asExamples")}</summary>
        <div className="as-examples">
          {examples.map((k) => (
            <button key={k} disabled={busy} onClick={() => ask(t(k))}>
              {t(k)}
            </button>
          ))}
        </div>
        {history.length > 0 && (
          <>
            <h2 className="as-heading">{t("asHistory")}</h2>
            <div className="as-examples">
              {history.map((h) => (
                <button key={h} disabled={busy} onClick={() => ask(h)}>
                  {h}
                </button>
              ))}
            </div>
          </>
        )}
      </details>

      {(mode !== "plan" || messages.length > 0 || sending) && (
        <section
          className="panel as-conversation"
          aria-label={t("asChatHistory")}
        >
          <h2>{t("asChatHistory")}</h2>
          <div
            className="as-chat-log"
            ref={chatLog}
            role="log"
            aria-live="polite"
            aria-label={t("asChatHistory")}
          >
            {!messages.length && !sending && (
              <p className="footnote as-chat-empty">{t("asChatEmpty")}</p>
            )}
            {messages.map((m, i) => (
              <article key={i} className={`as-message ${m.role}`}>
                <strong>
                  {t(m.role === "user" ? "asYou" : "asAssistant")}
                </strong>
                <p>{m.content}</p>
                {m.attachments?.length ? (
                  <AttachmentList items={m.attachments} />
                ) : null}
              </article>
            ))}
            {sending && mode !== "plan" && query && (
              <article className="as-message user">
                <strong>{t("asYou")}</strong>
                <p>{query}</p>
                {attachments.length > 0 && (
                  <AttachmentList items={attachments} />
                )}
              </article>
            )}
            {sending && <p role="status">{t("asThinking")}</p>}
          </div>
        </section>
      )}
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
      {edit && (
        <section
          className="panel as-plan as-edit"
          aria-label={`${t("asEdit")}: ${edit.name}`}
        >
          <div className="as-plan-head">
            <h2>
              {t("asEdit")}: {edit.name}
            </h2>
            {edit.preview?.sheet && (
              <span className="badge">{edit.preview.sheet}</span>
            )}
          </div>
          {edit.error || !edit.preview ? (
            <p className="notice">{errorText(edit.error ?? "")}</p>
          ) : (
            <>
              <ul className="as-facts">
                <li>
                  <span>
                    {t(
                      edit.preview.kind === "table"
                        ? "asEditRows"
                        : "asEditLines",
                    )}
                  </span>
                  <strong>
                    {edit.preview.before} → {edit.preview.after}
                  </strong>
                </li>
                {edit.preview.replaced !== undefined && (
                  <li>
                    <span>{t("asEditReplaced")}</span>
                    <strong>{edit.preview.replaced}</strong>
                  </li>
                )}
                {edit.preview.steps.map((s, i) => (
                  <li key={i}>
                    <span>{errorText(s.label)}</span>
                    <strong>{s.changed + s.removed + s.added}</strong>
                  </li>
                ))}
              </ul>
              <h3 className="as-heading">{t("asEditPreview")}</h3>
              {!!edit.preview.examples?.length && (
                <details className="as-edit-sheet">
                  <summary>{t("asEditExamples")}</summary>
                  <Table
                    headers={[
                      t("asRows"),
                      t("asEditColumn"),
                      t("asEditBefore"),
                      t("asEditAfter"),
                    ]}
                    rows={edit.preview.examples.map((e) => [
                      String(e.row),
                      e.column,
                      e.before,
                      e.after,
                    ])}
                  />
                </details>
              )}
              {!!edit.preview.errors && (
                <p className="notice" role="status">
                  {t("asEditErrors")}: {edit.preview.errors}
                </p>
              )}
              {edit.preview.warnings?.map((warning, i) => (
                <p className="notice" key={i}>
                  {errorText(warning)}
                </p>
              ))}
              {edit.preview.sheets?.length ? (
                edit.preview.sheets.map((sheet, i) => (
                  <details key={i} open className="as-edit-sheet">
                    <summary>
                      {sheet.name} · {t(`asSheet_${sheet.action}`)} ·{" "}
                      {sheet.before} → {sheet.after}
                    </summary>
                    {!!sheet.headers.length && (
                      <Table headers={sheet.headers} rows={sheet.rows} />
                    )}
                  </details>
                ))
              ) : edit.preview.kind === "table" ? (
                <Table
                  headers={edit.preview.headers}
                  rows={edit.preview.rows}
                />
              ) : (
                <pre className="as-edit-text">{edit.preview.text}</pre>
              )}
              <div className="toolbar">
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => void saveEdit(edit)}
                >
                  {t("asEditSave")}
                </button>
              </div>
              <p className="footnote">{t("asEditHint")}</p>
              {edit.preview.kind === "table" && (
                <p className="footnote">{t("asEditValuesOnly")}</p>
              )}
            </>
          )}
        </section>
      )}
      <section
        className={`panel as-composer${dragging ? " dragging" : ""}`}
        // Файлы принимаются только в режимах с моделью: планировщик их не читает.
        onDragOver={(e) => {
          if (!chatMode || !e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null))
            setDragging(false);
        }}
        onDrop={(e) => {
          if (!chatMode) return;
          e.preventDefault();
          setDragging(false);
          if (!busy && !sending) attachDropped(e.dataTransfer.files);
        }}
      >
        <label className="field">
          <span>{t(mode === "plan" ? "asQuery" : "asMessage")}</span>
          <textarea
            ref={queryInput}
            aria-label={t(mode === "plan" ? "asQuery" : "asMessage")}
            rows={2}
            maxLength={mode === "plan" ? 500 : 2000}
            disabled={busy || sending}
            value={query}
            placeholder={t(mode === "plan" ? "asQueryHint" : "asMessageHint")}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                ask(query);
              }
            }}
          />
        </label>
        {chatMode && attachments.length > 0 && (
          <AttachmentList
            items={attachments}
            remove={
              sending
                ? undefined
                : (a) => setAttachments((list) => list.filter((x) => x !== a))
            }
          />
        )}
        <div className="toolbar">
          <button
            className="primary"
            disabled={
              busy ||
              sending ||
              (!query.trim() && !(chatMode && attachments.length))
            }
            onClick={() => ask(query)}
          >
            {t(mode === "plan" ? "asMake" : "asSend")}
          </button>
          {chatMode && (
            <button
              disabled={
                busy || sending || attachments.length >= CHAT_ATTACHMENTS
              }
              onClick={() =>
                attach(() => act<ChatAttachment[] | null>("assistantAttach"))
              }
            >
              <Paperclip size={16} aria-hidden />
              {t("asAttach")}
            </button>
          )}
          {modelReady && mode === "plan" && (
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
        <p className="footnote">
          {t("asSendHint")}
          {chatMode && (
            <>
              <br />
              {t(dragging ? "asDropHere" : "asAttachHint")}
            </>
          )}
        </p>
        {chatMode && (
          <details className="as-support as-file-examples">
            <summary>{t("asFileExamples")}</summary>
            <div className="as-examples">
              {(
                ["asFileExample1", "asFileExample2", "asFileExample3"] as const
              ).map((key) => (
                <button
                  key={key}
                  disabled={busy || sending}
                  onClick={() => {
                    setQuery(t(key));
                    queryInput.current?.focus();
                  }}
                >
                  {t(key)}
                </button>
              ))}
            </div>
          </details>
        )}
      </section>
    </div>
  );
}
