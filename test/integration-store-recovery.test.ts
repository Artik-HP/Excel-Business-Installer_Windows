import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { IntegrationStore } from "../src/core/integrations/store";

const roots: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) {
    if (
      path.dirname(root) !== path.resolve(os.tmpdir()) ||
      !path.basename(root).startsWith("sf-iq-")
    )
      throw new Error("Unsafe integration test cleanup");
    fs.rmSync(root, { recursive: true, force: true });
  }
});
function setup(bytes: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-iq-"));
  roots.push(dir);
  const file = path.join(dir, "integrations.json");
  fs.writeFileSync(file, bytes);
  const store = new IntegrationStore(file, {
    available: () => true,
    encrypt: (text) => Buffer.from(text),
    decrypt: (bytes) => bytes.toString(),
  });
  return { dir, file, store };
}
const save = (store: IntegrationStore) =>
  store.save("llm", true, {
    baseUrl: "https://example.invalid/v1",
    model: "synthetic",
  });

describe("preserve rejected integration settings", () => {
  it.each([
    "{synthetic truncated JSON",
    '{"version":2,"items":{"synthetic":"recoverable"}}',
  ])(
    "refuses a write if the rejected original cannot be quarantined: %s",
    (bytes) => {
      const { dir, file, store } = setup(bytes);
      const original = fs.renameSync;
      vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
        if (String(from) === file && String(to).includes(".corrupt-"))
          throw Object.assign(new Error("Synthetic sharing violation"), {
            code: "EPERM",
          });
        return original(from, to);
      });
      expect(() => save(store)).toThrow(/настройки интеграций/);
      expect(fs.readFileSync(file, "utf8")).toBe(bytes);
      expect(fs.readdirSync(dir)).toEqual(["integrations.json"]);
    },
  );

  it("keeps both rejected originals even when quarantine attempts share the same millisecond", () => {
    const first = "{synthetic damaged first",
      second = "{synthetic damaged second";
    const { dir, file, store } = setup(first);
    vi.spyOn(Date, "now").mockReturnValue(1792832400000);
    save(store);
    fs.writeFileSync(file, second);
    save(store);
    const quarantined = fs
      .readdirSync(dir)
      .filter((name) => name.startsWith("integrations.json.corrupt-"));
    expect(quarantined).toHaveLength(2);
    expect(
      quarantined
        .map((name) => fs.readFileSync(path.join(dir, name), "utf8"))
        .sort(),
    ).toEqual([first, second].sort());
    expect(store.get("llm").enabled).toBe(true);
  });
});
