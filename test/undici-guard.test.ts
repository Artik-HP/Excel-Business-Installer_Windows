import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

// GHSA-xjj6-f33q-929c (CVE-2026-109869): undici падает процессом, когда сервер присылает более пяти
// content-encoding и закрывает соединение. Затронуты 6.23.0–6.29.0, 7.18.0–7.30.0, 8.0.0–8.12.1.
// Обходного пути нет; исправлено в 6.29.1, 7.30.1, 8.12.2.
// Приложение не использует undici само: все внешние запросы идут через Electron `net.fetch` (сетевой стек
// Chromium), его передаёт main в core как FetchLike. Эти проверки не дают этому измениться незаметно.

const root = path.resolve(__dirname, "..");
const version = (v: string) => v.split(".").map(Number) as [number, number, number];
const atLeast = (v: string, min: string) => {
  const a = version(v),
    b = version(min);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
};
const affected = (v: string) => {
  const major = version(v)[0];
  if (major === 6) return atLeast(v, "6.23.0") && !atLeast(v, "6.29.1");
  if (major === 7) return atLeast(v, "7.18.0") && !atLeast(v, "7.30.1");
  if (major === 8) return !atLeast(v, "8.12.2");
  return false;
};

describe("undici advisory GHSA-xjj6-f33q-929c", () => {
  const lock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8")) as {
    packages: Record<string, { version?: string; dev?: boolean; devOptional?: boolean; optional?: boolean }>;
  };
  const copies = Object.entries(lock.packages).filter(([name]) => name === "node_modules/undici" || name.endsWith("/node_modules/undici"));

  it("the lockfile contains no affected undici version", () => {
    expect(copies.length).toBeGreaterThan(0);
    for (const [name, entry] of copies) expect(affected(entry.version!), `${name} ${entry.version}`).toBe(false);
  });

  it("every undici copy is build tooling only and does not reach the packaged application", () => {
    for (const [name, entry] of copies) expect(entry.dev === true || entry.devOptional === true, name).toBe(true);
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")) as { dependencies?: Record<string, string> };
    expect(Object.keys(pkg.dependencies ?? {})).not.toContain("undici");
  });

  it("the version rule itself matches the advisory", () => {
    expect(["6.23.0", "6.29.0", "7.18.0", "7.30.0", "8.0.0", "8.12.1"].every(affected)).toBe(true);
    expect(["6.22.9", "6.29.1", "7.17.9", "7.30.1", "8.12.2", "9.0.0"].some(affected)).toBe(false);
  });

  it("application code never calls Node's global fetch, WebSocket or EventSource", () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          // интерфейс работает в Chromium, а не в Node: там своя сетевая реализация
          if (path.relative(path.join(root, "src"), file) === "renderer") continue;
          walk(file);
        } else if (/\.(ts|tsx)$/.test(entry.name)) {
          const text = fs.readFileSync(file, "utf8").replace(/\/\/.*$/gm, "");
          const rel = path.relative(root, file).replaceAll("\\", "/");
          // reportbuilder.ts: локальная функция fetch(raw) выборки строк отчёта, не сетевой вызов
          const globalFetch = rel !== "src/core/reportbuilder.ts" && /(?<![\w.$])fetch\s*\(/.test(text);
          if (globalFetch || /globalThis\.fetch|\bnew\s+WebSocket\s*\(|\bnew\s+EventSource\s*\(|from\s+["'](?:node:)?undici["']/.test(text))
            offenders.push(rel);
        }
      }
    };
    walk(path.join(root, "src"));
    expect(offenders).toEqual([]);
  });

  it("the HTTP transport handed to core is Electron's net.fetch", () => {
    const main = fs.readFileSync(path.join(root, "src", "main.ts"), "utf8");
    const transports = main.match(/\(target, init\) => \{ assertLicensed\("externalRequest"\); return net\.fetch\(target, init\); \}/g) ?? [];
    expect(transports.length).toBeGreaterThanOrEqual(3);
  });
});
