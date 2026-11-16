import fsp from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { StreamingWorkbook } from "./xlsx-stream.js";
import type { TransferFileInfo } from "../../shared/transfer.js";
import {
  detectFormat,
  openRowStream,
  readTableFile,
  type ReadOptions,
} from "./formats.js";

// Сеансы конструктора переноса: открытые файлы живут только в памяти worker-а; renderer
// оперирует идентификаторами, а пути выдаются только системными диалогами main.
export type SessionFile = {
  id: string;
  path: string;
  name: string;
  read: ReadOptions;
  info: TransferFileInfo;
};
export type Session = {
  id: string;
  files: Map<string, SessionFile>;
  touched: number;
};

const SAMPLE_ROWS = 20;
const COUNT_LIMIT_BYTES = 30 * 1024 * 1024;

export async function describeFile(
  id: string,
  filePath: string,
  read: ReadOptions,
): Promise<TransferFileInfo> {
  const format = detectFormat(filePath);
  const stat = await fsp.stat(filePath);
  const name = path.basename(filePath);
  if (format === "xlsx" || format === "xlsm") {
    const metadata = await StreamingWorkbook.open(filePath, read);
    const names = metadata.sheets.map((s) => s.name);
    metadata.close();
    const sheets: TransferFileInfo["sheets"] = [];
    const warnings: string[] = [];
    for (const sheet of names) {
      const stream = await openRowStream(filePath, { ...read, sheet });
      const sample: string[][] = [];
      for await (const row of stream.rows) {
        sample.push(row.cells);
        if (sample.length >= SAMPLE_ROWS) break;
      }
      sheets.push({
        name: sheet,
        headers: stream.headers,
        sample,
        count: null,
      });
      warnings.push(...stream.warnings);
    }
    return {
      id,
      name,
      format,
      bytes: stat.size,
      sheets,
      warnings: [...new Set(warnings)],
    };
  }
  if (format === "csv" || format === "tsv" || format === "txt") {
    const stream = await openRowStream(filePath, read);
    const sample: string[][] = [];
    let count = 0;
    const countAll = stat.size <= COUNT_LIMIT_BYTES;
    for await (const row of stream.rows) {
      if (sample.length < SAMPLE_ROWS) sample.push(row.cells);
      count++;
      if (!countAll && sample.length >= SAMPLE_ROWS) break;
    }
    return {
      id,
      name,
      format,
      encoding: stream.encoding,
      delimiter: stream.delimiter,
      bytes: stat.size,
      sheets: [
        {
          name: stream.sheet,
          headers: stream.headers,
          sample,
          count: countAll ? count : null,
        },
      ],
      warnings: stream.warnings,
    };
  }
  const result = await readTableFile(filePath, read);
  const sheets = result.sheets
    .filter((s) => s.headers.length)
    .map((s) => ({
      name: s.name,
      headers: s.headers,
      sample: s.rows.slice(0, SAMPLE_ROWS),
      count: s.rows.length,
    }));
  if (!sheets.length)
    throw new Error(`В файле «${name}» нет таблицы с данными`);
  return {
    id,
    name,
    format,
    encoding: result.encoding,
    delimiter: result.delimiter,
    bytes: stat.size,
    sheets,
    warnings: result.warnings,
  };
}

export class TransferSessions {
  private sessions = new Map<string, Session>();
  private touch(session: Session) {
    session.touched = Date.now();
  }
  open(id?: string): Session {
    const existing = id ? this.sessions.get(id) : undefined;
    if (existing) {
      this.touch(existing);
      return existing;
    }
    if (this.sessions.size >= 3) {
      const oldest = [...this.sessions.values()].sort(
        (a, b) => a.touched - b.touched,
      )[0];
      this.sessions.delete(oldest.id);
    }
    const session: Session = {
      id: randomUUID(),
      files: new Map(),
      touched: Date.now(),
    };
    this.sessions.set(session.id, session);
    return session;
  }
  get(id: string): Session {
    const session = this.sessions.get(id);
    if (!session)
      throw new Error("Сеанс переноса закрыт: выберите файлы заново");
    this.touch(session);
    return session;
  }
  file(sessionId: string, fileId: string): SessionFile {
    const file = this.get(sessionId).files.get(fileId);
    if (!file) throw new Error("Файл не найден в сеансе: выберите его заново");
    return file;
  }
  close(id: string) {
    this.sessions.delete(id);
  }
  /** Каждый файл — отдельная запись; один и тот же путь повторно не добавляется. */
  async add(
    session: Session,
    filePath: string,
    read: ReadOptions = {},
  ): Promise<SessionFile> {
    for (const f of session.files.values())
      if (f.path.toLowerCase() === filePath.toLowerCase()) return f;
    const id = randomUUID();
    const info = await describeFile(id, filePath, read);
    const file: SessionFile = {
      id,
      path: filePath,
      name: path.basename(filePath),
      read,
      info,
    };
    session.files.set(id, file);
    return file;
  }
  async reread(
    sessionId: string,
    fileId: string,
    read: ReadOptions,
  ): Promise<SessionFile> {
    const file = this.file(sessionId, fileId);
    file.read = read;
    file.info = await describeFile(file.id, file.path, read);
    return file;
  }
}
