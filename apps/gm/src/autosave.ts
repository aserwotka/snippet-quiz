export type SaveStatus = "saved" | "saving" | "failed";

const DELAY_MS = 400;

/** Saves the latest version shortly after a change. Never runs two saves at once. */
export class Autosave<T> {
  private pending: { value: T } | null = null;
  private running: Promise<boolean> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private write: (value: T) => Promise<unknown>, private onStatus: (status: SaveStatus) => void) {}

  schedule(value: T) {
    this.pending = { value };
    this.report("saving");
    this.postpone();
  }

  /** Saves everything now. Resolves to false when something is still not saved. */
  async flush(): Promise<boolean> {
    clearTimeout(this.timer);
    while (this.pending) if (!(await this.save())) return false;
    return true;
  }

  private postpone() {
    clearTimeout(this.timer);
    // During a slow save wait again: saving back to back while the mouse moves would slow the window down.
    this.timer = setTimeout(() => { if (this.running) this.postpone(); else void this.save(); }, DELAY_MS);
  }

  private save(): Promise<boolean> {
    return (this.running ??= this.run().finally(() => { this.running = null; }));
  }

  private async run(): Promise<boolean> {
    const current = this.pending;
    if (!current) return true;
    this.report("saving");
    try {
      await this.write(current.value);
    } catch (error) {
      console.error(error);
      this.report("failed");
      return false;
    }
    if (this.pending === current) { this.pending = null; this.report("saved"); }
    return true;
  }

  private report(status: SaveStatus) {
    // Read by the window before closing, so that the last change is not lost.
    document.documentElement.dataset.unsaved = { saved: "", saving: "yes", failed: "failed" }[status];
    this.onStatus(status);
  }
}
