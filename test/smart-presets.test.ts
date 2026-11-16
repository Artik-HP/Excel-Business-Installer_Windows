import { afterEach, describe, expect, it } from "vitest";
import { fromSpec, toSpec } from "../src/renderer/smart-draft";
import { smartPresets } from "../src/renderer/smart-presets";
import type { SmartMoveCatalog, SmartMovePlan } from "../src/shared/smart-move";
import { cleanup, network } from "./helpers/smart-ledger";

afterEach(cleanup);

describe("ready-made smart move scenarios", () => {
  it("every template is a valid spec that the real engine can plan on a network with a warehouse", async () => {
    const c = network();
    c.l.saveStore({ name: "Центральный склад", address: "", contact: "", active: true, kind: "warehouse" });
    const catalog = await c.call<SmartMoveCatalog>("smartMoveCatalog", {});
    expect(catalog.stores.some((s) => s.kind === "warehouse")).toBe(true);
    const presets = smartPresets(catalog.stores.filter((s) => s.active));
    expect(presets.map((p) => p.id)).toEqual(["noReceipt", "slowToFast", "deadToWarehouse", "refillFromWarehouse", "balance"]);
    for (const preset of presets) {
      const built = toSpec(preset.draft);
      expect(built.errors, preset.id).toEqual({});
      const plan = await c.call<SmartMovePlan>("smartMovePreview", { spec: built.spec });
      expect(plan.problems, preset.id).toEqual([]);
      expect(plan.ok, preset.id).toBe(true);
      // шаблон сохраняется и открывается как обычное задание
      expect(toSpec(fromSpec(built.spec!)).errors).toEqual({});
    }
  });

  it("the warehouse templates fall back to all stores when there is no warehouse", async () => {
    const c = network();
    const catalog = await c.call<SmartMoveCatalog>("smartMoveCatalog", {});
    const dead = smartPresets(catalog.stores).find((p) => p.id === "deadToWarehouse")!;
    expect(dead.draft.targetMode).toBe("all");
    const refill = smartPresets(catalog.stores).find((p) => p.id === "refillFromWarehouse")!;
    expect(refill.draft.sourceMode).toBe("all");
  });
});
