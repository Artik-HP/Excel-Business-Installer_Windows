import { HelpSelect } from "./HoverHelp";
import { HelpButton } from "./HoverHelp";
import { GuidedInput, GuidedTextarea } from "./guidance";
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
  type ChatUsage,
  type EditPreview,
  type FileEditProposal,
} from "../shared/assistant-chat";
import type { Key } from "./i18n";
import { Table, useUI, errorText } from "./ui";
import { ErrorAdvice, HelpTooltip, OperationReminder, useGuidance } from "./guidance";

type WorkbookMode = "preserve" | "values";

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
  "asEx9",
  "asEx10",
  "asEx11",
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
          {a.revision !== undefined && (
            <small className="badge">
              {t("asAttachRevision")}: {a.revision}
            </small>
          )}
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
            <button data-help-id="Assistant.001"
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
  const guidance = useGuidance();
  const { t, act, busy, money, quantity, confirm, navigate, data, session, bannerError } =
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
  const [usage, setUsage] = useState<ChatUsage>();
  // Прикреплённые, но ещё не отправленные файлы; после ответа уходят в историю сообщения.
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [dragging, setDragging] = useState(false);
  const [workspaceView, setWorkspaceView] = useState<"chat" | "preview">(
    "chat",
  );
  const [reviewing, setReviewing] = useState(false);
  const [reviewError, setReviewError] = useState("");
  const [requestedMode, setRequestedMode] = useState<WorkbookMode | null>(null);
  const editPending = useRef(false);
  const pending = useRef(false);
  const stepPending = useRef(false);
  const generation = useRef(0);
  const chatLog = useRef<HTMLDivElement>(null);
  const queryInput = useRef<HTMLTextAreaElement>(null);
  const chatMode = mode !== "plan";
  // Фокус возвращается в поле, когда оно снова доступно: пока ждём ответа или читаем файл,
  // оно заблокировано, и кадр анимации может наступить раньше, чем React снимет блокировку.
  const refocus = useRef(false);
  useEffect(() => {
    if (refocus.current && !busy && !sending && !reviewing) {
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
    setUsage(undefined);
    setAttachments([]);
    setHistory([]);
    setOutcome("");
    setError("");
    setReviewError("");
    setRequestedMode(null);
    setWorkspaceView("chat");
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
    if (!q || pending.current || editPending.current || busy) return;
    pending.current = true;
    setSending(true);
    setUsage(undefined);
    const token = generation.current;
    setQuery(q);
    setOutcome("");
    setError("");
    setPlan(null);
    setEdit(null);
    setReviewError("");
    setRequestedMode(null);
    let showResult = false;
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
        showResult = !!p || ("messages" in result && !!result.edit);
        if ("messages" in result) {
          setMessages(result.messages);
          setUsage(result.usage);
          setEdit(result.edit);
          setQuery("");
          setAttachments([]);
          if (result.edit || result.plan) setWorkspaceView("preview");
        }
        setPlan(p);
        if (p) setWorkspaceView("preview");
        setHistory((h) => [q, ...h.filter((x) => x !== q)].slice(0, 8));
      })
      .catch((e) => {
        if (token === generation.current) setError(message(e));
      })
      .finally(() => {
        pending.current = false;
        setSending(false);
        if (
          token === generation.current &&
          (!showResult || !window.matchMedia("(max-width: 1100px)").matches)
        )
          focusInput();
      });
  };

  const clearChat = async () => {
    if (!(await confirm(t("asClearConfirm")))) return;
    try {
      await act("assistantHistoryClear", {});
      setMessages([]);
      setUsage(undefined);
      setAttachments([]);
      setPlan(null);
      setEdit(null);
      setHistory([]);
      setOutcome("");
      setError("");
      setQuery("");
      setReviewError("");
      setRequestedMode(null);
      setWorkspaceView("chat");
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
    if(stepPending.current)return;
    stepPending.current=true;
    const token=generation.current;
    try {
      if(step.kind==="write" && !(await confirm(`${step.label}. ${step.detail ?? ""}`)))return;
      if(token!==generation.current)return;
      const result = await act<unknown>(step.call.action, step.call.input);
      if(token!==generation.current)return;
      if(step.call.action==="bulkTransferPost") {
        setOutcome(t("btSent"));
        setPlan(null);
      } else if (step.call.action === "smartMovePost") {
        const run = result as { id: string; summary: { documents: number } };
        setOutcome(t("smRunDone").replace("{id}", run.id.slice(0, 8)).replace("{docs}", String(run.summary.documents)));
        setPlan(null);
      } else if (step.call.action === "smartMoveRevert") {
        setOutcome(t("smRevertDone"));
        setPlan(null);
      } else if (step.kind === "write") {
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
    } finally {
      stepPending.current=false;
    }
  };

  // Изменение применяется к исходному файлу заново и сохраняется новым файлом в выбранном месте.
  const saveEdit = async (proposal: FileEditProposal) => {
    if (editPending.current || reviewError) return;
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

  // Режим меняется только вместе с новым локальным предпросмотром. При ошибке старые
  // строки остаются видны для сравнения, но сохранить или продолжить их нельзя.
  const reviewEdit = async (
    proposal: FileEditProposal,
    workbookMode: WorkbookMode,
  ) => {
    if (editPending.current || busy || sending) return;
    editPending.current = true;
    setReviewing(true);
    setRequestedMode(workbookMode);
    setReviewError("");
    setOutcome("");
    const token = generation.current;
    const nextEdit = { ...proposal.edit, workbookMode };
    try {
      const preview = await act<EditPreview>("assistantEditReview", {
        id: proposal.id,
        edit: nextEdit,
      });
      if (token !== generation.current) return;
      if (preview.preservation !== workbookMode) {
        setReviewError(t("asEditModeUnsupported"));
        return;
      }
      setEdit({ ...proposal, edit: nextEdit, preview, error: undefined });
    } catch (e) {
      if (token === generation.current)
        setReviewError(`${t("asEditModeUnsupported")} ${message(e)}`);
    } finally {
      editPending.current = false;
      setReviewing(false);
    }
  };

  const continueEdit = async (proposal: FileEditProposal) => {
    if (
      editPending.current ||
      busy ||
      sending ||
      reviewError ||
      !proposal.preview
    )
      return;
    editPending.current = true;
    setReviewing(true);
    setError("");
    setOutcome("");
    const token = generation.current;
    try {
      const result = await act<ChatAttachment>("assistantEditContinue", {
        id: proposal.id,
        edit: proposal.edit,
      });
      if (token !== generation.current) return;
      setAttachments([result]);
      setEdit(null);
      setQuery("");
      setReviewError("");
      setRequestedMode(null);
      setWorkspaceView("chat");
      setOutcome(t("asEditContinued"));
      focusInput();
    } catch (e) {
      if (token === generation.current) setError(message(e));
    } finally {
      editPending.current = false;
      setReviewing(false);
    }
  };

  const hasPreview = !!(plan || edit);
  const workbookMode =
    requestedMode ??
    edit?.edit.workbookMode ??
    edit?.preview?.preservation ??
    (/\.xlsx$/i.test(edit?.name ?? "") ? "preserve" : "values");
  const editBlocked = busy || sending || reviewing || !!reviewError;

  return (
    <div className="assistant-page">
      <section className="panel as-settings">
        <div className="as-mode-row">
          <label className="field">
            <span>{t("asMode")}</span>
            <HelpSelect data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (sending) ? "Дождитесь завершения текущей операции." : (reviewing) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Assistant.002"
              aria-label={t("asMode")}
              value={mode}
              disabled={busy || sending || reviewing}
              onChange={(e) => {
                setMode(e.target.value as typeof mode);
                setPlan(null);
                setEdit(null);
                setOutcome("");
                setError("");
                setReviewError("");
                setRequestedMode(null);
                setWorkspaceView("chat");
              }}
            >
              <option value="auto" disabled={!modelReady}>
                {t("asModeAuto")}
              </option>
              <option value="chat" disabled={!modelReady}>
                {t("asModeChat")}
              </option>
              <option value="plan">{t("asModePlan")}</option>
            </HelpSelect>
          </label>
          <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (sending) ? "Дождитесь завершения текущей операции." : (reviewing) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Assistant.003"
            disabled={busy || sending || reviewing}
            onClick={() => void clearChat()}
          >
            {t("asNewChat")}
          </HelpButton>
        </div>
        {/* Одна строка: закрытые блоки — ссылки рядом с режимом, открытый занимает всю ширину ниже. */}
        <details
          className="as-support as-request-examples"
          open={mode === "plan"}
          key={mode}
        >
          <summary data-help-id="Assistant.004">{t("asExamples")}</summary>
          <div className="as-examples">
            {examples.map((k) => (
              <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (sending) ? "Дождитесь завершения текущей операции." : (reviewing) ? "Дождитесь завершения текущей операции." : ""} data-help-key={k} data-help-id="Assistant.005"
                key={k}
                disabled={busy || sending || reviewing}
                onClick={() => ask(t(k))}
              >
                {t(k)}
              </HelpButton>
            ))}
          </div>
          {history.length > 0 && (
            <>
              <h2 className="as-heading">{t("asHistory")}</h2>
              <div className="as-examples">
                {history.map((h) => (
                  <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (sending) ? "Дождитесь завершения текущей операции." : (reviewing) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Assistant.006"
                    key={h}
                    disabled={busy || sending || reviewing}
                    onClick={() => ask(h)}
                  >
                    {h}
                  </HelpButton>
                ))}
              </div>
            </>
          )}
        </details>
        {chatMode && (
          <details className="as-support as-file-examples">
            <summary data-help-id="Assistant.007">{t("asFileExamples")}</summary>
            <p className="footnote">{t("asAttachHint")}</p>
            <div className="as-examples">
              {(
                ["asFileExample1", "asFileExample2", "asFileExample3"] as const
              ).map((key) => (
                <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (sending) ? "Дождитесь завершения текущей операции." : (reviewing) ? "Дождитесь завершения текущей операции." : ""} data-help-key={key} data-help-id="Assistant.008"
                  key={key}
                  disabled={busy || sending || reviewing}
                  onClick={() => {
                    setQuery(t(key));
                    setWorkspaceView("chat");
                    focusInput();
                  }}
                >
                  {t(key)}
                </HelpButton>
              ))}
            </div>
          </details>
        )}
        <details className="as-privacy" open={!modelReady}>
          <summary data-help-id="Assistant.009">{t("asPrivacy")}</summary>
          <p className="footnote">{t("asIntro")}</p>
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

      <div
        className="as-view-switch"
        role="group"
        aria-label={t("asWorkspaceView")}
      >
        <button data-help-id="Assistant.010"
          aria-pressed={workspaceView === "chat" || !hasPreview}
          aria-controls="as-chat-workspace"
          onClick={() => {
            setWorkspaceView("chat");
            focusInput();
          }}
        >
          {t("asWorkspaceChat")}
        </button>
        <HelpButton data-help-disabled-reason={(!hasPreview) ? "Сначала получите актуальный предпросмотр без ошибок и выберите результат." : ""} data-help-id="Assistant.011"
          aria-pressed={workspaceView === "preview" && hasPreview}
          aria-controls={hasPreview ? "as-preview-workspace" : undefined}
          disabled={!hasPreview}
          onClick={() => setWorkspaceView("preview")}
        >
          {t("asWorkspaceResult")}
          {hasPreview ? " •" : ""}
        </HelpButton>
      </div>
      {error && error !== bannerError && (
        <div className="error-text as-workspace-notice" role="alert">
          {error}
          <ErrorAdvice message={error} />
        </div>
      )}
      {outcome && (
        <p className="notice as-workspace-notice" role="status">
          {outcome}
        </p>
      )}
      <div
        className={`as-workspace${hasPreview ? " has-preview" : ""}`}
        data-view={hasPreview ? workspaceView : "chat"}
      >
        <div className="panel as-chat-panel" id="as-chat-workspace">
          <section className="as-conversation" aria-label={t("asChatHistory")}>
            <h2 className="as-sr">
              {t(chatMode || messages.length ? "asChatHistory" : "asPlan")}
            </h2>
            <div
              className="as-chat-log"
              ref={chatLog}
              role="log"
              aria-live="polite"
              aria-label={t("asChatHistory")}
            >
              {!messages.length && !sending && (
                <p className="footnote as-chat-empty">
                  {t(chatMode ? "asChatEmpty" : "asPlanEmpty")}
                </p>
              )}
              {messages.map((m, i) => (
                <article key={i} className={`as-message ${m.role}`}>
                  <strong>
                    {t(m.role === "user" ? "asYou" : "asAssistant")}
                  </strong>
                  <p>{m.content}</p>
                  {m.role === "assistant" && (
                    <button data-help-id="Assistant.012"
                      type="button"
                      className="as-copy"
                      onClick={() => {
                        void act("assistantCopy", { text: m.content })
                          .then(() => setOutcome(t("asCopied")))
                          .catch((e) => setError(message(e)));
                      }}
                    >
                      {t("asCopy")}
                    </button>
                  )}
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
            {usage && (
              <p className="footnote" role="status">
                {t("asUsage")
                  .replace("{input}", String(usage.promptTokens))
                  .replace("{output}", String(usage.completionTokens))
                  .replace("{total}", String(usage.totalTokens))}
              </p>
            )}
          </section>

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
              if (!busy && !sending && !reviewing)
                attachDropped(e.dataTransfer.files);
            }}
          >
            {/* Вложения над полем, как в привычных мессенджерах: видно, что уйдёт с сообщением. */}
            {chatMode && attachments.length > 0 && (
              <AttachmentList
                items={attachments}
                remove={
                  sending || reviewing
                    ? undefined
                    : (a) =>
                        setAttachments((list) => list.filter((x) => x !== a))
                }
              />
            )}
            <label className="field">
              <span className="as-sr">
                {t(mode === "plan" ? "asQuery" : "asMessage")}
              </span>
              <GuidedTextarea data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (sending) ? "Дождитесь завершения текущей операции." : (reviewing) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Assistant.013"
                ref={queryInput}
                aria-label={t(mode === "plan" ? "asQuery" : "asMessage")}
                rows={2}
                maxLength={mode === "plan" ? 500 : 2000}
                disabled={busy || sending || reviewing}
                value={query}
                placeholder={t(
                  mode === "plan" ? "asQueryHint" : "asMessageHint",
                )}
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
            <div className="as-composer-actions">
              {chatMode && (
                <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (sending) ? "Дождитесь завершения текущей операции." : (reviewing) ? "Дождитесь завершения текущей операции." : (attachments.length >= CHAT_ATTACHMENTS) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="Assistant.014"
                  disabled={
                    busy ||
                    sending ||
                    reviewing ||
                    attachments.length >= CHAT_ATTACHMENTS
                  }
                  onClick={() =>
                    attach(() =>
                      act<ChatAttachment[] | null>("assistantAttach"),
                    )
                  }
                >
                  <Paperclip size={16} aria-hidden />
                  {t("asAttach")}
                </HelpButton>
              )}
              {modelReady && mode === "plan" && (
                <label className="inline-check">
                  <GuidedInput data-help-id="Assistant.015"
                    type="checkbox"
                    checked={useModel}
                    onChange={(e) => setUseModel(e.target.checked)}
                  />
                  {t("asModel")}
                </label>
              )}
              <span className="footnote as-send-hint">
                {dragging ? (
                  <span role="status">{t("asDropHere")}</span>
                ) : (
                  t("asSendHint")
                )}
              </span>
              <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (sending) ? "Дождитесь завершения текущей операции." : (reviewing) ? "Дождитесь завершения текущей операции." : ((!query.trim() && !(chatMode && attachments.length))) ? "Заполните обязательные значения этой формы и проверьте их допустимость." : ""} data-help-id="Assistant.016"
                className="primary"
                disabled={
                  busy ||
                  sending ||
                  reviewing ||
                  (!query.trim() && !(chatMode && attachments.length))
                }
                onClick={() => ask(query)}
              >
                {t(mode === "plan" ? "asMake" : "asSend")}
              </HelpButton>
            </div>
          </section>
        </div>
        {hasPreview && (
          <aside
            className="as-results"
            id="as-preview-workspace"
            aria-label={t("asWorkspaceResult")}
          >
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
                <OperationReminder />
                <details className="as-explanation">
                  <summary data-help-id="Assistant.017">{guidance?.labels.explain ?? "Объяснить решение AI"}</summary>
                  <p>Показаны сведения сформированного плана и проверок программы. Это не скрытые рассуждения модели.</p>
                  <p><strong>{plan.title}</strong></p>
                  <dl>{plan.params.map((p, i) => <div key={i}><dt>{p.label}</dt><dd>{p.value}</dd></div>)}</dl>
                  {plan.facts.length > 0 && <ul>{plan.facts.map((f, i) => <li key={i}>{f.label}: {fmt(f.value, f.kind)}</li>)}</ul>}
                  <p>{plan.preview ? `В предпросмотре строк: ${plan.preview.rows.length} из ${plan.preview.total}. Количества и ограничения смотрите в таблице и подробностях действий.` : "Табличного расчёта для этого плана нет. Неуказанные данные и причины исключения неизвестны."}</p>
                  {plan.warnings.length > 0 && <p>Предупреждений в плане: {plan.warnings.length}. Они приведены выше полностью; проверьте их перед выполнением.</p>}
                  <HelpTooltip id="ai" />
                </details>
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
                        row.map((v, i) =>
                          fmt(v, plan.preview!.columns[i].kind),
                        ),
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
                          <details className="as-action-details"><summary data-help-id="Assistant.018">{guidance?.labels.details ?? "Подробности действия"}</summary>
                            <p>{s.detail ?? (s.kind === "read" ? "Результат чтения уже показан в плане; данные не изменены." : s.kind === "navigate" ? "Откроется указанный раздел программы." : s.kind === "file" ? "Откроется сохранение результата. Проверьте имя и место нового файла." : "Этот шаг изменяет данные. Сначала проверьте параметры плана и отдельное подтверждение.")}</p>
                          </details>
                          {s.kind !== "read" && (
                            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Assistant.019"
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
                            </HelpButton>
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
                {/\.xlsx$/i.test(edit.name) && (
                  <div className="as-export-mode">
                    <label className="field">
                      <span>{t("asEditMode")}</span>
                      <HelpSelect data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (sending) ? "Дождитесь завершения текущей операции." : (reviewing) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Assistant.020"
                        aria-label={t("asEditMode")}
                        value={workbookMode}
                        disabled={busy || sending || reviewing}
                        onChange={(e) =>
                          void reviewEdit(edit, e.target.value as WorkbookMode)
                        }
                      >
                        <option value="preserve">
                          {t("asEditModePreserve")}
                        </option>
                        <option value="values">{t("asEditModeValues")}</option>
                      </HelpSelect>
                    </label>
                    {reviewing && (
                      <p className="footnote" role="status">
                        {t("asEditReviewing")}
                      </p>
                    )}
                    {reviewError && (
                      <div className="as-review-error" role="alert">
                        <p>{reviewError}</p>
                        <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (sending) ? "Дождитесь завершения текущей операции." : (reviewing) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Assistant.021"
                          disabled={busy || sending || reviewing}
                          onClick={() => void reviewEdit(edit, workbookMode)}
                        >
                          {t("asEditReviewRetry")}
                        </HelpButton>
                      </div>
                    )}
                  </div>
                )}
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
                        <summary data-help-id="Assistant.022">{t("asEditExamples")}</summary>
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
                          <summary data-help-id="Assistant.023">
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
                    {/* Потеря формул и предупреждения видны сразу; общие пояснения — по раскрытию. */}
                    {edit.preview.kind === "table" &&
                      edit.preview.preservation !== "preserve" && (
                        <p className="footnote as-edit-warning">
                          {t("asEditValuesOnly")}
                        </p>
                      )}
                    {edit.preview.preservation === "preserve" &&
                      !!edit.preview.warnings?.length && (
                        <p className="footnote as-edit-warning">
                          {t("asEditPreserveWarnings")}
                        </p>
                      )}
                    <details className="as-edit-notes">
                      <summary data-help-id="Assistant.024">{t("asEditNotes")}</summary>
                      <p className="footnote">{t("asEditHint")}</p>
                      {/\.xlsx$/i.test(edit.name) && (
                        <p className="footnote">{t("asEditOriginalKept")}</p>
                      )}
                      {edit.preview.preservation === "preserve" && (
                        <p className="footnote">{t("asEditPreserveHint")}</p>
                      )}
                    </details>
                    <div className="toolbar as-edit-actions">
                      <HelpButton data-help-disabled-reason={(editBlocked) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="Assistant.025"
                        disabled={editBlocked}
                        onClick={() => void continueEdit(edit)}
                      >
                        {t("asEditContinue")}
                      </HelpButton>
                      <HelpButton data-help-disabled-reason={(editBlocked) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="Assistant.026"
                        className="primary"
                        disabled={editBlocked}
                        onClick={() => void saveEdit(edit)}
                      >
                        {t("asEditSave")}
                      </HelpButton>
                    </div>
                  </>
                )}
              </section>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
