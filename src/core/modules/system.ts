import { Database } from "../database.js";
import { likePattern } from "../search-fold.js";
import { LATEST_VERSION } from "../migrations.js";
import path from "node:path";
import type { DbInfo, IntegrityReport } from "../../shared/system.js";
import type { Handlers } from "./types.js";
import { label, type DocKey } from "../documents/strings.js";

export const systemHandlers: Handlers = {
  telegramRead: (svc, input) => {
    if (input.command === "help") return "StoreFlow\n/report — сводка продаж\n/stock [SKU или название] — остатки\n/orders — открытые заказы поставщикам\n/critical — критические события и низкие остатки\n/help — команды. Команды только читают данные.";
    if (input.command === "stock") {
      const search = likePattern(input.search);
      const rows = svc.db.all<{sku:string;name:string;storeName:string;qty:number}>(
        "SELECT p.sku,p.name,s.name storeName,b.qty FROM balances b JOIN products p ON p.id=b.product JOIN stores s ON s.id=b.store WHERE (storeflow_fold(p.sku) LIKE ? ESCAPE '\\' OR storeflow_fold(p.name) LIKE ? ESCAPE '\\') ORDER BY storeflow_sortkey(p.name),p.name,p.sku,storeflow_sortkey(s.name),s.name LIMIT 30", search, search);
      return "Остатки (до 30 позиций):\n" + (rows.map(r => `${r.sku} · ${r.name} · ${r.storeName}: ${r.qty / 1000}`).join("\n") || "Подходящих остатков нет");
    }
    if (input.command === "orders") {
      const rows = svc.purchasing.list({status:"open",limit:20});
      // статус — подписью, как в печатных документах (ответы бота по-русски), а не внутренним кодом «sent»
      return "Открытые заказы (до 20):\n" + (rows.map(r => `${r.number} · ${label("ru", `po_${r.status}` as DocKey)} · ${(r.total / 100).toFixed(2)}`).join("\n") || "Открытых заказов нет");
    }
    const m = svc.analytics.metrics({});
    if (input.command === "critical") {
      const rows = svc.db.all<{title:string;body:string}>("SELECT title,body FROM notifications WHERE level IN ('warn','error') ORDER BY created DESC LIMIT 10");
      return `Низких остатков: ${m.low}\n` + (rows.map(r => `${r.title}: ${r.body}`).join("\n") || "Критических событий в журнале нет");
    }
    return `Сводка продаж за всё время\nВыручка: ${(m.revenue / 100).toFixed(2)}\nВаловая прибыль: ${(m.grossProfit / 100).toFixed(2)}\nПродаж: ${m.sales}\nНизких остатков: ${m.low}`;
  },
  dbInfo: (svc): DbInfo => {
    const tables = svc.db
      .all<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .map((t) => ({
        name: t.name,
        // Имя таблицы берётся из sqlite_master, а не из ввода пользователя.
        rows: svc.db.one<{ n: number }>(`SELECT COUNT(*) n FROM "${t.name}"`)!
          .n,
      }));
    const last = svc.db.one<{ details: string }>(
      "SELECT details FROM audit WHERE action='db.migrate' ORDER BY id DESC LIMIT 1",
    );
    let backup: string | null = null;
    if (last) {
      try {
        backup =
          (JSON.parse(last.details) as { backup?: string | null }).backup ??
          null;
      } catch {
        backup = null;
      }
    }
    return {
      version: svc.db.one<{ user_version: number }>("PRAGMA user_version")!
        .user_version,
      latest: LATEST_VERSION,
      kind: svc.demo ? "demo" : "real",
      lastMigrationBackup: backup ? path.basename(backup) : null,
      tables,
    };
  },
  // Только для main (см. internalActions). Настройки перечитываются из базы в момент вызова, а не берутся из памяти:
  // после смены базы (демо, восстановление) или настроек файл всегда пишется по тем, что действуют сейчас.
  textWriteOptions: (svc, input) => {
    svc.applyWriteSettings();
    return svc.excel.textWriteOptionsFor(input.extension);
  },
  preferences: (svc, input) => {
    for (const [key, value] of Object.entries(input))
      if (value !== undefined)
        svc.db.run(
          "INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
          key,
          value,
        );
    return null;
  },
  // Проверка работает на отдельном read-only соединении: рабочие данные не изменяются.
  integrityCheck: (svc): IntegrityReport => {
    const { version, issues } = Database.diagnose(svc.db.file, true);
    return {
      ok: issues.length === 0,
      version,
      issues,
      checkedAt: new Date().toISOString(),
    };
  },
};
