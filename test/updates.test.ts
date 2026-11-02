import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { Updates, newerVersion } from "../src/core/updates";
import type { FetchLike } from "../src/core/integrations/http";
const root = path.resolve("local-work/stages/20261102-commercial/update-tests");
fs.mkdirSync(root, { recursive: true });
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });
const bytes = Buffer.from("synthetic test installer bytes");
const digest = createHash("sha256").update(bytes).digest("hex");
const prefix = "https://github.com/Artik-HP/Excel-Business-Installer_Windows/releases/";
function release(overrides: Record<string, unknown> = {}) {
  return { tag_name: "v5.5.0", draft: false, prerelease: false, published_at: "2026-11-02T00:00:00Z", body: "Changes", html_url: prefix + "tag/v5.5.0",
    assets: [{ id: 1, name: "StoreFlow-Setup-5.5.0.exe", size: bytes.length, digest: "sha256:" + digest, browser_download_url: prefix + "download/v5.5.0/StoreFlow-Setup-5.5.0.exe" }], ...overrides };
}
function setup(responses: Response[], signature: "valid" | "invalid" | "unsigned" = "unsigned") {
  const dir = fs.mkdtempSync(path.join(root, "case-")); dirs.push(dir);
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetcher: FetchLike = async (url, init) => { calls.push({ url: String(url), init }); const response = responses.shift(); if (!response) throw new Error("unexpected request"); return response; };
  const updates = new Updates(dir, "5.4.0", fetcher, async () => ({ signature, publisher: signature === "valid" ? "Test publisher" : null }));
  return { updates, calls, dir };
}
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
describe("version comparison", () => {
  it.each([["5.4.1", "5.4.0", true], ["6.0.0", "5.9.9", true], ["5.10.0", "5.9.0", true], ["5.4.0", "5.4.0", false], ["5.3.9", "5.4.0", false]])("compares %s with %s", (next, current, expected) => expect(newerVersion(next, current)).toBe(expected));
  it("rejects prerelease / arbitrary tags", () => expect(() => newerVersion("latest", "5.4.0")).toThrow());
});
describe("GitHub update discovery and integrity", () => {
  it("reuses a verified asset in the same session and after restart without another download", async () => {
    const s = setup([json(release()), new Response(bytes)]);
    await s.updates.check(); const first = await s.updates.download(1);
    expect((await s.updates.download(1)).id).toBe(first.id);
    const restarted = new Updates(s.dir, "5.4.0", async () => json(release()));
    await restarted.check(); const cached = await restarted.download(1);
    expect(cached.sha256).toBe(first.sha256);
    expect((await restarted.installer(cached.id)).info.sha256).toBe(digest);
    expect(fs.readdirSync(s.dir).filter(f => f.endsWith(".exe"))).toHaveLength(1);
  });
  it("bounds its cache across versions and preserves unrelated files", async () => {
    const s = setup([]); fs.writeFileSync(path.join(s.dir, "personal.exe"), "keep");
    for (let n = 1; n <= 4; n++) {
      const body = Buffer.from("version " + n), sha = createHash("sha256").update(body).digest("hex");
      const data = release({ tag_name: `v5.5.${n}`, assets: [{ id: n, name: `StoreFlow-Setup-5.5.${n}.exe`, size: body.length, digest: "sha256:" + sha, browser_download_url: prefix + `download/v5.5.${n}/StoreFlow-Setup-5.5.${n}.exe` }] });
      const updates = new Updates(s.dir, "5.4.0", async url => String(url).includes("api.github.com") ? json(data) : new Response(body));
      await updates.check(); await updates.download(n);
    }
    expect(fs.readdirSync(s.dir).filter(f => f.startsWith("sf-update-"))).toHaveLength(2);
    expect(fs.readFileSync(path.join(s.dir, "personal.exe"), "utf8")).toBe("keep");
  });
  it("replaces a damaged cache entry only after re-downloading and validating it", async () => {
    const s = setup([json(release()), new Response(bytes)]); await s.updates.check();
    const first = await s.updates.download(1), file = (await s.updates.installer(first.id)).file;
    fs.writeFileSync(file, Buffer.alloc(bytes.length));
    const restarted = new Updates(s.dir, "5.4.0", async url => String(url).includes("api.github.com") ? json(release()) : new Response(bytes));
    await restarted.check(); const verified = await restarted.download(1);
    expect(fs.readFileSync((await restarted.installer(verified.id)).file)).toEqual(bytes);
  });
  it("returns release notes and verified metadata without network writes", async () => { const s = setup([json(release())]); const result = await s.updates.check(); expect(result?.available).toBe(true); expect(result?.assets[0].sha256).toBe(digest); expect(s.calls[0].init?.redirect).toBe("manual"); expect(s.calls[0].init?.method).toBe("GET"); });
  it("treats absent release as unavailable", async () => expect(await setup([json({}, 404)]).updates.check()).toBeNull());
  it.each([403, 429, 500])("handles API status %s", async status => expect(setup([json({}, status)]).updates.check()).rejects.toThrow());
  it.each([{ draft: true }, { prerelease: true }, { tag_name: "v5.6.0-beta" }, { html_url: "https://github.com.evil.test/" }])("rejects untrusted metadata %o", async overrides => expect(setup([json(release(overrides))]).updates.check()).rejects.toThrow());
  it("does not select arbitrary executable names", async () => { const data = release(); data.assets[0].name = "../evil.exe"; expect((await setup([json(data)]).updates.check())?.assets).toEqual([]); });
  it("blocks missing digests", async () => { const data = release(); data.assets[0].digest = ""; const s = setup([json(data)]); await s.updates.check(); await expect(s.updates.download(1)).rejects.toThrow("SHA-256"); });
  it("blocks downloads before discovery", async () => expect(setup([]).updates.download(1)).rejects.toThrow());
  it("downloads and rechecks actual bytes", async () => { const s = setup([json(release()), new Response(bytes)]); await s.updates.check(); const download = await s.updates.download(1); expect(download.sha256).toBe(digest); expect(download.signature).toBe("unsigned"); const installer = await s.updates.installer(download.id); expect(fs.readFileSync(installer.file)).toEqual(bytes); });
  it("permits only GitHub asset redirects", async () => { const s = setup([json(release()), new Response(null, { status: 302, headers: { location: "https://release-assets.githubusercontent.com/synthetic" } }), new Response(bytes)]); await s.updates.check(); expect((await s.updates.download(1)).bytes).toBe(bytes.length); });
  it.each(["http://github.com/file", "https://evil.test/file", "https://github.com:444/file", "https://user:pass@github.com/file", "file:///C:/file.exe"]) ("blocks redirect %s", async location => { const s = setup([json(release()), new Response(null, { status: 302, headers: { location } })]); await s.updates.check(); await expect(s.updates.download(1)).rejects.toThrow(); expect(fs.readdirSync(s.dir)).toEqual([]); });
  it("removes a corrupt download", async () => { const s = setup([json(release()), new Response(Buffer.alloc(bytes.length))]); await s.updates.check(); await expect(s.updates.download(1)).rejects.toThrow("SHA-256"); expect(fs.readdirSync(s.dir)).toEqual([]); });
  it("rejects oversized downloads", async () => { const s = setup([json(release()), new Response(Buffer.alloc(bytes.length + 1))]); await s.updates.check(); await expect(s.updates.download(1)).rejects.toThrow("Размер"); expect(fs.readdirSync(s.dir)).toEqual([]); });
  it("rejects truncated downloads", async () => { const s = setup([json(release()), new Response(bytes.subarray(1))]); await s.updates.check(); await expect(s.updates.download(1)).rejects.toThrow(); expect(fs.readdirSync(s.dir)).toEqual([]); });
  it("detects replacement between download and installation", async () => { const s = setup([json(release()), new Response(bytes)]); await s.updates.check(); const d = await s.updates.download(1); const file = (await s.updates.installer(d.id)).file; fs.writeFileSync(file, Buffer.alloc(bytes.length)); await expect(s.updates.installer(d.id)).rejects.toThrow("изменён"); });
  it("does not launch an invalidly signed installer", async () => { const s = setup([json(release()), new Response(bytes)], "invalid"); await s.updates.check(); const d = await s.updates.download(1); await expect(s.updates.installer(d.id)).rejects.toThrow("Подпись"); });
  it("does not accept arbitrary downloaded IDs", async () => expect(setup([]).updates.installer("unknown")).rejects.toThrow());
  it("clears stale release metadata if next check fails", async () => { const s = setup([json(release()), json({}, 500)]); await s.updates.check(); await expect(s.updates.check()).rejects.toThrow(); await expect(s.updates.download(1)).rejects.toThrow(); });
});
