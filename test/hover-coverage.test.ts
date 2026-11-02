import { describe, it, expect } from "vitest";
import { hoverCoverage } from "../scripts/hover-coverage";
import { hoverBindings, controlHelp, HOVER_DELAY_MS } from "../src/renderer/hover-content";
describe("source inventory and stable hover bindings", () => {
  it("every control site has a registered stable binding or an explicit infrastructure exception", () => {
    const r = hoverCoverage(); expect(r.unbound).toEqual([]); expect(r.missing).toEqual([]); expect(r.validArticles).toBe(true);
    expect(r.sourceSites).toBeGreaterThan(800);
  });
  it("every primary button has a concrete explanation; dynamic quantities have contextual identity", () => {
    for (const [id, b] of Object.entries(hoverBindings)) {
      const help = controlHelp(id)!;
      expect(help.text.length, id).toBeGreaterThan(40);
      if (b.tag === "button") expect(help.authored, id).toBe(true);
    }
    expect(controlHelp("Forms.002", "sku")?.topic).toBe("sku");
    expect(controlHelp("Forms.002", "barcode")?.topic).toBe("barcode");
    expect(controlHelp("App.038", "stock", "stock")?.topic).toBe("ledger");
    expect(controlHelp("App.003")?.topic).toBe("catalog");
    expect(controlHelp("Forms.015")?.topic).toBe("catalog");
    expect(controlHelp("FormulaWorkspace.011")?.topic).toBe("formulas");
    expect(HOVER_DELAY_MS).toBe(650);
  });
});
