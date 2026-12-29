export type SaveStatus = "saved" | "saving" | "failed";

const DELAY_MS = 400;

/** Saves the latest version shortly after a change. Never runs two saves at once. */
export class Autosave<T> {
  private pending: { value: T } | null = null;
  private running: Promise<boolean> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private save: (value: T) => Promise<unknown>, private onStatus: (status: SaveStatus) => void) {}

  schedule(value: T) {
    this.pending = { value };
    this.report("saving");
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), DELAY_MS);
  }

  /** Resolves to false when something is still not saved. */
  flush(): Promise<boolean> {
    clearTimeout(this.timer);
    return (this.running ??= this.run().finally(() => { this.running = null; }));
  }

  private async run(): Promise<boolean> {
    while (this.pending) {
      const current = this.pending;
      this.report("saving");
      try {
        await this.save(current.value);
      } catch (error) {
        console.error(error);
        this.report("failed");
        return false;
      }
      if (this.pending === current) this.pending = null;
    }
    this.report("saved");
    return true;
  }

  private report(status: SaveStatus) {
    // Read by the window before closing, so that the last change is not lost.
    document.documentElement.dataset.unsaved = { saved: "", saving: "yes", failed: "failed" }[status];
    this.onStatus(status);
  }
}
