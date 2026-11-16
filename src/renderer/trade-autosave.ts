export type AutosaveTask<T> = { key: string; save: () => Promise<T> };
/** One latest pending snapshot; no timer serializes unchanged data. */
export class TradeAutosave<T> {
  private pending: AutosaveTask<T> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | null = null;
  private first = 0;
  private attempts = 0;
  private disposed = false;
  private enabled = false;
  private acknowledged = "";
  constructor(
    private success: (key: string, result: T) => void,
    private failure: (error: unknown) => void,
  ) {}
  change(task: AutosaveTask<T> | null) {
    if (this.disposed) return;
    this.enabled = Boolean(task);
    if (!task) {
      this.dropPending();
      return;
    }
    // Returning to the last checkpoint supersedes any different queued draft.
    // A running/failed write may publish another version, so it still needs a
    // final checkpoint of this current draft even if that key was saved before.
    if (task.key === this.acknowledged && !this.running && !this.attempts) {
      this.dropPending();
      return;
    }
    if (task.key === this.pending?.key) return;
    if (!this.first) this.first = Date.now();
    this.pending = task;
    if (this.attempts) {
      if (this.attempts <= 3 && !this.timer && !this.running)
        this.schedule([5000, 15000, 30000][this.attempts - 1]);
      return; // An error retains its retry budget, even while typing.
    }
    this.schedule(
      Math.max(0, Math.min(2000, 15000 - (Date.now() - this.first))),
    );
  }
  private dropPending() {
    this.pending = null;
    this.first = 0;
    clearTimeout(this.timer);
    this.timer = undefined;
  }
  private schedule(ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.run().catch(() => undefined);
    }, ms);
  }
  private run(): Promise<void> {
    if (this.running) return this.running;
    const task = this.pending;
    if (!task || this.disposed) return Promise.resolve();
    this.pending = null;
    this.first = 0;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.running = Promise.resolve()
      .then(task.save)
      .then((result) => {
        this.acknowledged = task.key;
        this.attempts = 0;
        if (!this.disposed) this.success(task.key, result);
      })
      .catch((error) => {
        this.attempts++;
        if (this.enabled && !this.pending) this.pending = task;
        if (!this.disposed) {
          this.failure(error);
          if (this.enabled && this.attempts <= 3)
            this.schedule([5000, 15000, 30000][this.attempts - 1]);
        }
        throw error;
      })
      .finally(() => {
        this.running = null;
        // The user can return to the in-flight draft before its acknowledgement.
        // That successful write already covers the latest queued state.
        if (this.pending?.key === this.acknowledged && !this.attempts)
          this.dropPending();
        if (this.pending && !this.attempts && !this.disposed)
          this.schedule(
            Math.max(0, Math.min(2000, 15000 - (Date.now() - this.first))),
          );
      });
    return this.running;
  }
  async flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.running) await this.running;
    while (this.pending && !this.disposed) await this.run();
  }
  retry() {
    this.attempts = 0;
    if (this.pending) this.schedule(0);
  }
  async settle() {
    if (this.running) await this.running.catch(() => undefined);
  }
  forget() {
    this.acknowledged = "";
    this.attempts = 0;
  }
  resume() {
    this.disposed = false;
  }
  dispose() {
    this.change(null);
    this.disposed = true;
  }
}
