// Отпечаток профиля StoreFlow для проверки обновления: node scripts/profile-fingerprint.mjs <папка профиля> [--out файл] [--compare файл] [--allow таблицы] [--append-only таблицы]
// Только чтение: файл базы (вместе с -wal/-shm) копируется во временную папку и читается там, профиль не меняется,
// миграции не запускаются. В отпечатке: версия схемы, число строк и SHA-256 содержимого каждой таблицы, итоги по
// остаткам и документам, проверки целостности, SHA-256 JSON-файлов настроек и список копий в backups.
// --compare сверяет отпечаток с сохранённым прежним: таблицы, которые были и раньше, обязаны совпасть
// (кроме указанных в --allow); для таблиц из --append-only допустим только рост: прежние строки должны остаться теми же
// (так проверяется журнал audit, куда программа пишет запись о миграции). Новые таблицы только перечисляются.
// Код возврата 1 — есть расхождение.
import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const args = process.argv.slice(2);
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
const profile = args.find((a, i) => !a.startsWith("--") && !["--out", "--compare", "--allow", "--append-only"].includes(args[i - 1]));
if (!profile) {
  console.error("Использование: node scripts/profile-fingerprint.mjs <папка профиля> [--out файл] [--compare файл] [--allow таблицы]");
  process.exit(2);
}
const dbFile = path.join(profile, "storeflow.sqlite");
if (!fs.existsSync(dbFile)) {
  console.error("Нет файла базы: " + dbFile);
  process.exit(2);
}

const sha = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex").toUpperCase();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "sf-fingerprint-"));
let db;
try {
  for (const suffix of ["", "-wal", "-shm"]) {
    const source = dbFile + suffix;
    if (fs.existsSync(source)) fs.copyFileSync(source, path.join(temp, "storeflow.sqlite" + suffix));
  }
  db = new DatabaseSync(path.join(temp, "storeflow.sqlite"));
  const one = (sql) => db.prepare(sql).get();
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((r) => r.name);
  const perTable = {};
  for (const name of tables) {
    const hash = crypto.createHash("sha256");
    let rows = 0;
    for (const row of db.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).iterate()) {
      hash.update(JSON.stringify(row, (_, v) => (typeof v === "bigint" ? v.toString() : v)) + "\n");
      rows++;
    }
    perTable[name] = { rows, sha256: hash.digest("hex").toUpperCase() };
  }
  const has = (name) => tables.includes(name);
  const totals = {};
  if (has("balances")) Object.assign(totals, one("SELECT COUNT(*) positions, COALESCE(SUM(qty),0) qty, COALESCE(SUM(value),0) value FROM balances"));
  if (has("documents")) {
    totals.documentsByKind = Object.fromEntries(
      db.prepare("SELECT kind||'/'||status k, COUNT(*) n FROM documents GROUP BY 1 ORDER BY 1").all().map((r) => [r.k, r.n]),
    );
    totals.documentsTotal = one("SELECT COALESCE(SUM(total),0) s FROM documents").s;
  }
  const quick = db.prepare("PRAGMA quick_check").all().map((r) => Object.values(r)[0]);
  const fingerprint = {
    profile: path.resolve(profile),
    takenAt: new Date().toISOString(),
    databaseBytes: fs.statSync(dbFile).size,
    userVersion: one("PRAGMA user_version").user_version,
    quickCheck: quick,
    foreignKeyViolations: db.prepare("PRAGMA foreign_key_check").all().length,
    totals: JSON.parse(JSON.stringify(totals, (_, v) => (typeof v === "bigint" ? Number(v) : v))),
    tables: perTable,
    files: Object.fromEntries(
      fs
        .readdirSync(profile, { withFileTypes: true })
        .filter((e) => e.isFile() && /\.json$/i.test(e.name))
        .map((e) => [e.name, { bytes: fs.statSync(path.join(profile, e.name)).size, sha256: sha(fs.readFileSync(path.join(profile, e.name))) }]),
    ),
    backups: fs.existsSync(path.join(profile, "backups")) ? fs.readdirSync(path.join(profile, "backups")).sort() : [],
  };
  const out = value("--out");
  if (out) fs.writeFileSync(out, JSON.stringify(fingerprint, null, 2) + "\n");

  const compare = value("--compare");
  if (!compare) {
    console.log(JSON.stringify(fingerprint, null, 2));
  } else {
    const before = JSON.parse(fs.readFileSync(compare, "utf8"));
    const allowed = new Set((value("--allow") ?? "").split(",").filter(Boolean));
    const appendOnly = new Set((value("--append-only") ?? "").split(",").filter(Boolean));
    const prefixHash = (name, count) => {
      const hash = crypto.createHash("sha256");
      for (const row of db.prepare(`SELECT * FROM "${name}" ORDER BY rowid LIMIT ${Number(count)}`).iterate())
        hash.update(JSON.stringify(row, (_, v) => (typeof v === "bigint" ? v.toString() : v)) + "\n");
      return hash.digest("hex").toUpperCase();
    };
    const problems = [];
    console.log(`Схема: ${before.userVersion} → ${fingerprint.userVersion}`);
    for (const [name, was] of Object.entries(before.tables)) {
      const now = fingerprint.tables[name];
      if (!now) problems.push(`таблица «${name}» исчезла`);
      else if (now.sha256 !== was.sha256) {
        const text = `таблица «${name}»: строк ${was.rows} → ${now.rows}, содержимое изменилось`;
        if (appendOnly.has(name) && now.rows >= was.rows && prefixHash(name, was.rows) === was.sha256)
          console.log(`допустимо: таблица «${name}» только дополнена: строк ${was.rows} → ${now.rows}, прежние строки те же`);
        else if (allowed.has(name)) console.log("допустимо: " + text);
        else problems.push(text);
      }
    }
    for (const name of Object.keys(fingerprint.tables))
      if (!before.tables[name]) console.log(`новая таблица «${name}»: строк ${fingerprint.tables[name].rows}`);
    for (const [name, was] of Object.entries(before.files)) {
      const now = fingerprint.files[name];
      if (!now) problems.push(`файл ${name} исчез`);
      else if (now.sha256 !== was.sha256) problems.push(`файл ${name} изменился`);
    }
    if (JSON.stringify(before.totals) !== JSON.stringify(fingerprint.totals)) problems.push("итоги по остаткам или документам изменились");
    if (fingerprint.quickCheck.join() !== "ok") problems.push("quick_check: " + fingerprint.quickCheck.join("; "));
    if (fingerprint.foreignKeyViolations) problems.push("нарушений внешних ключей: " + fingerprint.foreignKeyViolations);
    if (problems.length) {
      console.log("РАСХОЖДЕНИЯ:\n- " + problems.join("\n- "));
      process.exitCode = 1;
    } else console.log("ОК: прежние таблицы, итоги и файлы настроек совпадают");
  }
} finally {
  try {
    db?.close();
  } catch {
    // файл временной копии удаляется ниже
  }
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
