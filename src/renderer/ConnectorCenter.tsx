import { useEffect, useState } from "react";
import { connectorNames, connectorOperations, connectorOperationNames, connectorMutationOperations, notificationEvents, type ConnectorInfo, type ConnectorList, type ConnectorConfig, type ConnectorId, type ConnectorResult, type NotificationEvent } from "../shared/connectors";
import { Field, Table, useUI, errorText } from "./ui";
import { HelpButton } from "./HoverHelp";

const statuses = { disabled: "Выключено", unconfigured: "Требуется настройка", pending: "Ожидает проверки", connected: "Соединение проверено", error: "Ошибка последнего запроса" };
const eventNames: Record<NotificationEvent, string> = { import: "Импорт", transfer: "Перемещение", backup: "Резервная копия", sync: "Синхронизация", error: "Ошибка", lowStock: "Критический остаток", task: "Новая задача" };
const fields: Record<ConnectorId, [keyof ConnectorConfig, string, string][]> = {
  onec: [["baseUrl", "Адрес OData 1С", "https://ваш-сервер/база/odata/standard.odata"], ["entity", "Сущность номенклатуры или регистра", "Catalog_Номенклатура"], ["keyField", "Поле уникального ключа", "Ref_Key"], ["nameField", "Поле наименования", "Description"], ["quantityField", "Поле количества (если есть)", ""]],
  github: [["owner", "Владелец GitHub", ""], ["repo", "Репозиторий", ""]],
  vercel: [["teamId", "ID команды (если нужен)", ""], ["projectId", "ID проекта", ""], ["resourceId", "ID deployment для журнала", ""]],
  slack: [["channel", "ID канала для уведомлений", ""]],
  linear: [["teamId", "UUID команды для задач", ""]],
  northflank: [["projectId", "ID проекта", ""], ["resourceId", "ID сервиса", ""]],
  neon: [["baseUrl", "Адрес защищённого Neon backend", ""], ["resourceId", "ID снимка для получения", ""]],
  docker: [["resourceId", "Имя или ID локального контейнера", ""]],
};

export function ConnectorCenter() {
  const [list, setList] = useState<ConnectorList | null>(null), [error, setError] = useState(""), [selected, setSelected] = useState<ConnectorId>("github");
  const reload = () => window.storeflow.call<ConnectorList>("connectorList", {}).then(setList);
  useEffect(() => {
    let active = true;
    void window.storeflow.call<ConnectorList>("connectorList", {}).then(value => { if (active) setList(value); }).catch(e => { if (active) setError(errorText(e)); });
    return () => { active = false; };
  }, []);
  return <section className="panel" aria-label="Центр интеграций">
    <h2>Центр интеграций</h2>
    <p className="footnote">Подключения необязательны. Сохранённый токен ещё не подтверждает доступ: выполните проверку соединения. Записи во внешние сервисы требуют отдельного подтверждения.</p>
    {error && <p role="alert" className="error-text">{error}</p>}
    <Field label="Сервис"><select data-help-id="ConnectorCenter.001" data-help-topic="integration" value={selected} onChange={e => setSelected(e.target.value as ConnectorId)}>
      {list?.items.map(info => <option key={info.id} value={info.id}>{connectorNames[info.id]} — {statuses[info.status]}</option>)}
    </select></Field>
    {list && <ConnectorEditor key={selected} info={list.items.find(v => v.id === selected)!} encryption={list.encryption} reload={reload} />}
  </section>;
}

function ConnectorEditor({ info, encryption, reload }: { info: ConnectorInfo; encryption: boolean; reload: () => Promise<void> }) {
  const { act, confirm, busy, data } = useUI();
  const [config, setConfig] = useState(info.config), [enabled, setEnabled] = useState(info.enabled), [token, setToken] = useState("");
  const [operation, setOperation] = useState("test"), [result, setResult] = useState<ConnectorResult | null>(null), [working, setWorking] = useState(false);
  const [message, setMessage] = useState(""), [title, setTitle] = useState(""), [description, setDescription] = useState(""), [snapshotText, setSnapshotText] = useState(""), [event, setEvent] = useState<NotificationEvent>("error");
  const dirty = enabled !== info.enabled || JSON.stringify(config) !== JSON.stringify(info.config), locked = busy || working;
  const patch = (key: keyof ConnectorConfig, value: unknown) => setConfig(current => ({ ...current, [key]: value }));
  const task = async (action: () => Promise<unknown>) => {
    setWorking(true);
    try { await action(); await reload(); }
    catch (error) { setResult({ ok: false, message: errorText(error) }); }
    finally { setWorking(false); }
  };
  const execute = async () => {
    const mutation = connectorMutationOperations.has(operation);
    if (mutation && !(await confirm(`«${connectorOperationNames[operation]}» в ${connectorNames[info.id]}? Проверьте выбранный сервис, адресата и содержимое формы. Данные будут переданы внешнему сервису.`))) return;
    await task(async () => {
      const payload = info.id === "slack" && operation === "notify" ? { message, event } : info.id === "linear" && operation === "createIssue" ? { title, description } : info.id === "neon" && operation === "import" ? { snapshotId: config.resourceId, snapshot: JSON.parse(snapshotText) as Record<string, unknown> } : info.id === "onec" && operation === "preview" ? { existing: data.products.slice(0, 5000).map(product => ({ key: product.sku, name: product.name })) } : {};
      const answer = await act<ConnectorResult>("connectorRun", { id: info.id, operation, payload, confirmed: mutation });
      setResult(answer);
    });
  };
  return <div>
    <p role="status"><strong>{statuses[info.status]}</strong>{info.lastCheck ? ` · ${new Date(info.lastCheck.at).toLocaleString()}` : ""}</p>
    {info.id === "onec" && <p className="notice">Поддерживается опубликованный OData v3 интерфейс 1С:Предприятие 8.3.5+. Названия сущностей и полей зависят от конфигурации. Чтение и сопоставление не проводят документы и не меняют склад. Запись в 1С пока не поддерживается.</p>}
    {info.id === "neon" && <p className="notice">Введите адрес установленного владельцем Neon backend из server/neon-bridge. Строка PostgreSQL DATABASE_URL хранится только на сервере. Отправляйте лишь разрешённые JSON-снимки без секретов. Эти снимки не заменяют резервную копию локальной базы.</p>}
    {info.id === "docker" && <p className="notice">Нужен Docker Desktop на этом компьютере. Доступны только фиксированные команды для указанного контейнера. Docker не требуется для обычной работы StoreFlow.</p>}
    <label className="inline-check"><input data-help-id="ConnectorCenter.002" data-help-topic="integration" type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />Подключение включено</label>
    <div className="form-grid">{fields[info.id].map(([key, label, placeholder]) => <Field key={key} label={label}><input data-help-id="ConnectorCenter.003" data-help-topic="integration" value={String(config[key])} maxLength={key === "baseUrl" ? 500 : 200} placeholder={placeholder} onChange={e => patch(key, e.target.value)} autoComplete="off" spellCheck={false} /></Field>)}
      {info.id !== "docker" && <Field label="Способ передачи секрета"><select data-help-id="ConnectorCenter.004" data-help-topic="integration" value={config.auth} onChange={e => patch("auth", e.target.value)}><option value="bearer">Bearer (OAuth / сервисный токен)</option><option value="raw">Токен как заголовок Authorization (Linear API key)</option><option value="basic">Basic (Base64 логин:пароль для 1С)</option></select></Field>}
    </div>
    {info.id === "slack" && <><Field label="Минимальный интервал уведомлений, секунд"><input data-help-id="ConnectorCenter.005" data-help-topic="integration" type="number" min={1} max={86400} value={config.minSeconds} onChange={e => patch("minSeconds", Number(e.target.value))} /></Field><fieldset><legend>Разрешённые уведомления</legend>{notificationEvents.map(kind => <label className="inline-check" key={kind}><input data-help-id="ConnectorCenter.006" data-help-topic="integration" type="checkbox" checked={config.events.includes(kind)} onChange={e => patch("events", e.target.checked ? [...config.events, kind] : config.events.filter(v => v !== kind))} />{eventNames[kind]}</label>)}</fieldset></>}
    <div className="toolbar"><HelpButton data-help-disabled-reason="Дождитесь завершения операции, сохраните изменения и проверьте необходимые права и заполнение формы." data-help-id="ConnectorCenter.007" data-help-topic="integration" disabled={locked || !dirty} onClick={() => void task(async () => { await act("connectorSave", { id: info.id, enabled, config }); setResult({ ok: true, message: "Настройки сохранены. Выполните новую проверку соединения" }); })}>Сохранить настройки</HelpButton>
      <HelpButton data-help-disabled-reason="Дождитесь завершения операции, сохраните изменения и проверьте необходимые права и заполнение формы." data-help-id="ConnectorCenter.008" data-help-topic="integration" disabled={locked || (!info.enabled && !info.secret)} onClick={() => void task(async () => { await act("connectorDisconnect", { id: info.id }); setEnabled(false); setToken(""); setResult({ ok: true, message: "Подключение выключено; секрет удалён с этого компьютера" }); })}>Отключить и удалить токен</HelpButton></div>
    {info.id !== "docker" && <div className="form-grid"><Field label={info.secret ? "Новый секрет (сейчас сохранён зашифрованный)" : "Секрет доступа"}><input data-help-id="ConnectorCenter.009" data-help-topic="integration" type="password" value={token} maxLength={4000} autoComplete="new-password" onChange={e => setToken(e.target.value)} /></Field><HelpButton data-help-disabled-reason="Дождитесь завершения операции, сохраните изменения и проверьте необходимые права и заполнение формы." data-help-id="ConnectorCenter.010" data-help-topic="integration" disabled={locked || !encryption || !token.trim()} onClick={() => void task(async () => { await act("connectorSecretSet", { id: info.id, value: token }); setToken(""); setResult({ ok: true, message: "Секрет зашифрован Windows. Выполните новую проверку соединения" }); })}>Сохранить секрет</HelpButton></div>}
    {!encryption && info.id !== "docker" && <p className="notice">Шифрование Windows недоступно: сохранение секрета отключено.</p>}
    <Field label="Операция"><select data-help-id="ConnectorCenter.011" data-help-topic="integration" value={operation} onChange={e => { setOperation(e.target.value); setResult(null); }}>{connectorOperations[info.id].map(op => <option key={op} value={op}>{connectorOperationNames[op]}</option>)}</select></Field>
    {info.id === "slack" && operation === "notify" && <><Field label="Тип уведомления"><select data-help-id="ConnectorCenter.012" data-help-topic="integration" value={event} onChange={e => setEvent(e.target.value as NotificationEvent)}>{notificationEvents.map(v => <option key={v} value={v}>{eventNames[v]}</option>)}</select></Field><Field label="Текст уведомления"><textarea data-help-id="ConnectorCenter.013" data-help-topic="integration" value={message} maxLength={4000} onChange={e => setMessage(e.target.value)} /></Field></>}
    {info.id === "linear" && operation === "createIssue" && <><Field label="Заголовок задачи"><input data-help-id="ConnectorCenter.014" data-help-topic="integration" value={title} maxLength={200} onChange={e => setTitle(e.target.value)} /></Field><Field label="Описание без секретов"><textarea data-help-id="ConnectorCenter.015" data-help-topic="integration" value={description} maxLength={10000} onChange={e => setDescription(e.target.value)} /></Field></>}
    {info.id === "neon" && operation === "import" && <Field label="JSON-снимок для отправки в ваш backend"><textarea data-help-id="ConnectorCenter.016" data-help-topic="integration" value={snapshotText} maxLength={200000} rows={6} onChange={e => setSnapshotText(e.target.value)} /></Field>}
    {dirty && <p className="footnote">Сохраните изменения перед запросом: используются только сохранённые настройки.</p>}
    <HelpButton data-help-disabled-reason="Дождитесь завершения операции, сохраните изменения и проверьте необходимые права и заполнение формы." data-help-id="ConnectorCenter.017" data-help-topic="integration" disabled={locked || dirty || (operation !== "test" && !enabled)} onClick={() => void execute()}>{working ? "Запрос выполняется…" : connectorOperationNames[operation]}</HelpButton>
    {result && <div aria-live="polite"><p className={result.ok ? "notice" : "error-text"}>{result.message}</p>{result.data !== undefined && <pre tabIndex={0} style={{ maxHeight: 420, overflow: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{JSON.stringify(result.data, null, 2)}</pre>}</div>}
    {info.log.length > 0 && <details><summary data-help-id="ConnectorCenter.018">Журнал операций ({info.log.length})</summary><Table headers={["Время", "Действие", "Результат"]} rows={info.log.map(row => [new Date(row.at).toLocaleString(), connectorOperationNames[row.operation] ?? row.operation, `${row.ok ? "Успешно" : "Ошибка"}: ${row.message}`])} /></details>}
  </div>;
}
