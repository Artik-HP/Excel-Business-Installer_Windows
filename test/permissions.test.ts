import { describe, it, expect } from "vitest";
import { actions, type Action } from "../src/shared/contracts";
import {
  actionGroups,
  can,
  capabilities,
  capabilityOf,
  classifiedActions,
  internalActions,
  publicActions,
  roleCapabilities,
  roles,
  sectionCapability,
} from "../src/shared/permissions";

const all = Object.keys(actions) as Action[];

describe("Every action has exactly one owner", () => {
  it("is classified, public or internal — a new action cannot be forgotten", () => {
    const known = new Set<string>([
      ...classifiedActions(),
      ...publicActions,
      ...internalActions,
      "post", // право зависит от вида документа
    ]);
    const missing = all.filter((a) => !known.has(a));
    expect(missing).toEqual([]);
  });
  it("lists no action twice and no action that does not exist", () => {
    const seen = new Map<string, string>();
    const duplicates: string[] = [];
    for (const capability of capabilities)
      for (const action of actionGroups[capability]) {
        if (seen.has(action)) duplicates.push(`${action}: ${seen.get(action)} и ${capability}`);
        seen.set(action, capability);
      }
    expect(duplicates).toEqual([]);
    for (const action of [...seen.keys(), ...publicActions, ...internalActions])
      expect(all, action).toContain(action);
    for (const action of publicActions) expect(seen.has(action)).toBe(false);
    for (const action of internalActions) expect(seen.has(action)).toBe(false);
  });
  it("keeps public actions to the bare minimum", () => {
    expect([...publicActions].sort()).toEqual(["licenseActivate", "licenseActivateOnline", "licenseRefresh", "licenseStatus", "login", "logout", "session", "userRecover"]);
    // Служебные действия — только для main. `textWriteOptions` добавлен 19.10.2026 (D-9): main запрашивает у
    // рабочего потока параметры записи CSV, чтобы писать файл загрузки из облака по настройкам программы.
    // Окну он недоступен, а ответ содержит четыре параметра записи, а не настройки целиком (см. test/connections-write-options.test.ts).
    expect([...internalActions]).toEqual([
      "licenseCheck", "licenseStart",
      // Историю пишет только main после проверенного ответа модели; renderer не может её подменить.
      "assistantRemember",
      // Предпросмотр изменения файла запрашивает только main по ответу модели.
      "assistantEditPreview",
      "telegramRead",
      "authAudit",
      "textWriteOptions",
    ]);
  });
});

describe("Roles", () => {
  it("the owner can do everything, nobody else can manage users or secrets", () => {
    for (const capability of capabilities) expect(can("owner", capability)).toBe(true);
    for (const role of roles.filter((r) => r !== "owner")) {
      expect(can(role, "users"), role).toBe(false);
      expect(can(role, "integrations"), role).toBe(false);
      expect(can(role, "danger"), role).toBe(false);
    }
  });
  it("manager works with data but not with users, secrets or restoring a backup", () => {
    expect(roleCapabilities.manager).toEqual(
      expect.arrayContaining(["sell", "stock", "catalog", "purchasing", "data", "admin"]),
    );
    expect(can("manager", "users")).toBe(false);
    expect(can("manager", "danger")).toBe(false);
  });
  it("seller only sells, reads and prints; viewer only reads", () => {
    expect([...roleCapabilities.seller].sort()).toEqual(["documents", "read", "sell"]);
    expect([...roleCapabilities.viewer].sort()).toEqual(["assistant", "documents", "read", "reports"]);
  });
  it("a viewer can reach no action that changes data", () => {
    const writes: Action[] = [
      "productSave",
      "bulkPrice",
      "storeSave",
      "supplierSave",
      "returnSale",
      "reservationCreate",
      "reservationRelease",
      "receiveTransfer",
      "purchaseSave",
      "purchaseApprove",
      "purchaseSend",
      "purchaseReceive",
      "purchaseDelete",
      "pricelistApply",
      "pricelistRollback",
      "rateSave",
      "markupSave",
      "excelCommit",
      "transferRun",
      "transferRollback",
      "templateSave",
      "docCreate",
      "docCancel",
      "companySave",
      "reportViewSave",
      "reportViewDelete",
      "workflowSave",
      "workflowRun",
      "workflowApprove",
      "assistantApply",
      "settings",
      "backup",
      "restore",
      "demo",
      "demoReset",
      "integrationSave",
      "integrationSecretSet",
      "userCreate",
      "protectionOff",
    ];
    for (const action of writes)
      expect(can("viewer", capabilityOf(action)!), action).toBe(false);
  });
  it("a seller cannot touch the catalogue, stock receipts, purchasing, imports, settings or users", () => {
    const forbidden: Action[] = [
      "productSave",
      "bulkPrice",
      "supplierSave",
      "purchaseSave",
      "pricelistApply",
      "excelCommit",
      "transferRun",
      "workflowRun",
      "reportRun",
      "export",
      "settings",
      "backup",
      "restore",
      "integrationSave",
      "userCreate",
    ];
    for (const action of forbidden)
      expect(can("seller", capabilityOf(action)!), action).toBe(false);
    const allowed: Action[] = [
      "snapshot",
      "returnSale",
      "reservationCreate",
      "docCreate",
      "docPdf",
      "availability",
      "preferences",
    ];
    for (const action of allowed)
      expect(can("seller", capabilityOf(action)!), action).toBe(true);
  });
  it("`post` depends on the kind of document", () => {
    expect(capabilityOf("post", { kind: "sale" })).toBe("sell");
    for (const kind of ["receipt", "writeoff", "adjustment", "transfer", "supplierReturn"])
      expect(capabilityOf("post", { kind }), kind).toBe("stock");
    // непонятный ввод получает самое строгое из двух прав
    expect(capabilityOf("post", undefined)).toBe("stock");
    expect(capabilityOf("post", {})).toBe("stock");
    expect(can("seller", capabilityOf("post", { kind: "sale" })!)).toBe(true);
    expect(can("seller", capabilityOf("post", { kind: "receipt" })!)).toBe(false);
  });
  it("a workflow with a cloud-sync step needs the right to manage connections", () => {
    const withSync = { workflow: { steps: [{ kind: "backup" }, { kind: "cloudSync" }] } };
    const without = { workflow: { steps: [{ kind: "backup" }] } };
    expect(capabilityOf("workflowSave", withSync)).toBe("integrations");
    expect(can("manager", capabilityOf("workflowSave", withSync)!)).toBe(false);
    expect(can("owner", capabilityOf("workflowSave", withSync)!)).toBe(true);
    expect(capabilityOf("workflowSave", without)).toBe("automation");
    expect(can("manager", capabilityOf("workflowSave", without)!)).toBe(true);
    // непонятный ввод остаётся обычным правом на автоматизацию: разбор схемы отклонит его позже
    expect(capabilityOf("workflowSave", undefined)).toBe("automation");
  });
  it("every menu section needs a capability that exists", () => {
    for (const [section, capability] of Object.entries(sectionCapability))
      expect(capabilities, section).toContain(capability);
    expect(sectionCapability.settings).toBe("admin");
    expect(sectionCapability.integrations).toBe("integrations");
  });
  it("menu sections of a seller are only the ones that work for them", () => {
    const sections = Object.entries(sectionCapability)
      .filter(([, capability]) => can("seller", capability))
      .map(([section]) => section)
      .sort();
    expect(sections).toEqual(
      ["documents", "help", "history", "home", "products", "sales", "stock", "stores", "suppliers"].sort(),
    );
  });
});
