// Собирает итоговые факты из журналов финального прогона и проверки установщика в одну сводку (для отчётов).
// Запуск: node audit-remediation-results/evidence/collect-facts.mjs
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const read = (name) => {
  const file = path.join(here, name);
  if (!fs.existsSync(file)) return null;
  const buf = fs.readFileSync(file);
  // журналы PowerShell могут быть в UTF-16
  const text = buf[0] === 0xff && buf[1] === 0xfe ? buf.toString("utf16le") : buf.toString("utf8");
  return text.replace(/\0/g, "").replace(/\r/g, "");
};
const json = (name) => {
  const t = read(name);
  if (!t) return null;
  try { return JSON.parse(t.replace(/^﻿/, "")); } catch { return { parseError: t.slice(0, 200) }; }
};
const facts = {};
facts.summary = json("final-run-summary.json");
const unit = read("unit-final.log") ?? "";
facts.unit = { files: /Test Files\s+(\d+) passed \((\d+)\)/.exec(unit)?.slice(1, 3), tests: /Tests\s+(\d+) passed \((\d+)\)/.exec(unit)?.slice(1, 3), failed: /(\d+) failed/.exec(unit)?.[1] ?? "0" };
for (const [key, name] of [["uiDev", "e2e-dev-final.log"], ["uiPackaged", "e2e-packaged-final.log"]]) {
  const t = read(name) ?? "";
  facts[key] = {
    passed: /(\d+) passed \(([\d.]+)m\)/.exec(t)?.slice(1, 3),
    failed: /(\d+) failed/.exec(t)?.[1] ?? "0",
    skipped: /(\d+) skipped/.exec(t)?.[1] ?? "0",
    flaky: /(\d+) flaky/.exec(t)?.[1] ?? "0",
    firstFailure: /\d\) (test\\[^\n]+)/.exec(t)?.[1] ?? null,
  };
}
const verify = read("verify-package-final.log");
try { const v = JSON.parse(verify.slice(verify.indexOf("{"))); facts.verifyPackage = { ok: v.ok, version: v.version, compiledFilesMatch: v.compiledFilesMatch, documentsMatch: v.documentsMatch, readmeMatches: v.readmeMatches }; } catch { facts.verifyPackage = verify?.slice(0, 200) ?? null; }
facts.smoke = read("smoke-final.log")?.trim() ?? null;
facts.portableSmoke = json("portable-smoke-final.json");
facts.installTestMsi = (() => { const r = json("install-test-msi.json"); return r && r.steps ? { allOk: r.allOk, steps: Object.fromEntries(Object.entries(r.steps).map(([k, v]) => [k, (v.ok ? "OK" : "НЕТ") + (v.detail ? " — " + String(v.detail).slice(0, 120) : "")])) } : r; })();
facts.builderLogWarnings = (read("electron-builder-final.log") ?? "").split("\n").filter((l) => /error|warn|fail/i.test(l)).slice(0, 8);
const out = process.env.STOREFLOW_FINAL_OUT ?? path.join(process.env.LOCALAPPDATA ?? "", "Temp", "storeflow-remediation-final-20261019");
facts.artifacts = [];
if (fs.existsSync(out)) {
  for (const f of fs.readdirSync(out)) {
    const p = path.join(out, f);
    if (!fs.statSync(p).isFile() || !/\.(exe|msi)$/i.test(f)) continue;
    facts.artifacts.push({ file: f, mb: +(fs.statSync(p).size / 1048576).toFixed(1), sha256: crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex").toUpperCase() });
  }
}
facts.msi = json("msi-inspect-final.json");
facts.post = json("post-run-summary.json");
for (const name of ["install-test-default.json", "install-test-nodesktop.json"]) {
  const r = json(name);
  facts[name] = r && r.steps ? { variant: r.variant, allOk: r.allOk, steps: Object.fromEntries(Object.entries(r.steps).map(([k, v]) => [k, (v.ok ? "OK" : "НЕТ") + (v.detail ? " — " + String(v.detail).slice(0, 120) : "")])) } : r;
}
console.log(JSON.stringify(facts, null, 1));
