import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Autosave, type SaveStatus } from "./autosave.ts";

let saved: number[], statuses: SaveStatus[], failing: boolean, autosave: Autosave<number>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("document", { documentElement: { dataset: {} } });
  vi.spyOn(console, "error").mockImplementation(() => {});
  saved = []; statuses = []; failing = false;
  autosave = new Autosave<number>(async (value) => {
    await new Promise((r) => setTimeout(r, 20));
    if (failing) throw new Error("disk full");
    saved.push(value);
  }, (status) => statuses.push(status));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("does not save constantly while changes keep coming", async () => {
  autosave.schedule(0);
  await vi.advanceTimersByTimeAsync(405);
  // The first save is running when the mouse starts moving again.
  for (let i = 1; i <= 200; i++) { autosave.schedule(i); await vi.advanceTimersByTimeAsync(10); }
  expect(saved.length).toBeLessThanOrEqual(2);
  await vi.advanceTimersByTimeAsync(1000);
  expect(saved.at(-1)).toBe(200);
  expect(statuses.at(-1)).toBe("saved");
});

it("flush saves the newest value even when another save is running", async () => {
  autosave.schedule(1);
  await vi.advanceTimersByTimeAsync(405);
  autosave.schedule(2);
  const done = autosave.flush();
  await vi.advanceTimersByTimeAsync(100);
  expect(await done).toBe(true);
  expect(saved).toEqual([1, 2]);
});

it("keeps a value that could not be saved and tries again", async () => {
  failing = true;
  autosave.schedule(1);
  const first = autosave.flush();
  await vi.advanceTimersByTimeAsync(100);
  expect(await first).toBe(false);
  expect(statuses.at(-1)).toBe("failed");
  failing = false;
  const second = autosave.flush();
  await vi.advanceTimersByTimeAsync(100);
  expect(await second).toBe(true);
  expect(saved).toEqual([1]);
});
