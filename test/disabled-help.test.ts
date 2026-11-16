import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { HelpSelect } from "../src/renderer/HoverHelp";
import { GuidedInput } from "../src/renderer/guidance";
describe("disabled form controls retain native semantics and a keyboard explanation", () => {
  it("keeps a disabled select disabled while exposing only its explanation anchor", () => {
    const props = { disabled: true, "data-help-id": "Auth.008", "data-help-key": "auRole", "aria-label": "Роль" };
    const html = renderToStaticMarkup(createElement(HelpSelect, props, createElement("option", null, "Владелец")));
    expect(html).toContain('tabindex="0"'); expect(html).toContain('data-help-disabled="true"');
    expect(html).toContain('data-help-key="auRole"'); expect(html).toContain('<select disabled=""');
    expect(renderToStaticMarkup(createElement(HelpSelect, { "aria-label": "Роль" }, createElement("option", null, "Продавец")))).not.toContain("help-disabled-shell");
  });
  it("retains input name/value/disabled attributes and does not create a replacement enabled input", () => {
    const props = { disabled: true, "data-help-id": "Stock.001", name: "qty", defaultValue: "4", "aria-label": "Количество" };
    const html = renderToStaticMarkup(createElement(GuidedInput, props));
    expect(html).toContain('tabindex="0"'); expect(html).toContain('name="qty"'); expect(html).toContain('value="4"');
    expect(html.match(/<input /g)).toHaveLength(1); expect(html).toContain('disabled=""');
  });
});
