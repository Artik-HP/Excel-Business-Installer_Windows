// Аудит: случайные последовательности складских операций с проверкой инвариантов.
// Рабочие данные не используются: у каждого прогона своя временная база.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
const root = "file:///D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/src/core/";
const { Service } = await import(root + "service.ts");
const { Database } = await import(root + "database.ts");

function rng(seed: number) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}
const messages = new Map<string, number>();
const internal = /SQLITE|constraint failed|TypeError|ReferenceError|Cannot read|undefined|is not a function|UNIQUE|FOREIGN KEY|CHECK constraint/i;
const unexpected: { seed: number; step: number; op: string; message: string }[] = [];
const problems: { seed: number; step: number; op: string; issues: string[] }[] = [];
let ops = 0;
let ok = 0;

async function run(seed: number, steps: number, batches: boolean) {
  const r = rng(seed);
  const pick = <T>(a: T[]) => a[Math.floor(r() * a.length)];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-fuzz-"));
  const svc = new Service(dir);
  try {
    const stores = ["А", "Б", "В"].map((name) =>
      svc.ledger.saveStore({ name, address: "", contact: "", active: true }),
    );
    const products = [1, 2, 3, 4, 5].map((i) =>
      svc.ledger.saveProduct({ sku: `F${seed}-${i}`, name: `Товар ${i}`, price: 5000 + i * 100, cost: 2000 }),
    );
    const sales: string[] = [];
    const transfers: string[] = [];
    for (let step = 1; step <= steps; step++) {
      const store = pick(stores).id;
      const product = pick(products).id;
      const have = svc.ledger.available(store, product);
      const roll = r();
      let op = "";
      try {
        ops++;
        if (roll < 0.25) {
          op = "receipt";
          svc.ledger.post({
            id: randomUUID(), kind: "receipt", store,
            lines: [{ product, qty: (1 + Math.floor(r() * 20)) * 1000, price: 1500 + Math.floor(r() * 2000),
              ...(batches && r() < 0.6 ? { batch: { code: "B" + Math.floor(r() * 5), expiry: r() < 0.5 ? "2027-03-01" : "2026-12-01", serials: [] } } : {}) }],
          });
        } else if (roll < 0.5) {
          op = "sale";
          const qty = Math.min(have, (1 + Math.floor(r() * 8)) * 1000);
          const id = randomUUID();
          svc.ledger.post({ id, kind: "sale", store, lotPolicy: r() < 0.5 ? "fifo" : "fefo", lines: [{ product, qty: qty || 1000 }] });
          sales.push(id);
        } else if (roll < 0.57) {
          op = "writeoff";
          svc.ledger.post({ id: randomUUID(), kind: "writeoff", store, lines: [{ product, qty: Math.min(have, 1000) || 1000 }] });
        } else if (roll < 0.64) {
          op = "supplierReturn";
          svc.ledger.post({ id: randomUUID(), kind: "supplierReturn", store, lines: [{ product, qty: Math.min(have, 2000) || 1000 }] });
        } else if (roll < 0.7) {
          op = "adjustment";
          svc.ledger.post({ id: randomUUID(), kind: "adjustment", store, note: "аудит", lines: [{ product, qty: Math.floor(r() * 15) * 1000, price: 1800 }] });
        } else if (roll < 0.82) {
          op = "transfer";
          const target = pick(stores.filter((s) => s.id !== store)).id;
          const id = randomUUID();
          svc.ledger.post({ id, kind: "transfer", store, target, lines: [{ product, qty: Math.min(have, 3000) || 1000 }] });
          transfers.push(id);
        } else if (roll < 0.9 && transfers.length) {
          op = "receiveTransfer";
          svc.ledger.receiveTransfer(pick(transfers));
        } else if (sales.length) {
          op = "returnSale";
          const sale = pick(sales);
          const line = svc.db.one<{ id: string; qty: number }>("SELECT id,qty FROM lines WHERE document=? LIMIT 1", sale);
          if (line) svc.ledger.returnSale({ id: randomUUID(), sale, lines: [{ line: line.id, qty: Math.max(1000, Math.floor(line.qty / 2000) * 1000) }] });
        }
        ok++;
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        messages.set(message, (messages.get(message) ?? 0) + 1);
        if (internal.test(message)) unexpected.push({ seed, step, op, message });
      }
      if (step % 10 === 0 || step === steps) {
        const negative = svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM balances WHERE qty<0")!.n;
        const issues = Database.diagnose(svc.db.file, true).issues;
        if (negative) issues.push(`отрицательных остатков: ${negative}`);
        if (issues.length) { problems.push({ seed, step, op, issues }); break; }
      }
    }
  } finally {
    svc.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const started = Date.now();
for (const [seed, batches] of [[1, false], [2, false], [3, true], [4, true], [5, true], [6, false]] as [number, boolean][])
  await run(seed, 1500, batches);
console.log(JSON.stringify({ ops, ok, seconds: Math.round((Date.now() - started) / 1000), problems, unexpected: unexpected.slice(0, 10),
  distinctBusinessErrors: [...messages.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25) }, null, 1));
