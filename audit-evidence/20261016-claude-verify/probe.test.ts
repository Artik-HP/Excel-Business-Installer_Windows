// Обёртка: выполняет проверочный скрипт function-probe.mts внутри vitest, чтобы его вызовы попали в замер покрытия.
import { it, expect } from "vitest";
it("проверочный сценарий уровня Service проходит целиком", async () => {
  await import("./function-probe.mts");
  const results = (globalThis as { __probeResults?: { status: string; action: string; title: string; detail?: string }[] }).__probeResults ?? [];
  expect(results.length).toBeGreaterThan(70);
  expect(results.filter((r) => r.status !== "PASS")).toEqual([]);
}, 600000);
