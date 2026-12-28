import { execFile } from "node:child_process";
import { connectorActions, connectorMutationOperations, connectorOperations, type ConnectorConfig, type ConnectorId, type ConnectorResult, type ConnectorRun } from "../../shared/connectors.js";
import type { FetchLike } from "../integrations/http.js";
import { ConnectorStore } from "./store.js";
import { connectorJson, redactConnectorData } from "./http.js";

type Row = Record<string, unknown>;
const record = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const select = (value: unknown, fields: readonly string[]) => Object.fromEntries(fields.filter(k => record(value)[k] !== undefined).map(k => [k, record(value)[k]]));
const rows = (value: unknown, fields: readonly string[]) => array(value).slice(0, 100).map(v => select(v, fields));
const segment = (value: string, label: string) => { if (!value) throw new Error(`Заполните поле «${label}» в настройках подключения`); return encodeURIComponent(value); };
export type DockerRunner = (args: string[]) => Promise<string>;
export const runDocker: DockerRunner = args => new Promise((resolve, reject) => {
  execFile("docker", args, { windowsHide: true, shell: false, timeout: 10000, maxBuffer: 512 * 1024 }, (error, stdout) => {
    if (error) reject(new Error("Docker недоступен или отклонил действие. Проверьте Docker Desktop и имя контейнера"));
    else resolve(stdout);
  });
});

/** Fixed API routes and operations only. No arbitrary URL, shell command, GraphQL or SQL from renderer. */
export class ConnectorHub {
  private calls = new Map<ConnectorId, number[]>();
  private lastNotification = 0;
  constructor(private store: ConnectorStore, private fetchImpl: FetchLike, private docker: DockerRunner = runDocker, private now: () => number = Date.now) {}

  async handle(action: keyof typeof connectorActions, input: unknown): Promise<unknown> {
    switch (action) {
      case "connectorList": connectorActions.connectorList.parse(input); return this.store.list();
      case "connectorSave": { const p = connectorActions.connectorSave.parse(input); this.store.save(p.id, p.enabled, p.config); return this.store.list(); }
      case "connectorSecretSet": { const p = connectorActions.connectorSecretSet.parse(input); if (p.id === "docker") throw new Error("Docker не требует токена"); this.store.setSecret(p.id, p.value); return this.store.list(); }
      case "connectorDisconnect": { const p = connectorActions.connectorDisconnect.parse(input); this.store.disconnect(p.id); return this.store.list(); }
      case "connectorRun": return this.run(connectorActions.connectorRun.parse(input));
    }
  }
  private rate(id: ConnectorId) {
    const now = this.now(), calls = (this.calls.get(id) ?? []).filter(at => at > now - 60000);
    if (calls.length >= 20) throw new Error("Не более 20 запросов к одному сервису за минуту. Повторите позже");
    this.calls.set(id, [...calls, now]);
  }
  /** The service has already answered: a busy journal file must not turn a finished action into a failure and invite a repeat. */
  private journal(...entry: Parameters<ConnectorStore["record"]>) {
    try { this.store.record(...entry); } catch { /* the result itself is returned to the user */ }
  }
  async run(input: ConnectorRun): Promise<ConnectorResult> {
    const { id, operation } = input;
    const revision = this.store.revision(id);
    const changed = () => this.store.revision(id) !== revision;
    const stale = () => ({ ok: false, message: "Настройки подключения изменились во время запроса. Повторите проверку с текущими настройками" });
    try {
      if (!(connectorOperations[id] as readonly string[]).includes(operation)) throw new Error("Операция не поддерживается выбранным адаптером");
      if (connectorMutationOperations.has(operation) && !input.confirmed) throw new Error("Для этого действия необходимо отдельное подтверждение пользователя");
      const info = this.store.get(id);
      if (!info.enabled && operation !== "test") throw new Error("Подключение выключено. Сохраните настройки и включите его");
      const secret = this.store.secret(id);
      if (!["docker", "github"].includes(id) && !secret) throw new Error("Не задан токен или не удалось расшифровать секрет на этом компьютере");
      this.rate(id);
      const headers: Record<string, string> = secret ? { authorization: info.config.auth === "raw" ? secret : `${info.config.auth === "basic" ? "Basic" : "Bearer"} ${secret}` } : {};
      const request = (url: string, body?: unknown) => connectorJson(this.fetchImpl, url, headers, body);
      let data: unknown;
      switch (id) {
        case "github": data = await this.github(info.config, operation, request); break;
        case "vercel": data = await this.vercel(info.config, operation, request); break;
        case "slack": data = await this.slack(info.config, input, request); break;
        case "linear": data = await this.linear(info.config, input, request); break;
        case "northflank": data = await this.northflank(info.config, operation, request); break;
        case "onec": data = await this.onec(info.config, input, request); break;
        case "neon": data = await this.neon(info.config, input, request); break;
        case "docker": data = await this.localDocker(info.config, operation); break;
      }
      if (changed()) return stale();
      const message = operation === "test" ? "Соединение проверено. Доступ подтверждён текущим ответом сервиса" : connectorMutationOperations.has(operation) ? "Операция выполнена сервисом" : "Данные получены; показано до 100 записей, для полной истории используйте сервис";
      this.journal(id, { at: new Date(this.now()).toISOString(), operation, ok: true, message });
      return { ok: true, message, data: redactConnectorData(data, secret) };
    } catch (error) {
      if (changed()) return stale();
      // Our adapters never include server response text or fetch/exec error details.
      const message = error instanceof SyntaxError ? "Ответ сервиса не распознан" : error instanceof Error ? error.message.slice(0, 500) : "Не удалось выполнить запрос";
      this.journal(id, { at: new Date(this.now()).toISOString(), operation, ok: false, message });
      return { ok: false, message };
    }
  }
  private async github(c: ConnectorConfig, op: string, request: (url: string) => Promise<unknown>) {
    const root = `https://api.github.com/repos/${segment(c.owner, "Владелец GitHub")}/${segment(c.repo, "Репозиторий")}`;
    const routes: Record<string, string> = { test: "", branches: "/branches?per_page=50", commits: "/commits?per_page=30", ci: "/actions/runs?per_page=30", releases: "/releases?per_page=30", issues: "/issues?state=all&per_page=50", pulls: "/pulls?state=all&per_page=50" };
    const data = await request(root + routes[op]);
    if (op === "test") return select(data, ["id", "full_name", "private", "default_branch"]);
    if (op === "ci") return rows(record(data).workflow_runs, ["id", "name", "head_branch", "status", "conclusion", "html_url", "created_at"]);
    if (op === "commits") return array(data).map(v => ({ sha: record(v).sha, message: record(record(v).commit).message, html_url: record(v).html_url })).slice(0, 30);
    return rows(data, ["id", "name", "number", "title", "tag_name", "published_at", "prerelease", "draft", "state", "html_url", "protected"]);
  }
  private async vercel(c: ConnectorConfig, op: string, request: (url: string) => Promise<unknown>) {
    const team = c.teamId ? `&teamId=${encodeURIComponent(c.teamId)}` : "";
    if (op === "test" || op === "projects") return rows(record(await request(`https://api.vercel.com/v9/projects?limit=50${team}`)).projects, ["id", "name", "framework", "updatedAt"]);
    if (op === "deployments") return rows(record(await request(`https://api.vercel.com/v6/deployments?limit=50${c.projectId ? `&projectId=${encodeURIComponent(c.projectId)}` : ""}${team}`)).deployments, ["uid", "name", "url", "state", "readyState", "created", "target"]);
    if (op === "logs") return array(await request(`https://api.vercel.com/v3/deployments/${segment(c.resourceId, "ID deployment")}/events?limit=100&follow=0${team}`)).slice(0, 100).map(v => ({ ...select(v, ["type", "created"]), ...select(record(v).payload, ["text", "serial"]) }));
    // Values are deliberately excluded, even if Vercel's API includes them.
    return rows(record(await request(`https://api.vercel.com/v10/projects/${segment(c.projectId, "ID проекта")}/env?${team.slice(1)}`)).envs, ["id", "key", "type", "target", "createdAt", "updatedAt"]);
  }
  private async slack(c: ConnectorConfig, p: ConnectorRun, request: (url: string, body?: unknown) => Promise<unknown>) {
    let data: Row;
    if (p.operation === "test") data = record(await request("https://slack.com/api/auth.test"));
    else if (p.operation === "channels") data = record(await request("https://slack.com/api/conversations.list?limit=100&exclude_archived=true&types=public_channel,private_channel"));
    else {
      if (!c.channel) throw new Error("Выберите ID канала Slack");
      if (!p.payload.message) throw new Error("Введите текст уведомления");
      if (!p.payload.event || !c.events.includes(p.payload.event)) throw new Error("Этот тип уведомления не разрешён в настройках Slack");
      if (this.lastNotification && this.now() - this.lastNotification < c.minSeconds * 1000) throw new Error("Не наступило время следующего уведомления Slack");
      // Reserve before I/O so concurrent sends cannot bypass the configured frequency.
      this.lastNotification = this.now();
      data = record(await request("https://slack.com/api/chat.postMessage", { channel: c.channel, text: p.payload.message, unfurl_links: false, unfurl_media: false }));
    }
    if (data.ok !== true) throw new Error("Slack отклонил запрос. Проверьте разрешения channels:read, groups:read, chat:write и участие бота в канале");
    if (p.operation === "channels") return rows(data.channels, ["id", "name", "is_private", "is_member"]);
    return select(data, ["ok", "team", "team_id", "user_id", "channel", "ts"]);
  }
  private async linear(c: ConnectorConfig, p: ConnectorRun, request: (url: string, body?: unknown) => Promise<unknown>) {
    let query: string, variables: Row = {};
    if (p.operation === "test") query = "query { viewer { id name } }";
    else if (p.operation === "teams") query = "query { teams(first:50) { nodes { id name key } } }";
    else if (p.operation === "createIssue") {
      if (!c.teamId || !p.payload.title) throw new Error("Для создания задачи нужны ID команды и заголовок");
      query = "mutation StoreFlowIssue($input:IssueCreateInput!) { issueCreate(input:$input) { success issue { id identifier title url } } }";
      variables = { input: { teamId: c.teamId, title: p.payload.title, description: redactConnectorData(p.payload.description ?? "") } };
    } else {
      query = c.teamId ? "query StoreFlowIssues($team:String!) { team(id:$team) { issues(first:50) { nodes { id identifier title url updatedAt state { name } } } } }" : "query { issues(first:50) { nodes { id identifier title url updatedAt state { name } } } }";
      if (c.teamId) variables = { team: c.teamId };
    }
    const response = record(await request("https://api.linear.app/graphql", { query, variables }));
    if (array(response.errors).length || !response.data) throw new Error("Linear отклонил запрос GraphQL. Проверьте токен, ID команды и необходимые права");
    const data = record(response.data);
    if (p.operation === "createIssue" && record(data.issueCreate).success !== true) throw new Error("Linear не подтвердил создание задачи");
    return data;
  }
  private async northflank(c: ConnectorConfig, op: string, request: (url: string) => Promise<unknown>) {
    const root = "https://api.northflank.com/v1/projects";
    if (op === "test" || op === "projects") return rows(record(record(await request(root)).data).projects, ["id", "name", "description", "region"]);
    const project = segment(c.projectId, "ID проекта");
    if (op === "services") return rows(record(record(await request(`${root}/${project}/services`)).data).services, ["id", "name", "serviceType", "status"]);
    const service = segment(c.resourceId, "ID сервиса");
    if (op === "logs") return rows(record(await request(`${root}/${project}/services/${service}/logs?queryType=range&duration=3600&lineLimit=100`)).data, ["ts", "log"]);
    return select(record(await request(`${root}/${project}/services/${service}`)).data, ["id", "name", "serviceType", "status", "deployment"]);
  }
  private async onec(c: ConnectorConfig, p: ConnectorRun, request: (url: string) => Promise<unknown>) {
    if (!c.baseUrl) throw new Error("Укажите адрес опубликованного OData интерфейса 1С");
    const root = c.baseUrl.replace(/\/+$/, "");
    if (p.operation === "test") {
      const response = record(await request(`${root}/?$format=json`));
      if (!Array.isArray(response.value) && !Array.isArray(record(response.d).EntitySets)) throw new Error("Сервер не вернул каталог OData. Проверьте публикацию standard.odata");
      return { format: "OData v3 JSON", entities: rows(response.value ?? record(response.d).EntitySets, ["name", "url", "kind"]) };
    }
    const entity = segment(c.entity, "Имя сущности 1С");
    const response = record(await request(`${root}/${entity}?$format=json&$top=100`));
    const source = Array.isArray(response.value) ? response.value : record(response.d).results;
    if (!Array.isArray(source)) throw new Error("В ответе нет списка value/d.results. Выберите поддерживаемую сущность OData");
    const seen = new Set<string>(), existing = new Map((p.payload.existing ?? []).map(v => [v.key, v.name]));
    const preview = source.map(value => {
      const row = record(value), key = String(row[c.keyField] ?? ""), name = String(row[c.nameField] ?? "");
      const status = !key || !name ? "invalid" : seen.has(key) ? "duplicate" : existing.has(key) && existing.get(key) !== name ? "conflict" : existing.has(key) ? "unchanged" : "new";
      seen.add(key);
      return { key, name, ...(c.quantityField ? { quantity: row[c.quantityField] ?? null } : {}), status };
    });
    return { entity: c.entity, rows: preview, limit: 100, hasMore: Boolean(response["odata.nextLink"] || record(response.d).__next), writesSupported: false, message: "Предпросмотр не меняет 1С или склад. Проведение документов требует адаптера конкретной конфигурации" };
  }
  private async neon(c: ConnectorConfig, p: ConnectorRun, request: (url: string, body?: unknown) => Promise<unknown>) {
    if (!c.baseUrl) throw new Error("Укажите HTTPS адрес вашего Neon backend (не DATABASE_URL)");
    const root = c.baseUrl.replace(/\/+$/, "");
    if (p.operation === "test") {
      const health = record(await request(`${root}/health`));
      if (health.ok !== true || health.service !== "storeflow-neon-bridge" || health.schema !== 1)
        throw new Error("Neon backend не подтвердил работоспособность и поддерживаемую схему StoreFlow");
      return select(health, ["ok", "service", "schema"]);
    }
    if (p.operation === "snapshots") return request(`${root}/snapshots`);
    const id = segment(p.payload.snapshotId ?? c.resourceId, "ID снимка");
    if (p.operation === "export") return request(`${root}/snapshots/${id}`);
    if (!p.payload.snapshot) throw new Error("Укажите JSON снимка. Он будет отправлен в ваш Neon backend после подтверждения");
    const body = JSON.stringify(p.payload.snapshot);
    if (body.length > 200000) throw new Error("Снимок превышает 200 КБ. Выберите меньший набор данных");
    if (/postgres(?:ql)?:\/\/|(?:password|token|api[_-]?key|private[_-]?key|secret|passphrase|authorization|credential|connection.?string|database.?url)\s*"\s*:/i.test(body)) throw new Error("Снимок содержит поля секретов. Удалите их перед отправкой");
    return request(`${root}/snapshots`, { id: decodeURIComponent(id), snapshot: p.payload.snapshot });
  }
  private async localDocker(c: ConnectorConfig, op: string) {
    if (op === "test") return JSON.parse(await this.docker(["info", "--format", "{{json .ServerVersion}}"]));
    if (op === "containers") return (await this.docker(["ps", "--all", "--format", "{{json .}}"])) .split(/\r?\n/).filter(Boolean).slice(0, 100).map(line => select(JSON.parse(line), ["ID", "Names", "Image", "State", "Status", "Ports"]));
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/.test(c.resourceId)) throw new Error("Укажите имя или ID контейнера без пробелов и параметров командной строки");
    if (op === "logs") return { text: await this.docker(["logs", "--tail", "100", "--timestamps", c.resourceId]) };
    if (op === "inspect") return JSON.parse(await this.docker(["inspect", "--format", "{{json .State}}", c.resourceId]));
    return { container: (await this.docker([op, c.resourceId])).trim(), operation: op };
  }
}
