// Independent audit regressions. Failures are intentionally retained until fixes are authorized.
// Every write is confined to a newly allocated synthetic-data directory.
import { afterEach, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import * as XLSX from "xlsx";
import { Service } from "../src/core/service";
import { Database } from "../src/core/database";
import { localHost } from "../src/core/host";
import { createProviders } from "../src/core/connections/providers";
import { ConnectionHttp } from "../src/core/connections/http";
import { readTableFile, writeTableFile } from "../src/core/table/formats";
const dirs: string[] = [];
const services: Service[] = [];
function tmp() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sf-independent-audit-"));
  dirs.push(root);
  return root;
}
function service(dir: string) {
  const svc = new Service(dir);
  services.push(svc);
  return svc;
}
afterEach(() => {
  for (const s of services.splice(0)) {
    s.workflow.dispose();
    try {
      s.db.close();
    } catch {
      /* already closed */
    }
  }
  for (const d of dirs.splice(0))
    fs.rmSync(d, { recursive: true, force: true });
});
const config = {
  name: "Synthetic",
  provider: "rest" as const,
  baseUrl: "https://example.invalid/api/",
  clientId: "",
  tenant: "common",
};
it.each(["googleSheets", "rest"])(
  "AUDIT-DATA-01 %s preserves cells wider than the first/header row",
  async (id) => {
    const http = new ConnectionHttp(async () => new Response());
    const providers = createProviders(http);
    const raw = [["SKU"], ["007", "Tea"]];
    const result = await providers
      .get(id)
      .download(
        config,
        id === "rest" ? "stock" : "synthetic-sheet-id",
        "A1:B2",
        async () =>
          new Response(JSON.stringify(id === "rest" ? raw : { values: raw })),
      );
    expect(Buffer.isBuffer(result)).toBe(false);
    if (!Buffer.isBuffer(result))
      expect(result.rows[0]).toEqual(["007", "Tea"]);
  },
);
it("AUDIT-XLSX-01 preserves numeric/boolean types through a table roundtrip", async () => {
  const root = tmp();
  const input = path.join(root, "types.xlsx");
  const output = path.join(root, "roundtrip.xlsx");
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    book,
    XLSX.utils.aoa_to_sheet([
      ["SKU", "Price", "Enabled"],
      ["007", 12.5, true],
    ]),
    "Data",
  );
  fs.writeFileSync(
    input,
    XLSX.write(book, { type: "buffer", bookType: "xlsx" }),
  );
  const table = (await readTableFile(input)).sheets[0];
  await writeTableFile(output, table.headers, table.rows);
  const readback = XLSX.read(fs.readFileSync(output), { type: "buffer" }).Sheets
    .Sheet1;
  const sheet =
    readback ??
    XLSX.read(fs.readFileSync(output), { type: "buffer" }).Sheets["Лист1"];
  const actual =
    sheet ??
    Object.values(
      XLSX.read(fs.readFileSync(output), { type: "buffer" }).Sheets,
    )[0];
  expect(actual.B2.t).toBe("n");
  expect(actual.C2.t).toBe("b");
});
it("AUDIT-XLSX-02 decodes Excel serial 1 as 1900-01-01", async () => {
  const file = path.join(tmp(), "early-date.xlsx");
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([["Date"], [1]]);
  sheet.A2.z = "yyyy-mm-dd";
  XLSX.utils.book_append_sheet(book, sheet, "Data");
  fs.writeFileSync(
    file,
    XLSX.write(book, { type: "buffer", bookType: "xlsx" }),
  );
  expect((await readTableFile(file)).sheets[0].rows[0][0]).toBe(
    "1900-01-01T00:00:00.000Z",
  );
});
it("AUDIT-DB-01 integrity diagnosis detects lot balance / aggregate / movements divergence", () => {
  const svc = service(path.join(tmp(), "data"));
  const store = svc.ledger.saveStore({
    name: "Synthetic",
    address: "",
    contact: "",
    active: true,
  });
  const product = svc.ledger.saveProduct({ sku: "AUDIT", name: "Synthetic" });
  svc.ledger.post({
    id: randomUUID(),
    kind: "receipt",
    store: store.id,
    lines: [{ product: product.id, qty: 2000, price: 100 }],
  });
  svc.db.run("UPDATE lot_balances SET qty=qty+1000");
  expect(Database.diagnose(svc.db.file, true).issues.length).toBeGreaterThan(0);
});
it("AUDIT-RESTORE-01 refuses a restored transfer journal that grants unapproved file-copy paths", async () => {
  const root = tmp();
  const external = path.join(root, "outside-app-data");
  fs.mkdirSync(external);
  const source = path.join(external, "synthetic-private.txt");
  const destination = path.join(external, "unapproved-copy.txt");
  fs.writeFileSync(source, "SYNTHETIC TEST MARKER - NO REAL SECRET");
  const imported = service(path.join(root, "imported"));
  const id = randomUUID();
  const outputs = [
    {
      role: "output",
      file: destination,
      rows: 1,
      bytes: 1,
      hash: "not-a-real-hash",
    },
  ];
  imported.db.run(
    "INSERT INTO transfer_runs(id,created,finished,mode,template,status,summary,sources,outputs,backup,log,error) VALUES(?,?,?,'replace',NULL,'done','{}','[]',?,?,'{}',NULL)",
    id,
    new Date().toISOString(),
    new Date().toISOString(),
    JSON.stringify(outputs),
    JSON.stringify({ original: destination, copy: source }),
  );
  const backup = path.join(root, "synthetic-import.sqlite");
  await imported.db.backupTo(backup);
  const target = service(path.join(root, "target"));
  await target.restore(backup);
  await expect(target.execute("transferRollback", { id })).rejects.toThrow();
  expect(fs.existsSync(destination)).toBe(false);
});
it("AUDIT-REGEX-01 rejects or bounds ambiguous-alternation regex execution", async () => {
  const moduleUrl = pathToFileURL(
    path.resolve("src/core/table/safe-regex.ts"),
  ).href;
  const code = `import {compileSafeRegex,safeTest} from ${JSON.stringify(moduleUrl)}; console.log('READY'); try { safeTest(compileSafeRegex('(a|aa)+$'), 'a'.repeat(40)+'!'); console.log('DONE'); } catch { console.log('REJECTED'); }`;
  const outcome = await new Promise<string>((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "--input-type=module", "--eval", code],
      { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
    );
    let output = "",
      error = "";
    let timer: ReturnType<typeof setTimeout> | undefined;
    const startup = setTimeout(() => {
      child.kill();
      reject(new Error("Audit child startup timed out"));
    }, 15000);
    child.stdout.on("data", (s) => {
      output += s;
      if (output.includes("READY") && !timer) {
        clearTimeout(startup);
        timer = setTimeout(() => {
          child.kill();
        }, 1500);
      }
    });
    child.stderr.on("data", (s) => {
      error += s;
    });
    child.on("error", reject);
    child.on("exit", () => {
      clearTimeout(startup);
      clearTimeout(timer);
      if (!output.includes("READY")) reject(new Error(error));
      else
        resolve(
          output.includes("DONE") || output.includes("REJECTED")
            ? "bounded"
            : "killed-after-1500ms",
        );
    });
  });
  expect(outcome).toBe("bounded");
});
it("AUDIT-RESTORE-02 does not activate imported folder grants and enabled schedules without rebinding", async () => {
  const root = tmp();
  const outside = path.join(root, "never-selected-in-target");
  fs.mkdirSync(outside);
  const imported = service(path.join(root, "imported"));
  const folder = imported.workflow.registerFolder(outside);
  const job = imported.workflow.save(undefined, {
    name: "Imported backup",
    enabled: true,
    trigger: { kind: "interval", minutes: 5 },
    steps: [
      {
        id: randomUUID(),
        kind: "backup",
        folder: folder.id,
        retries: 0,
        retryDelaySec: 60,
      },
    ],
  });
  imported.db.run(
    "UPDATE workflows SET last_fired=? WHERE id=?",
    new Date(Date.now() - 360000).toISOString(),
    job.id,
  );
  const backup = path.join(root, "imported.sqlite");
  await imported.db.backupTo(backup);
  const target = service(path.join(root, "target"));
  await target.restore(backup);
  target.workflow.tick();
  await target.workflow.settle();
  expect(fs.readdirSync(outside)).toEqual([]);
});
it("AUDIT-RACE-01 a disposed workflow cannot back up the replacement demo database", async () => {
  const root = tmp();
  const out = path.join(root, "old-workflow-output");
  fs.mkdirSync(out);
  const svc = service(path.join(root, "data"));
  const folder = svc.workflow.registerFolder(out);
  const engine = svc.workflow;
  const job = engine.save(undefined, {
    name: "Pending backup",
    enabled: false,
    trigger: { kind: "manual" },
    steps: [
      {
        id: randomUUID(),
        kind: "backup",
        folder: folder.id,
        retries: 0,
        retryDelaySec: 60,
      },
    ],
  });
  let release: (() => Promise<void>) | undefined;
  svc.host = {
    ...localHost,
    exec: <T>(fn: () => Promise<T> | T) =>
      new Promise<T>((resolve, reject) => {
        release = async () => {
          try {
            resolve(await fn());
          } catch (e) {
            reject(e);
          }
        };
      }),
  };
  engine.run(job.id);
  engine.pump();
  await expect.poll(() => Boolean(release)).toBe(true);
  await svc.execute("demo", { enabled: true });
  expect(svc.demo).toBe(true);
  await release!();
  await engine.settle();
  expect(fs.readdirSync(out)).toEqual([]);
});
