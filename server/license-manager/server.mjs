import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { createHash, createPrivateKey, timingSafeEqual } from "node:crypto";
import { LicenseEngine, plans } from "./engine.mjs";

const assets = path.join(path.dirname(fileURLToPath(import.meta.url)), "web");
const hash = value => createHash("sha256").update(value).digest();
const problem = (message, status = 400) => Object.assign(new Error(message), { status });
async function body(req) {
  if (!/^application\/json(?:\s*;|$)/iu.test(req.headers["content-type"] ?? "")) throw problem("JSON_REQUIRED", 415);
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > 16384) throw problem("REQUEST_TOO_LARGE", 413); chunks.push(chunk); }
  try { const value = JSON.parse(Buffer.concat(chunks).toString("utf8")); if (!value || typeof value !== "object" || Array.isArray(value)) throw Error(); return value; } catch { throw problem("INVALID_JSON"); }
}

export function createLicenseServer({ engine, adminTokenHash, allowRemoteAdmin = false }) {
  if (!/^[a-f0-9]{64}$/u.test(adminTokenHash)) throw Error("ADMIN_TOKEN_HASH_REQUIRED");
  const expected = Buffer.from(adminTokenHash, "hex"), requests = new Map();
  const server = http.createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store"); res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    const json = (status, result) => { res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" }); res.end(JSON.stringify(result)); };
    try {
      const url = new URL(req.url ?? "/", "http://localhost"), remote = req.socket.remoteAddress ?? "unknown";
      const now = Date.now(), rate = requests.get(remote) ?? [];
      const current = rate.filter(t => now - t < 60000);
      if (current.length >= 90) { res.setHeader("Retry-After", "60"); throw problem("RATE_LIMIT", 429); }
      current.push(now); requests.set(remote, current);
      if (requests.size > 10000) for (const [address, times] of requests) if (now - times.at(-1) >= 60000) requests.delete(address);
      if (requests.size > 10000) throw problem("BUSY", 503);
      const isAdmin = url.pathname.startsWith("/admin/") || url.pathname === "/" || url.pathname.startsWith("/web/");
      if (isAdmin && !allowRemoteAdmin && !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(remote)) throw problem("LOCAL_ADMIN_ONLY", 403);
      if (req.method === "GET" && ["/", "/web/app.js", "/web/styles.css"].includes(url.pathname)) {
        const name = url.pathname === "/" ? "index.html" : path.basename(url.pathname);
        const page = fs.readFileSync(path.join(assets, name)); // read first: after the header a failure could not be answered
        res.writeHead(200, { "Content-Type": name.endsWith(".js") ? "text/javascript; charset=utf-8" : name.endsWith(".css") ? "text/css; charset=utf-8" : "text/html; charset=utf-8" }); res.end(page); return;
      }
      if (url.pathname.startsWith("/admin/")) {
        const supplied = req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7) : "";
        if (!timingSafeEqual(hash(supplied), expected)) throw problem("UNAUTHORIZED", 401);
        if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}` && req.headers.origin !== `https://${req.headers.host}`) throw problem("ORIGIN_REJECTED", 403);
        if (req.method === "GET" && url.pathname === "/admin/licenses") return json(200, { ...engine.list(Object.fromEntries(url.searchParams)), plans });
        if (req.method === "GET" && url.pathname === "/admin/audit") return json(200, { items: engine.audit() });
        if (req.method === "POST" && url.pathname === "/admin/licenses") return json(201, engine.create(await body(req)));
        const match = url.pathname.match(/^\/admin\/licenses\/([a-f0-9-]{36})$/u);
        if (req.method === "POST" && match) return json(200, engine.edit(match[1], await body(req)));
      }
      if (req.method === "POST" && url.pathname === "/v1/activate") return json(200, engine.activate(await body(req)));
      if (req.method === "POST" && url.pathname === "/v1/trial") return json(200, engine.trial(await body(req)));
      if (req.method === "POST" && url.pathname === "/v1/check") return json(200, engine.check(await body(req)));
      if (req.method === "POST" && url.pathname === "/v1/deactivate") return json(200, engine.check(await body(req), true));
      if (req.method === "GET" && url.pathname === "/health") return json(200, { ok: true });
      throw problem("NOT_FOUND", 404);
    } catch (error) { json(Number.isInteger(error.status) ? error.status : 500, { error: Number.isInteger(error.status) ? error.message : "SERVER_ERROR" }); }
  });
  server.requestTimeout = 15000; server.headersTimeout = 10000; server.keepAliveTimeout = 5000;
  return server;
}

export function runFromEnvironment(env = process.env) {
  const required = name => { if (!env[name]) throw Error(name + " required"); return env[name]; };
  const config = env.STOREFLOW_LICENSE_CONFIG ? JSON.parse(fs.readFileSync(env.STOREFLOW_LICENSE_CONFIG, "utf8")) : {};
  const directory = path.resolve(config.directory ?? required("STOREFLOW_LICENSE_DATA"));
  const privatePath = path.resolve(config.privateKey ?? required("STOREFLOW_LICENSE_PRIVATE_KEY"));
  const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const comparable = value => process.platform === "win32" ? value.toLowerCase() : value;
  if ([directory, privatePath].some(p => comparable(p) === comparable(repository) || comparable(p).startsWith(comparable(repository) + path.sep))) throw Error("Production data and signing key must be outside the repository");
  for (const target of [directory, privatePath]) {
    for (let parent = target; parent !== path.dirname(parent); parent = path.dirname(parent)) {
      if (fs.existsSync(parent) && fs.lstatSync(parent).isSymbolicLink()) throw Error("Links and junctions are not permitted for signing material");
    }
  }
  const privateKey = createPrivateKey({ key: fs.readFileSync(privatePath), passphrase: required("STOREFLOW_SIGNING_PASSPHRASE") });
  const engine = new LicenseEngine({ directory, privateKey, offlineDays: Number(env.STOREFLOW_LICENSE_OFFLINE_DAYS ?? config.offlineDays ?? 7),
    maxTrialRecords: config.maxTrialRecords ?? 10000, trialsPerHour: config.trialsPerHour ?? 100, maxAuditRecords: config.maxAuditRecords ?? 100000 });
  const server = createLicenseServer({ engine, adminTokenHash: config.adminTokenHash ?? required("STOREFLOW_LICENSE_ADMIN_TOKEN_HASH"), allowRemoteAdmin: env.STOREFLOW_LICENSE_REMOTE_ADMIN === "1" });
  server.listen(Number(env.PORT ?? 17843), env.STOREFLOW_LICENSE_LISTEN ?? "127.0.0.1", () => process.stdout.write("Excel Business License Manager started; admin credentials are not logged.\n"));
  const shutdown = () => server.close(() => { engine.close(); process.exit(0); });
  process.once("SIGINT", shutdown); process.once("SIGTERM", shutdown);
  return { server, engine };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { runFromEnvironment(); } catch { process.stderr.write("License Manager failed to start. Check documented configuration, key passphrase and state directory.\n"); process.exitCode = 1; }
}
