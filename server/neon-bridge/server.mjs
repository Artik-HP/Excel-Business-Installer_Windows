import http from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { pathToFileURL } from "node:url";

export const MIGRATION_SQL = ["CREATE TABLE IF NOT EXISTS storeflow_bridge_snapshots (id text PRIMARY KEY, sha256 text NOT NULL, snapshot jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now())", "CREATE TABLE IF NOT EXISTS storeflow_bridge_audit (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, snapshot_id text NOT NULL, operation text NOT NULL, created_at timestamptz NOT NULL DEFAULT now())"];
const digest = value => createHash("sha256").update(value).digest();
const safeId = value => typeof value === "string" && /^[A-Za-z0-9_.-]{1,100}$/.test(value);
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
export const snapshotHash = snapshot => digest(JSON.stringify(canonical(snapshot))).toString("hex");
export function snapshotProblem(snapshot) {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return "Нужен JSON объект";
  const body = JSON.stringify(snapshot);
  if (Buffer.byteLength(body) > 200000) return "Снимок превышает 200 КБ";
  if (/postgres(?:ql)?:\/\/|(?:password|token|api[_-]?key|private[_-]?key|secret|passphrase|authorization|credential|connection.?string|database.?url)\s*"\s*:/i.test(body)) return "Снимок содержит секреты";
  return null;
}

/** One bridge token per trusted organisation/database. No user-provided SQL or connection strings. */
export function createBridge({ token, query, transaction, now = Date.now }) {
  if (typeof token !== "string" || token.length < 32) throw new Error("BRIDGE_TOKEN должен содержать минимум 32 символа");
  const expected = digest(`Bearer ${token}`), rates = new Map();
  const send = (res, status, body) => {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    res.end(JSON.stringify(body));
  };
  return http.createServer(async (req, res) => {
    try {
      if (!timingSafeEqual(digest(req.headers.authorization ?? ""), expected)) return send(res, 401, { error: "unauthorized" });
      if (req.headers.origin) return send(res, 403, { error: "browser access disabled" });
      const key = req.socket.remoteAddress ?? "local", at = now();
      // Bounded map: entries expire, and a full map refuses new identities.
      for (const [address, bucket] of rates) if (bucket.at < at - 60000) rates.delete(address);
      const bucket = rates.get(key) ?? { at, count: 0 };
      if (!rates.has(key) && rates.size >= 1000) return send(res, 429, { error: "rate limit" });
      if (++bucket.count > 60) return send(res, 429, { error: "rate limit" });
      rates.set(key, bucket);
      const url = new URL(req.url ?? "/", "http://localhost");
      if (url.search || url.hash) return send(res, 400, { error: "unexpected parameters" });
      if (req.method === "GET" && url.pathname === "/health") {
        await query("SELECT 1 AS ok", []);
        return send(res, 200, { ok: true, service: "storeflow-neon-bridge", schema: 1 });
      }
      if (req.method === "GET" && url.pathname === "/snapshots") {
        const result = await query("SELECT id, sha256, created_at FROM storeflow_bridge_snapshots ORDER BY created_at DESC LIMIT 100", []);
        return send(res, 200, { snapshots: result });
      }
      if (req.method === "GET" && url.pathname.startsWith("/snapshots/")) {
        const id = url.pathname.slice("/snapshots/".length);
        if (!safeId(id)) return send(res, 400, { error: "invalid id" });
        const result = await query("SELECT id, sha256, snapshot, created_at FROM storeflow_bridge_snapshots WHERE id=$1", [id]);
        if (!result[0]) return send(res, 404, { error: "not found" });
        const row = result[0];
        if (snapshotHash(row.snapshot) !== row.sha256) return send(res, 409, { error: "snapshot integrity failure" });
        return send(res, 200, row);
      }
      if (req.method === "POST" && url.pathname === "/snapshots") {
        if (!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] ?? "")) return send(res, 415, { error: "application/json required" });
        const chunks = []; let length = 0;
        for await (const chunk of req.iterator({ destroyOnReturn: false })) {
          length += chunk.length;
          if (length > 210000) {
            res.setHeader("Connection", "close");
            return send(res, 413, { error: "body too large" });
          }
          chunks.push(chunk);
        }
        let body;
        try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return send(res, 400, { error: "invalid JSON" }); }
        if (!body || Object.keys(body).some(k => !["id", "snapshot"].includes(k)) || !safeId(body.id) || snapshotProblem(body.snapshot)) return send(res, 400, { error: "invalid or confidential snapshot" });
        const hash = snapshotHash(body.snapshot);
        // Audit only the row inserted by this request. In Read Committed the next
        // statement can also see an existing row after waiting on a concurrent insert.
        const [, rows] = await transaction([
          { text: `WITH inserted AS (
              INSERT INTO storeflow_bridge_snapshots(id,sha256,snapshot) VALUES($1,$2,$3::jsonb)
              ON CONFLICT(id) DO NOTHING RETURNING id
            ) INSERT INTO storeflow_bridge_audit(snapshot_id,operation) SELECT id,'import' FROM inserted`,
            params: [body.id, hash, JSON.stringify(body.snapshot)] },
          { text: "SELECT id,sha256,created_at FROM storeflow_bridge_snapshots WHERE id=$1", params: [body.id] },
        ]);
        const row = rows[0];
        if (!row) return send(res, 503, { error: "database unavailable" });
        if (row.sha256 !== hash) return send(res, 409, { error: "id already used for a different snapshot" });
        return send(res, 200, { ok: true, id: row.id, sha256: hash, created_at: row.created_at });
      }
      send(res, 404, { error: "not found" });
    } catch {
      // PostgreSQL/network exception messages may contain DATABASE_URL or business values.
      if (!res.headersSent) send(res, 503, { error: "database unavailable" });
    }
  });
}

export async function main() {
  const { neon } = await import("@neondatabase/serverless");
  const connection = process.env.DATABASE_URL;
  if (!connection || !/^postgres(?:ql)?:\/\//.test(connection)) throw new Error("Настройте серверный DATABASE_URL");
  const sql = neon(connection);
  if (process.argv.includes("--migrate")) { await sql.transaction(MIGRATION_SQL.map(text => sql.query(text, [])), { fetchOptions: { signal: AbortSignal.timeout(10000) } }); process.stdout.write("Neon bridge schema 1 ready\n"); return; }
  const server = createBridge({ token: process.env.BRIDGE_TOKEN, query: (text, params) => sql.query(text, params, { fetchOptions: { signal: AbortSignal.timeout(10000) } }), transaction: statements => sql.transaction(statements.map(item => sql.query(item.text, item.params)), { fetchOptions: { signal: AbortSignal.timeout(10000) } }) });
  server.requestTimeout = 15000; server.headersTimeout = 10000;
  const port = Number(process.env.PORT ?? 8788);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT должен быть 1–65535");
  server.listen(port, process.env.HOST ?? "127.0.0.1", () => process.stdout.write(`StoreFlow Neon bridge listening on port ${port}\n`));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(() => { process.stderr.write("Neon bridge: проверьте серверные настройки, миграцию и доступ к базе\n"); process.exitCode = 1; });
