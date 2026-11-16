import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Service } from "../src/core/service";

const dirs: string[] = [];
const services: Service[] = [];
afterEach(() => {
  for (const s of services.splice(0)) s.db.close();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-lot-search-"));
  dirs.push(dir);
  const svc = new Service(dir);
  services.push(svc);
  const store = svc.ledger.saveStore({ name: "Точка", address: "", contact: "", active: true });
  const receive = (sku: string, name: string, code: string, serials: string[] = []) => {
    const product = svc.ledger.saveProduct({ sku, name });
    svc.ledger.post({
      id: randomUUID(),
      kind: "receipt",
      store: store.id,
      lines: [
        {
          product: product.id,
          qty: serials.length ? serials.length * 1000 : 3000,
          price: 100,
          batch: { code, serials },
        },
      ],
    });
  };
  receive("SKU-A", "Чай зелёный", "Alpha_1");
  receive("SKU-B", "Кофе молотый", "Beta%2");
  receive("SKU-C", "Ноутбук", "NB-2026", ["SN-100", "SN-200"]);
  return svc;
}
const search = (svc: Service, text: string, limit = 500) =>
  svc.ledger.lots.balances({ days: 30, expiring: false, search: text, limit });

describe("Search in lot balances", () => {
  it("paginates deterministically and traces a fully sold serial", async () => {
    const svc = setup();
    const all = search(svc, "");
    const page = (offset: number) => svc.ledger.lots.balances({ days:30,expiring:false,search:"",limit:1,offset });
    expect([0,1,2,3].flatMap(i => page(i).map(r => r.id))).toEqual(all.map(r => r.id));
    expect(page(4)).toEqual([]);
    const serial = search(svc, "SN-100")[0];
    svc.ledger.post({ id:randomUUID(),kind:"sale",store:serial.store,lines:[{product:serial.product,qty:1000,batch:{serials:["SN-100"]}}] });
    expect(search(svc,"SN-100")).toEqual([]);
    const archived = svc.ledger.lots.balances({days:30,expiring:false,search:"SN-100",includeEmpty:true,limit:1});
    expect(archived[0].qty).toBe(0);
    const movements = svc.ledger.lots.movements(serial.id,1);
    expect(movements[0].qty).toBe(-1000);
    expect(svc.ledger.lots.movements(serial.id,1,1)[0].qty).toBe(1000);
    expect(svc.ledger.lots.movements(serial.id,1,2)).toEqual([]);
  });
  it("finds by lot code, serial, SKU and name without regard to case", () => {
    const svc = setup();
    expect(search(svc, "alpha").map((r) => r.sku)).toEqual(["SKU-A"]);
    expect(search(svc, "sn-200").map((r) => r.serial)).toEqual(["SN-200"]);
    expect(search(svc, "sku-b").map((r) => r.sku)).toEqual(["SKU-B"]);
    expect(search(svc, "ЧАЙ").map((r) => r.sku)).toEqual(["SKU-A"]);
    expect(search(svc, "кофе").map((r) => r.sku)).toEqual(["SKU-B"]);
  });
  it("treats % and _ as ordinary characters, not wildcards", () => {
    const svc = setup();
    expect(search(svc, "%").map((r) => r.sku)).toEqual(["SKU-B"]);
    expect(search(svc, "_").map((r) => r.sku)).toEqual(["SKU-A"]);
  });
  it("an empty search returns everything and a missing one nothing; limit still applies", () => {
    const svc = setup();
    expect(search(svc, "").length).toBe(4); // 2 партии + 2 серии
    expect(search(svc, "нет такого")).toEqual([]);
    expect(search(svc, "", 2)).toHaveLength(2);
  });
  it("the IPC schema accepts the search field and bounds its length", async () => {
    const { lotActions } = await import("../src/shared/lots");
    expect(lotActions.lotBalances.parse({}).search).toBe("");
    expect(lotActions.lotBalances.parse({ search: "  abc " }).search).toBe("abc");
    expect(() => lotActions.lotBalances.parse({ search: "x".repeat(101) })).toThrow();
  });
});
