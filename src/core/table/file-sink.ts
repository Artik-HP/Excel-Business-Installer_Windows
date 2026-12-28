import fs from "node:fs";

/**
 * Запись файла потоком, у которой сбой диска — обычная ошибка вызывающего кода.
 *
 * У голого fs.WriteStream ошибка (кончилось место, отключили флешку, исчезла папка) приходит событием: без
 * обработчика она роняет весь поток данных, а ожидание «drain» после неё не завершается никогда. Здесь ошибка
 * запоминается, ближайшая запись или закрытие её бросают, а ожидание заканчивается и при закрытии потока.
 */
export class FileSink {
  readonly stream: fs.WriteStream;
  private failure: Error | null = null;
  constructor(file: string) {
    this.stream = fs.createWriteStream(file);
    this.stream.on("error", (error) => {
      this.failure ??= error;
    });
  }
  /** Бросает ошибку записи, если она уже случилась. */
  check() {
    if (this.failure) throw this.failure;
  }
  private get closed(): Promise<void> {
    return this.stream.closed
      ? Promise.resolve()
      : new Promise((resolve) => this.stream.once("close", () => resolve()));
  }
  /** Отклоняется, если поток закрылся из-за ошибки: для сторонней записи (ExcelJS), которая ошибку не передаёт. */
  async failed(): Promise<never> {
    await this.closed;
    this.check();
    return new Promise<never>(() => undefined);
  }
  async write(data: string | Uint8Array) {
    this.check();
    if (!this.stream.write(data))
      await new Promise<void>((resolve) => {
        const done = () => {
          this.stream.off("drain", done);
          this.stream.off("close", done);
          resolve();
        };
        this.stream.once("drain", done);
        this.stream.once("close", done);
      });
    this.check();
  }
  /** Дописать остаток и дождаться закрытия файла: после этого его можно переименовывать. */
  async close() {
    this.check();
    const closed = this.closed;
    this.stream.end();
    await closed;
    this.check();
  }
  /** Прервать запись. Файл удаляет вызывающий код. */
  async abort() {
    const closed = this.closed;
    this.stream.destroy();
    await closed;
  }
}
