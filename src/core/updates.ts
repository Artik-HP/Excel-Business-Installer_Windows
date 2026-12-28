import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { UpdateDownload, UpdateRelease } from "../shared/updates.js";
import type { FetchLike } from "./integrations/http.js";
import { replaceFileSync } from "./atomic-file.js";

const MAX_INSTALLER = 700 * 1024 * 1024;
const OWN_CACHE = /^(?:sf-update-[a-f0-9]{64}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\.exe$/;
const versionSchema = z.string().regex(/^\d+\.\d+\.\d+$/);
const assetSchema = z.object({ id: z.number().int().positive().safe(), name: z.string().max(180),
  size: z.number().int().positive().max(MAX_INSTALLER), browser_download_url: z.string().max(2000),
  digest: z.string().nullable().optional() });
const releaseSchema = z.object({ tag_name: z.string().max(80), draft: z.boolean(), prerelease: z.boolean(),
  published_at: z.string().max(80), body: z.string().max(150000).nullable(), html_url: z.string().max(2000),
  assets: z.array(assetSchema).max(100) });
export function newerVersion(candidate: string, current: string): boolean {
  const a = versionSchema.parse(candidate).split(".").map(Number);
  const b = versionSchema.parse(current).split(".").map(Number);
  for (let n = 0; n < 3; n++) { if (a[n] !== b[n]) return a[n] > b[n]; }
  return false;
}
async function limitedBody(response: Response, limit: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader(); let size = 0; const chunks: Uint8Array[] = [];
  try { for (;;) { const chunk = await reader.read(); if (chunk.done) break;
    size += chunk.value.length; if (size > limit) throw new Error("Ответ сервера обновлений слишком большой"); chunks.push(chunk.value);
  } } finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks).toString("utf8");
}
export type SignatureCheck = (file: string) => Promise<Pick<UpdateDownload, "signature" | "publisher">>;
/** Read-only GitHub release discovery. Paths, hosts and executable names never come from renderer. */
export class Updates {
  private release: (UpdateRelease & { urls: Map<number, string> }) | null = null;
  private downloads = new Map<string, UpdateDownload & { file: string }>();
  private downloading = false;
  private async fileHash(file: string) {
    const hash = createHash("sha256");
    for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
    return hash.digest("hex");
  }
  /** Only this service's names, regular files and direct children are eligible.
   * Reserve one slot and the incoming bytes before writing; two installers max. */
  private pruneCache(reserve: number, keep?: string) {
    const files = fs.readdirSync(this.directory).filter(name => OWN_CACHE.test(name)).map(name => {
      const file = path.join(this.directory, name), stat = fs.lstatSync(file);
      return { file, stat };
    }).filter(v => v.stat.isFile() && !v.stat.isSymbolicLink()).sort((a, b) =>
      a.file === keep ? -1 : b.file === keep ? 1 : b.stat.mtimeMs - a.stat.mtimeMs || a.file.localeCompare(b.file));
    let count = reserve ? 1 : 0, size = reserve;
    for (const item of files) {
      if (item.file === keep || (count < 2 && size + item.stat.size <= 2 * MAX_INSTALLER)) {
        count++; size += item.stat.size; continue;
      }
      fs.unlinkSync(item.file);
      for (const [id, value] of this.downloads) if (value.file === item.file) this.downloads.delete(id);
    }
  }
  constructor(private directory: string, private current: string, private fetchImpl: FetchLike,
    private signature: SignatureCheck = async () => ({ signature: "unavailable", publisher: null }),
    private repository = "Artik-HP/Excel-Business-Installer_Windows") {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new Error("Некорректный репозиторий обновлений");
  }
  private async request(url: string, signal: AbortSignal): Promise<Response> {
    try { return await this.fetchImpl(url, { method: "GET", signal, redirect: "manual", headers: { Accept: "application/vnd.github+json", "User-Agent": "StoreFlow" } }); }
    catch { throw new Error(signal.aborted ? "Истекло время проверки или загрузки обновления" : "Сервер обновлений недоступен"); }
  }
  async check(): Promise<UpdateRelease | null> {
    const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 15000);
    this.release = null;
    try {
      const response = await this.request(`https://api.github.com/repos/${this.repository}/releases/latest`, controller.signal);
      if (response.status === 404) return null;
      if (response.status !== 200) throw new Error(response.status === 403 || response.status === 429 ? "Лимит GitHub: повторите проверку позже" : "Не удалось получить опубликованный релиз");
      const raw = releaseSchema.parse(JSON.parse(await limitedBody(response, 1024 * 1024)));
      if (raw.draft || raw.prerelease) throw new Error("Релиз не предназначен для стабильного обновления");
      const version = versionSchema.parse(raw.tag_name.replace(/^v/, ""));
      const prefix = `https://github.com/${this.repository}/releases/`;
      if (!raw.html_url.startsWith(prefix) || new URL(raw.html_url).hostname !== "github.com") throw new Error("Неожиданный адрес релиза");
      const urls = new Map<number, string>();
      const assets = raw.assets.filter(a => /^StoreFlow-Setup-\d+\.\d+\.\d+\.exe$/.test(a.name) && a.name === `StoreFlow-Setup-${version}.exe`).map(a => {
        const url = new URL(a.browser_download_url);
        if (!a.browser_download_url.startsWith(prefix + "download/") || url.hostname !== "github.com" || url.username || url.password || url.protocol !== "https:") throw new Error("Неожиданный адрес установщика");
        urls.set(a.id, a.browser_download_url);
        return { id: a.id, name: a.name, bytes: a.size, sha256: /^sha256:[a-f0-9]{64}$/i.test(a.digest ?? "") ? a.digest!.slice(7).toLowerCase() : null };
      });
      const result: UpdateRelease = { version, current: this.current, available: newerVersion(version, this.current), publishedAt: raw.published_at, notes: raw.body ?? "", url: raw.html_url, assets };
      this.release = { ...result, urls }; return result;
    } finally { clearTimeout(timer); }
  }
  async download(id: number): Promise<UpdateDownload> {
    if (this.downloading) throw new Error("Загрузка обновления уже выполняется");
    const release = this.release; const asset = release?.assets.find(a => a.id === id);
    if (!asset || !release?.available || !asset.sha256) throw new Error("Сначала проверьте релиз: требуется новый установщик с SHA-256 от GitHub");
    this.downloading = true;
    const controller = new AbortController(); let timer: NodeJS.Timeout | undefined;
    // The limit is silence, not total time: a slow connection may need longer than any fixed limit for the installer.
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => controller.abort(), 60000); };
    const cached = path.join(this.directory, `sf-update-${asset.sha256}.exe`);
    const downloadId = [...this.downloads.values()].find(v => v.file === cached)?.id ?? randomUUID();
    let file: string | undefined;
    try {
      fs.mkdirSync(this.directory, { recursive: true });
      if (fs.lstatSync(this.directory).isSymbolicLink()) throw new Error("Каталог обновлений не должен быть ссылкой");
      if (fs.existsSync(cached)) {
        const stat = fs.lstatSync(cached);
        if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("Файл кэша обновлений не должен быть ссылкой");
        if (stat.size === asset.bytes && await this.fileHash(cached) === asset.sha256) {
          const signature = await this.signature(cached);
          const result: UpdateDownload = { id: downloadId, name: asset.name, bytes: stat.size, sha256: asset.sha256, ...signature };
          fs.utimesSync(cached, new Date(), new Date());
          this.pruneCache(0, cached);
          this.downloads.set(downloadId, { ...result, file: cached }); return result;
        }
        fs.unlinkSync(cached);
      }
      this.pruneCache(asset.bytes);
      const space = fs.statfsSync(this.directory);
      if (space.bavail * space.bsize < asset.bytes + 16 * 1024 * 1024) throw new Error("Недостаточно места для установщика обновления");
      file = path.join(this.directory, `${downloadId}.exe`);
      let url = release.urls.get(id)!; let response: Response | undefined;
      for (let hop = 0; hop <= 5; hop++) {
        alive(); response = await this.request(url, controller.signal);
        if (![301, 302, 303, 307, 308].includes(response.status)) break;
        const location = response.headers.get("location"); await response.body?.cancel();
        if (!location || hop === 5) throw new Error("Некорректное перенаправление загрузки");
        const next = new URL(location, url);
        if (next.protocol !== "https:" || next.port || next.username || next.password || !["github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"].includes(next.hostname)) throw new Error("Недоверенный адрес загрузки");
        url = next.href;
      }
      if (!response?.ok || !response.body) throw new Error("Не удалось загрузить установщик");
      const reader = response.body.getReader(); const fd = fs.openSync(file, "wx", 0o600);
      const hash = createHash("sha256"); let size = 0;
      const failed = () => new Error(controller.signal.aborted ? "Истекло время проверки или загрузки обновления" : "Сервер обновлений недоступен");
      try { for (;;) { alive(); const chunk = await reader.read().catch(() => { throw failed(); }); if (chunk.done) break;
        size += chunk.value.length;
        if (size > asset.bytes || size > MAX_INSTALLER) throw new Error("Размер установщика не совпадает с релизом");
        hash.update(chunk.value); fs.writeFileSync(fd, chunk.value);
      } fs.fsyncSync(fd); } finally { fs.closeSync(fd); await reader.cancel().catch(() => {}); }
      clearTimeout(timer);
      const sha256 = hash.digest("hex");
      if (size !== asset.bytes || sha256 !== asset.sha256) throw new Error("SHA-256 или размер установщика не совпадает: файл удалён");
      const signature = await this.signature(file);
      const result: UpdateDownload = { id: downloadId, name: asset.name, bytes: size, sha256, ...signature };
      replaceFileSync(file, cached); // the antivirus is usually still scanning a fresh installer
      this.downloads.set(downloadId, { ...result, file: cached }); file = undefined; return result;
    } finally { clearTimeout(timer); this.downloading = false; if (file) fs.rmSync(file, { force: true }); }
  }
  /** Re-check immediately before launching; an invalid signature always blocks execution. */
  async installer(id: string): Promise<{ file: string; info: UpdateDownload }> {
    const record = this.downloads.get(id); if (!record) throw new Error("Загрузите и проверьте установщик в этом сеансе");
    if (!fs.existsSync(record.file) || fs.lstatSync(record.file).isSymbolicLink() || fs.statSync(record.file).size !== record.bytes) throw new Error("Установщик изменён или удалён");
    const hash = createHash("sha256"); for await (const chunk of fs.createReadStream(record.file)) hash.update(chunk);
    if (hash.digest("hex") !== record.sha256) throw new Error("Установщик изменён после проверки");
    const signature = await this.signature(record.file);
    if (signature.signature === "invalid") throw new Error("Подпись установщика недействительна");
    return { file: record.file, info: { ...record, ...signature } };
  }
}
